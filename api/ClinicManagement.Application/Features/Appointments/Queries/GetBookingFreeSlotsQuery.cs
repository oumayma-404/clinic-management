using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.Appointments.Queries;

/// <summary>
/// The free starts for a booking that does not exist yet — the booking dialog's slot strip
/// (<c>lab-order-fitting-booking</c>). <see cref="GetFreeSlotsQuery"/>'s twin for a visit with no id: same
/// <see cref="FreeSlotFinder"/>, same mapping, nothing excluded.
/// </summary>
public sealed class GetBookingFreeSlotsQuery : IRequest<Result<FreeSlotsDto>>
{
    public const int MinDurationMinutes = 5;
    public const int MaxDurationMinutes = 480;

    public Guid? DoctorId { get; init; }
    public int DurationMinutes { get; init; }
    public DateOnly? From { get; init; }
    public int Days { get; init; } = 14;
}

public sealed class GetBookingFreeSlotsQueryHandler : IRequestHandler<GetBookingFreeSlotsQuery, Result<FreeSlotsDto>>
{
    private readonly IAppointmentRepository _appointments;
    private readonly IDoctorRepository _doctors;
    private readonly IClinicRepository _clinics;
    private readonly IDoctorLeaveRepository _leaves;
    private readonly ICurrentClinicResolver _clinicResolver;

    public GetBookingFreeSlotsQueryHandler(
        IAppointmentRepository appointments,
        IDoctorRepository doctors,
        IClinicRepository clinics,
        IDoctorLeaveRepository leaves,
        ICurrentClinicResolver clinicResolver)
    {
        _appointments = appointments;
        _doctors = doctors;
        _clinics = clinics;
        _leaves = leaves;
        _clinicResolver = clinicResolver;
    }

    public async Task<Result<FreeSlotsDto>> Handle(GetBookingFreeSlotsQuery request, CancellationToken cancellationToken)
    {
        try
        {
            if (request.DurationMinutes is < GetBookingFreeSlotsQuery.MinDurationMinutes or > GetBookingFreeSlotsQuery.MaxDurationMinutes)
            {
                return Result<FreeSlotsDto>.Failure(
                    $"La durée doit être comprise entre {GetBookingFreeSlotsQuery.MinDurationMinutes} et {GetBookingFreeSlotsQuery.MaxDurationMinutes} minutes.");
            }

            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
            {
                return Result<FreeSlotsDto>.FailureFrom(clinic);
            }

            if (request.DoctorId is { } doctorId)
            {
                var doctor = await _doctors.GetByIdAsync(doctorId, cancellationToken);
                if (doctor == null || doctor.ClinicId != clinic.Value)
                {
                    return Result<FreeSlotsDto>.Failure("Praticien introuvable.");
                }
            }

            var nowUtc = DateTime.UtcNow;
            var from = request.From ?? DateOnly.FromDateTime(ClinicClock.ClinicToday(nowUtc));
            var days = await FreeSlotFinder.FindAsync(
                _appointments, _doctors, _clinics, _leaves,
                clinic.Value, request.DoctorId, TimeSpan.FromMinutes(request.DurationMinutes),
                from, request.Days, excludeAppointmentId: null, nowUtc, cancellationToken);

            return Result<FreeSlotsDto>.Success(days.ToDto());
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<FreeSlotsDto>.Failure(ErrorMessages.Generic, ex);
        }
    }
}
