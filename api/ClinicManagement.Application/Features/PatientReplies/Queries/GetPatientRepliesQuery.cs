using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using MediatR;

namespace ClinicManagement.Application.Features.PatientReplies.Queries;

/// <summary>
/// The latest patient answer of every visit starting in [<see cref="FromUtc"/>, <see cref="ToUtc"/>) — the agenda's
/// badges and red cards, « Rappels »' « Réponse » column. Visits with no answer are absent.
/// </summary>
public sealed class GetPatientRepliesQuery : IRequest<Result<IReadOnlyList<PatientReplySummaryDto>>>
{
    /// <summary>The widest window one read may ask for: two months of agenda.</summary>
    public static readonly TimeSpan MaxSpan = TimeSpan.FromDays(62);

    public DateTime FromUtc { get; init; }
    public DateTime ToUtc { get; init; }
}

public sealed class GetPatientRepliesQueryHandler
    : IRequestHandler<GetPatientRepliesQuery, Result<IReadOnlyList<PatientReplySummaryDto>>>
{
    public const string InvalidWindowCode = "reply_window_invalid";
    public const string InvalidWindow = "The period must end after it starts and span at most 62 days.";

    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IPatientReplyRepository _replies;

    public GetPatientRepliesQueryHandler(ICurrentClinicResolver clinicResolver, IPatientReplyRepository replies)
    {
        _clinicResolver = clinicResolver;
        _replies = replies;
    }

    public async Task<Result<IReadOnlyList<PatientReplySummaryDto>>> Handle(
        GetPatientRepliesQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var clinic = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinic.IsFailure)
                return Result<IReadOnlyList<PatientReplySummaryDto>>.FailureFrom(clinic);

            if (request.ToUtc <= request.FromUtc || request.ToUtc - request.FromUtc > GetPatientRepliesQuery.MaxSpan)
                return Result<IReadOnlyList<PatientReplySummaryDto>>.Failure(InvalidWindow, InvalidWindowCode);

            var rows = await _replies.LatestForVisitsBetweenAsync(
                DateTime.SpecifyKind(request.FromUtc, DateTimeKind.Utc),
                DateTime.SpecifyKind(request.ToUtc, DateTimeKind.Utc),
                cancellationToken);

            // The global filter already scopes to the caller's cabinet; this check stays the authoritative one.
            IReadOnlyList<PatientReplySummaryDto> answers = rows
                .Where(r => r.Reply.ClinicId == clinic.Value)
                .Select(r => PatientReplyLabels.ToSummaryDto(r.Reply, r.AppointmentStatus))
                .ToList();
            return Result<IReadOnlyList<PatientReplySummaryDto>>.Success(answers);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<IReadOnlyList<PatientReplySummaryDto>>.Failure("Error loading patient answers.", ex);
        }
    }
}
