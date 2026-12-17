using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Platform.Queries;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicManagement.API.Controllers.Platform;

/// <summary>
/// The console's « Utilisation » page (<c>console-usage-live</c>): read-only, computed on every call, and bound by
/// <c>PlatformReadShape</c> like every console read — no patient, no amount.
/// </summary>
[ApiController]
[Route("api/platform")]
[Authorize(Policy = AuthorizationPolicies.PlatformConsole)]
public class PlatformUsageController : ApiControllerBase
{
    private readonly IMediator _mediator;

    public PlatformUsageController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>One Tunisian day of every cabinet's use.</summary>
    /// <param name="day">`AAAA-MM-JJ`; absent means today. A malformed or future day is a 400 with a code.</param>
    [HttpGet("usage")]
    public async Task<ActionResult<PlatformUsageDto>> GetUsage(
        [FromQuery] string? day = null, CancellationToken cancellationToken = default)
    {
        var result = await _mediator.Send(new GetPlatformUsageQuery { Day = day }, cancellationToken);

        return result.IsFailure ? HandleFailure(result) : Ok(result.Value);
    }
}
