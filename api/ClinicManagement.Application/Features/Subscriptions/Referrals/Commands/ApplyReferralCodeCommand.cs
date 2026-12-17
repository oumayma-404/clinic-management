using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Subscriptions.Referrals.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals.Commands;

/// <summary>
/// « Vous avez un code de parrainage ? » — a cabinet that forgot the code at sign-up types it on « Abonnement »
/// (<c>clinic-referral</c>). Admin only — enforced by the route. Allowed until its first payment, and once.
/// </summary>
public class ApplyReferralCodeCommand : IRequest<Result<ReferralSummaryDto>>
{
    public string? Code { get; set; }
}

public class ApplyReferralCodeCommandHandler : IRequestHandler<ApplyReferralCodeCommand, Result<ReferralSummaryDto>>
{
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IReferralRepository _referrals;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPublicAppUrlProvider _appUrl;
    private readonly ILogger<ApplyReferralCodeCommandHandler> _logger;

    public ApplyReferralCodeCommandHandler(
        ICurrentClinicResolver clinicResolver,
        IReferralRepository referrals,
        IUnitOfWork unitOfWork,
        IPublicAppUrlProvider appUrl,
        ILogger<ApplyReferralCodeCommandHandler> logger)
    {
        _clinicResolver = clinicResolver;
        _referrals = referrals;
        _unitOfWork = unitOfWork;
        _appUrl = appUrl;
        _logger = logger;
    }

    public async Task<Result<ReferralSummaryDto>> Handle(
        ApplyReferralCodeCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var clinicResult = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinicResult.IsFailure)
            {
                return Result<ReferralSummaryDto>.Failure(clinicResult.Error ?? "Cabinet introuvable.");
            }

            var clinicId = clinicResult.Value;

            var code = ReferralCodeFormat.Normalize(request.Code);
            var referrer = ReferralCodeFormat.IsWellFormed(code)
                ? await _referrals.FindByCodeAsync(code!, cancellationToken)
                : null;

            if (referrer is null)
            {
                return Refuse(ReferralRefusals.UnknownCode, ReferralRefusals.UnknownCodeCode);
            }

            if (referrer.ClinicId == clinicId)
            {
                return Refuse(ReferralRefusals.OwnCode, ReferralRefusals.OwnCodeCode);
            }

            var standing = await ReferralStandingReader.ReadAsync(clinicId, _referrals, cancellationToken);
            if (standing.ReferredBy is not null)
            {
                return Refuse(ReferralRefusals.AlreadySet, ReferralRefusals.AlreadySetCode);
            }

            if (standing.OwnFirstPaymentAtUtc is not null)
            {
                return Refuse(ReferralRefusals.TooLate, ReferralRefusals.TooLateCode);
            }

            await _referrals.AddAsync(
                Referral.Create(
                    referrer.ClinicId,
                    clinicId,
                    code!,
                    ReferralRewardPolicy.PercentPerReward,
                    ReferralSource.EnteredLater,
                    DateTime.UtcNow),
                cancellationToken);

            await _unitOfWork.SaveChangesAsync(cancellationToken);

            var after = await ReferralStandingReader.ReadAsync(clinicId, _referrals, cancellationToken);
            return Result<ReferralSummaryDto>.Success(ReferralSummaryMapping.ToDto(after, _appUrl));
        }
        catch (DbUpdateException ex)
        {
            // Two tabs entering a code at once: the unique index on the friend's id keeps one, and the loser is told
            // the truth rather than a generic failure.
            _logger.LogInformation(ex, "A concurrent referral code entry lost the race");
            return Refuse(ReferralRefusals.AlreadySet, ReferralRefusals.AlreadySetCode);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Entering a referral code failed");
            return Result<ReferralSummaryDto>.Failure("Impossible d'enregistrer ce code. Réessayez.");
        }
    }

    private static Result<ReferralSummaryDto> Refuse(string error, string code) =>
        Result<ReferralSummaryDto>.Failure(error, code);
}
