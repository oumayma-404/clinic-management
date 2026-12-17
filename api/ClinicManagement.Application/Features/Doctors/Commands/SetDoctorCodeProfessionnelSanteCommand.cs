using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Doctors.Commands;

/// <summary>A practitioner's CNAM « code professionnel de santé » as stored after the save.</summary>
public sealed record DoctorCodeProfessionnelSanteDto(Guid DoctorId, string? CodeProfessionnelSante);

/// <summary>
/// Saves the code typed on a CNAM form to the practitioner's profile (owner, 2026-12-09). Its own door, never the
/// roster save (<c>PUT /clinics/doctors</c> replaces every field). A blank code may be filled by anyone in the
/// cabinet — reception fills these forms; changing a code already on file stays own-or-runs-the-clinic.
/// </summary>
public class SetDoctorCodeProfessionnelSanteCommand : IRequest<Result<DoctorCodeProfessionnelSanteDto>>
{
    public const int MaxLength = 50;
    public const string NotFoundCode = "doctor_not_found";
    public const string LockedCode = "doctor_code_locked";
    public const string TooLongCode = "doctor_code_too_long";

    public Guid DoctorId { get; set; }
    public string? Code { get; set; }
}

public class SetDoctorCodeProfessionnelSanteCommandHandler
    : IRequestHandler<SetDoctorCodeProfessionnelSanteCommand, Result<DoctorCodeProfessionnelSanteDto>>
{
    private readonly IDoctorRepository _doctorRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<SetDoctorCodeProfessionnelSanteCommandHandler> _logger;

    public SetDoctorCodeProfessionnelSanteCommandHandler(
        IDoctorRepository doctorRepository,
        IUserRepository userRepository,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        ILogger<SetDoctorCodeProfessionnelSanteCommandHandler> logger)
    {
        _doctorRepository = doctorRepository;
        _userRepository = userRepository;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<Result<DoctorCodeProfessionnelSanteDto>> Handle(
        SetDoctorCodeProfessionnelSanteCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var userId = _clinicContext.GetUserId();
            if (string.IsNullOrEmpty(userId))
                return Result<DoctorCodeProfessionnelSanteDto>.Failure("Not authenticated.");

            var user = await _userRepository.GetByAuth0SubAsync(userId, cancellationToken);
            if (user == null)
                return Result<DoctorCodeProfessionnelSanteDto>.Failure("User not found.");

            var doctor = await _doctorRepository.GetByIdAsync(request.DoctorId, cancellationToken);
            // Cross-clinic (or missing) reads as not found — no existence disclosure.
            if (doctor == null || doctor.ClinicId != user.ClinicId)
                return Result<DoctorCodeProfessionnelSanteDto>.Failure(
                    "Practitioner not found.", SetDoctorCodeProfessionnelSanteCommand.NotFoundCode);

            var code = string.IsNullOrWhiteSpace(request.Code) ? null : request.Code.Trim();
            if (code is { Length: > SetDoctorCodeProfessionnelSanteCommand.MaxLength })
                return Result<DoctorCodeProfessionnelSanteDto>.Failure(
                    $"The code is longer than {SetDoctorCodeProfessionnelSanteCommand.MaxLength} characters.",
                    SetDoctorCodeProfessionnelSanteCommand.TooLongCode);

            var stored = string.IsNullOrWhiteSpace(doctor.CodeProfessionnelSante) ? null : doctor.CodeProfessionnelSante.Trim();
            if (string.Equals(stored, code, StringComparison.Ordinal))
                return Result<DoctorCodeProfessionnelSanteDto>.Success(new DoctorCodeProfessionnelSanteDto(doctor.Id, stored));

            var isOwnRecord = doctor.UserId != null && doctor.UserId == user.Id;
            if (stored != null && !user.RunsTheClinic() && !isOwnRecord)
                return Result<DoctorCodeProfessionnelSanteDto>.Failure(
                    "Only the practitioner or an administrator can change a code already on file.",
                    SetDoctorCodeProfessionnelSanteCommand.LockedCode);

            doctor.SetCodeProfessionnelSante(code);
            _doctorRepository.Update(doctor);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            return Result<DoctorCodeProfessionnelSanteDto>.Success(
                new DoctorCodeProfessionnelSanteDto(doctor.Id, doctor.CodeProfessionnelSante));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Unhandled failure saving the CNAM code of doctor {DoctorId}", request.DoctorId);
            return Result<DoctorCodeProfessionnelSanteDto>.Failure("The code could not be saved.", ex);
        }
    }
}
