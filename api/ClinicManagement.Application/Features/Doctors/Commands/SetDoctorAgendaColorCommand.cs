using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Doctors.Commands;

/// <summary>The colour a practitioner now wears on the agenda, and whether it is the automatic one.</summary>
public sealed record DoctorAgendaColorDto(Guid DoctorId, string AgendaColorHex, bool IsAutomatic);

/// <summary>
/// Picks (or, with null, resets to automatic) a practitioner's agenda colour. Its own door, never the roster save
/// (<c>PUT /clinics/doctors</c> replaces the whole list). Own record, or an account that runs the clinic.
/// </summary>
public class SetDoctorAgendaColorCommand : IRequest<Result<DoctorAgendaColorDto>>
{
    public Guid DoctorId { get; set; }
    public string? ColorHex { get; set; }
}

public class SetDoctorAgendaColorCommandHandler : IRequestHandler<SetDoctorAgendaColorCommand, Result<DoctorAgendaColorDto>>
{
    private readonly IDoctorRepository _doctorRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<SetDoctorAgendaColorCommandHandler> _logger;

    public SetDoctorAgendaColorCommandHandler(
        IDoctorRepository doctorRepository,
        IUserRepository userRepository,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        ILogger<SetDoctorAgendaColorCommandHandler> logger)
    {
        _doctorRepository = doctorRepository;
        _userRepository = userRepository;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<Result<DoctorAgendaColorDto>> Handle(SetDoctorAgendaColorCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var userId = _clinicContext.GetUserId();
            if (string.IsNullOrEmpty(userId))
                return Result<DoctorAgendaColorDto>.Failure("Not authenticated.");

            var user = await _userRepository.GetByAuth0SubAsync(userId, cancellationToken);
            if (user == null)
                return Result<DoctorAgendaColorDto>.Failure("User not found.");

            var doctor = await _doctorRepository.GetByIdAsync(request.DoctorId, cancellationToken);
            // Cross-clinic (or missing) reads as not found — no existence disclosure.
            if (doctor == null || doctor.ClinicId != user.ClinicId)
                return Result<DoctorAgendaColorDto>.Failure("Practitioner not found.");

            // UpdateDoctorProfileCommand's rule: own record, or an account that runs the clinic — checked before any write.
            var isOwnRecord = doctor.UserId != null && doctor.UserId == user.Id;
            if (!user.RunsTheClinic() && !isOwnRecord)
                return Result<DoctorAgendaColorDto>.Failure("You can only change your own agenda colour.");

            string? colour = null;
            if (!string.IsNullOrWhiteSpace(request.ColorHex))
            {
                colour = DoctorAgendaColor.AsChoice(request.ColorHex);
                if (colour is null)
                    return Result<DoctorAgendaColorDto>.Failure(
                        "This colour is not one of the agenda colours.", DoctorAgendaColor.OffPaletteCode);
            }

            // The roster read hands back the tracked instance for `doctor`; swap it in so the fold sees one object.
            var roster = (await _doctorRepository.GetByClinicIdAsync(user.ClinicId, cancellationToken))
                .Select(d => d.Id == doctor.Id ? doctor : d)
                .ToList();
            if (!roster.Any(d => d.Id == doctor.Id)) roster.Add(doctor);

            if (colour is not null)
            {
                // « Held » is what the agenda paints today — a colleague's automatic colour counts, so a pick repaints nobody.
                var current = DoctorAgendaColor.Resolve(roster);
                var holder = roster.FirstOrDefault(d =>
                    d.Id != doctor.Id && d.IsActive
                    && string.Equals(current[d.Id], colour, StringComparison.OrdinalIgnoreCase));
                if (holder != null)
                    return Result<DoctorAgendaColorDto>.Failure(
                        "Another active practitioner already has this agenda colour.", DoctorAgendaColor.TakenCode);
            }

            doctor.SetAgendaColor(colour);
            _doctorRepository.Update(doctor);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            var resolved = DoctorAgendaColor.Resolve(roster);
            return Result<DoctorAgendaColorDto>.Success(
                new DoctorAgendaColorDto(doctor.Id, resolved[doctor.Id], doctor.AgendaColorHex is null));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Unhandled failure saving the agenda colour of doctor {DoctorId}", request.DoctorId);
            return Result<DoctorAgendaColorDto>.Failure("The agenda colour could not be saved.", ex);
        }
    }
}
