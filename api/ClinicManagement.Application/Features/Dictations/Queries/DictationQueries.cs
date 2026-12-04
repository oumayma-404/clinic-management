using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.Dictations.Queries;

/// <summary>
/// A patient's dictations the fiche still has something to say about — waiting, being written out, ready, or failed
/// and not yet dismissed — from the last week. Used and discarded ones are not listed.
/// </summary>
public sealed record GetPatientDictationsQuery(Guid PatientId) : IRequest<Result<IReadOnlyList<SeanceDictationDto>>>;

/// <summary>Whether « Dicter » is drawn (an installation with no worker draws nothing) and whether the worker answers.</summary>
public sealed record GetDictationAvailabilityQuery : IRequest<Result<DictationAvailabilityDto>>;

public sealed class DictationQueryHandler :
    IRequestHandler<GetPatientDictationsQuery, Result<IReadOnlyList<SeanceDictationDto>>>,
    IRequestHandler<GetDictationAvailabilityQuery, Result<DictationAvailabilityDto>>
{
    /// <summary>How long a draft stays on offer before the sweep purges its text.</summary>
    public static readonly TimeSpan PendingWindow = TimeSpan.FromDays(7);

    private readonly IPatientRepository _patients;
    private readonly ISeanceDictationRepository _dictations;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IDictationAvailability _availability;

    public DictationQueryHandler(
        IPatientRepository patients,
        ISeanceDictationRepository dictations,
        ICurrentClinicResolver clinicResolver,
        IDictationAvailability availability)
    {
        _patients = patients;
        _dictations = dictations;
        _clinicResolver = clinicResolver;
        _availability = availability;
    }

    public async Task<Result<IReadOnlyList<SeanceDictationDto>>> Handle(
        GetPatientDictationsQuery request, CancellationToken cancellationToken)
    {
        var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
        if (clinic.IsFailure)
            return Result<IReadOnlyList<SeanceDictationDto>>.Failure(clinic.Error ?? "Unable to resolve current clinic");

        var patient = await _patients.GetByIdAsync(request.PatientId, cancellationToken);
        if (patient is null || patient.ClinicId != clinic.Value)
            return Result<IReadOnlyList<SeanceDictationDto>>.Failure("Patient introuvable.");

        var rows = await _dictations.GetPendingForPatientAsync(
            patient.Id, DateTime.UtcNow - PendingWindow, cancellationToken);
        return Result<IReadOnlyList<SeanceDictationDto>>.Success(rows.Select(SeanceDictationDto.From).ToList());
    }

    public async Task<Result<DictationAvailabilityDto>> Handle(
        GetDictationAvailabilityQuery request, CancellationToken cancellationToken)
    {
        var configured = _availability.IsConfigured;
        var reachable = configured && await _availability.IsReachableAsync(cancellationToken);
        return Result<DictationAvailabilityDto>.Success(
            new DictationAvailabilityDto(configured, reachable, SeanceDictation.MaxDurationSeconds));
    }
}
