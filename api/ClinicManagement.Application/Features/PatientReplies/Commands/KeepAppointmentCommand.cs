using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.PatientReplies.Commands;

/// <summary>
/// « Garder le rendez-vous »: the desk answers a patient's cancel request by keeping the visit (after a call, say).
/// The other answer — « Libérer le créneau » — is the agenda's own « Annuler », which is why there is no command here
/// for it. It never writes the appointment.
/// </summary>
public sealed class KeepAppointmentCommand : IRequest<Result<PatientReplySummaryDto>>
{
    public Guid AppointmentId { get; init; }
}

public sealed class KeepAppointmentCommandHandler : IRequestHandler<KeepAppointmentCommand, Result<PatientReplySummaryDto>>
{
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IClinicContext _clinicContext;
    private readonly IAppointmentRepository _appointments;
    private readonly IPatientReplyRepository _replies;
    private readonly IUnitOfWork _unitOfWork;

    public KeepAppointmentCommandHandler(
        ICurrentClinicResolver clinicResolver,
        IClinicContext clinicContext,
        IAppointmentRepository appointments,
        IPatientReplyRepository replies,
        IUnitOfWork unitOfWork)
    {
        _clinicResolver = clinicResolver;
        _clinicContext = clinicContext;
        _appointments = appointments;
        _replies = replies;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<PatientReplySummaryDto>> Handle(KeepAppointmentCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
                return Result<PatientReplySummaryDto>.FailureFrom(clinic);

            var userId = _clinicContext.GetUserId();
            if (string.IsNullOrWhiteSpace(userId))
                return Result<PatientReplySummaryDto>.Failure("User not authenticated");

            var appointment = await _appointments.GetByIdAsync(request.AppointmentId, cancellationToken);
            if (appointment is null || appointment.ClinicId != clinic.Value || appointment.Status == AppointmentStatus.Cancelled)
                return NothingToKeep();

            var latest = PatientReply.Latest(await _replies.ListForAppointmentAsync(appointment.Id, cancellationToken));
            if (latest is null || latest.ClinicId != clinic.Value || !latest.IsOpenCancelRequest)
                return NothingToKeep();

            latest.Keep(userId, DateTime.UtcNow);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return Result<PatientReplySummaryDto>.Success(PatientReplyLabels.ToSummaryDto(latest, appointment.Status));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<PatientReplySummaryDto>.Failure("Error keeping the appointment.", ex);
        }
    }

    private static Result<PatientReplySummaryDto> NothingToKeep() =>
        Result<PatientReplySummaryDto>.Failure(PatientReplyRefusals.NothingToKeep, PatientReplyRefusals.NothingToKeepCode);
}
