using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals.Queries;

/// <summary>The caller's cabinet's « Parrainage » card (<c>clinic-referral</c>). Admin only — enforced by the route.</summary>
public class GetReferralSummaryQuery : IRequest<Result<ReferralSummaryDto>>
{
}

public class GetReferralSummaryQueryHandler : IRequestHandler<GetReferralSummaryQuery, Result<ReferralSummaryDto>>
{
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IReferralRepository _referrals;
    private readonly IPublicAppUrlProvider _appUrl;
    private readonly ILogger<GetReferralSummaryQueryHandler> _logger;

    public GetReferralSummaryQueryHandler(
        ICurrentClinicResolver clinicResolver,
        IReferralRepository referrals,
        IPublicAppUrlProvider appUrl,
        ILogger<GetReferralSummaryQueryHandler> logger)
    {
        _clinicResolver = clinicResolver;
        _referrals = referrals;
        _appUrl = appUrl;
        _logger = logger;
    }

    public async Task<Result<ReferralSummaryDto>> Handle(
        GetReferralSummaryQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var clinicResult = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinicResult.IsFailure)
            {
                return Result<ReferralSummaryDto>.Failure(clinicResult.Error ?? "Cabinet introuvable.");
            }

            var standing = await ReferralStandingReader.ReadAsync(clinicResult.Value, _referrals, cancellationToken);
            return Result<ReferralSummaryDto>.Success(ReferralSummaryMapping.ToDto(standing, _appUrl));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Reading the referral summary failed");
            return Result<ReferralSummaryDto>.Failure("Impossible de lire le parrainage. Réessayez.");
        }
    }
}

/// <summary>The one projection of a standing onto the card, shared by the read and by « enter a code later ».</summary>
public static class ReferralSummaryMapping
{
    public static ReferralSummaryDto ToDto(ReferralStanding standing, IPublicAppUrlProvider appUrl)
    {
        var shareUrl = standing.Code is not null && appUrl.IsConfigured
            ? $"{appUrl.BaseUrl.TrimEnd('/')}/signup?parrain={standing.Code}"
            : null;

        var items = standing.Items
            // Newest invitation first: the card is read to see what just happened.
            .OrderByDescending(i => i.Referral.CreatedAtUtc)
            .ThenBy(i => i.Referral.Id)
            .Select(i => new ReferralItemDto(
                i.Friend?.Name ?? "Cabinet",
                i.Friend?.City,
                ReferralLabels.Day(i.Friend?.CreatedAtUtc ?? i.Referral.CreatedAtUtc),
                i.Status.ToString(),
                ReferralLabels.Status(i.Status),
                i.Status == ReferralRewardStatus.Used && i.Referral.RewardAppliedAtUtc is { } applied
                    ? ReferralLabels.Day(applied)
                    : null))
            .ToList();

        return new ReferralSummaryDto(
            standing.Code,
            shareUrl,
            ReferralRewardPolicy.PercentPerReward,
            ReferralRewardPolicy.MaxRewards,
            standing.Fold.UsedCount,
            standing.Fold.AvailableCount,
            standing.Fold.AvailablePercent,
            items,
            standing.Referrer?.Name,
            standing.CanEnterCode);
    }
}
