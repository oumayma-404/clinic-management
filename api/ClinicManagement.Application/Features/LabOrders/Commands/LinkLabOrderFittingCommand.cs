using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.LabOrders.Commands;

/// <summary>
/// « Rattacher au RDV du … » / « Détacher le RDV » — points a bon at a visit that already exists, or clears the
/// link (<c>lab-order-fitting-booking</c>). Booking a NEW visit for a pose goes through
/// <c>CreateAppointmentCommand.LabWorkOrderIds</c> instead, in the visit's own save.
/// <para>
/// Lives under <c>Features/LabOrders/Commands</c>, so it broadcasts <c>laborders</c>; the lab page also listens to
/// <c>appointments</c>, since a booking, a « Reporter » move or a cancellation changes what the bon reads.
/// </para>
/// </summary>
public sealed class LinkLabOrderFittingCommand : IRequest<Result<LabWorkOrderDto>>
{
    public Guid LabWorkOrderId { get; set; }

    /// <summary>The visit to fit the piece at; <c>null</c> detaches.</summary>
    public Guid? AppointmentId { get; set; }

    /// <summary>The bon's version the screen read — a stale row is a 409, not a silent overwrite. 0 = not supplied.</summary>
    public uint Version { get; set; }
}

public sealed class LinkLabOrderFittingCommandHandler : IRequestHandler<LinkLabOrderFittingCommand, Result<LabWorkOrderDto>>
{
    private readonly ILabWorkOrderRepository _labWorkOrderRepository;
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly ISupplierRepository _supplierRepository;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<LinkLabOrderFittingCommandHandler> _logger;

    public LinkLabOrderFittingCommandHandler(
        ILabWorkOrderRepository labWorkOrderRepository,
        IAppointmentRepository appointmentRepository,
        ISupplierRepository supplierRepository,
        ICurrentClinicResolver clinicResolver,
        IUnitOfWork unitOfWork,
        ILogger<LinkLabOrderFittingCommandHandler> logger)
    {
        _labWorkOrderRepository = labWorkOrderRepository;
        _appointmentRepository = appointmentRepository;
        _supplierRepository = supplierRepository;
        _clinicResolver = clinicResolver;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<Result<LabWorkOrderDto>> Handle(LinkLabOrderFittingCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
                return Result<LabWorkOrderDto>.FailureFrom(clinic);

            var order = await _labWorkOrderRepository.GetByIdAsync(request.LabWorkOrderId, cancellationToken);
            if (order == null || order.ClinicId != clinic.Value)
                return Result<LabWorkOrderDto>.Failure("Bon de prothèse introuvable.", LabOrderAppointmentLink.OrderNotFoundCode);

            var nowUtc = DateTime.UtcNow;
            if (request.AppointmentId is not { } appointmentId)
            {
                order.ClearFitting();
            }
            else
            {
                var link = await LabOrderAppointmentLink.ValidateAsync(
                    _appointmentRepository, appointmentId, clinic.Value, order.PatientId, cancellationToken);
                if (link.IsFailure)
                    return Result<LabWorkOrderDto>.FailureFrom(link);

                var target = await _appointmentRepository.GetByIdAsync(appointmentId, cancellationToken);
                var current = order.AppointmentId is { } currentId && currentId != appointmentId
                    ? await _appointmentRepository.GetByIdAsync(currentId, cancellationToken)
                    : null;

                var check = LabOrderFitting.CanSchedule(
                    order, LinkedVisit.Of(target!), current is null ? null : LinkedVisit.Of(current), nowUtc);
                if (check.IsFailure)
                    return Result<LabWorkOrderDto>.FailureFrom(check);

                order.ScheduleFitting(appointmentId);
            }

            _unitOfWork.SetExpectedVersion(order, request.Version);
            await _labWorkOrderRepository.UpdateAsync(order, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            var supplier = order.SupplierId is { } supplierId
                ? await _supplierRepository.GetByIdAsync(supplierId, cancellationToken)
                : null;

            return Result<LabWorkOrderDto>.Success(await LabOrderFittingProjection.ApplyAsync(
                order,
                order.ToDto(supplier: supplier, isOverdue: LabOrderOverdue.Evaluator(LabOrderOverdue.CutoffUtc())(order)),
                clinic.Value, _appointmentRepository, nowUtc, cancellationToken));
        }
        catch (InvalidOperationException ex)
        {
            // The aggregate's own French refusal (a « Posé » bon).
            return Result<LabWorkOrderDto>.Failure(ex.Message, LabOrderFitting.FittedCode);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Unhandled failure linking lab work order {OrderId} to its fitting", request.LabWorkOrderId);
            return Result<LabWorkOrderDto>.Failure("Erreur lors du rattachement du rendez-vous de pose. Veuillez réessayer.");
        }
    }
}
