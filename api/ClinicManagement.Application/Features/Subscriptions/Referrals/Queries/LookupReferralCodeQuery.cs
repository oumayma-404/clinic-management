using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Subscriptions.Referrals.Queries;

/// <summary>
/// « Invité par Cabinet Dentaire Ben Ali » under the sign-up form's code field (<c>clinic-referral</c>). Anonymous, so it
/// answers the cabinet's <b>name</b> and nothing else — the name its owner chose to share by sending the code.
/// </summary>
public class LookupReferralCodeQuery : IRequest<Result<ReferralCodeLookupDto>>
{
    public string? Code { get; set; }
}

public class LookupReferralCodeQueryHandler : IRequestHandler<LookupReferralCodeQuery, Result<ReferralCodeLookupDto>>
{
    private readonly IReferralRepository _referrals;
    private readonly ILogger<LookupReferralCodeQueryHandler> _logger;

    public LookupReferralCodeQueryHandler(IReferralRepository referrals, ILogger<LookupReferralCodeQueryHandler> logger)
    {
        _referrals = referrals;
        _logger = logger;
    }

    public async Task<Result<ReferralCodeLookupDto>> Handle(
        LookupReferralCodeQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var code = ReferralCodeFormat.Normalize(request.Code);
            if (!ReferralCodeFormat.IsWellFormed(code))
            {
                return Unknown();
            }

            var cabinet = await _referrals.FindByCodeAsync(code!, cancellationToken);
            return cabinet is null
                ? Unknown()
                : Result<ReferralCodeLookupDto>.Success(new ReferralCodeLookupDto(cabinet.Name));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Referral code lookup failed");
            return Result<ReferralCodeLookupDto>.Failure("Impossible de vérifier ce code. Réessayez.");
        }
    }

    private static Result<ReferralCodeLookupDto> Unknown() =>
        Result<ReferralCodeLookupDto>.Failure(ReferralRefusals.UnknownCode, ReferralRefusals.UnknownCodeCode);
}
