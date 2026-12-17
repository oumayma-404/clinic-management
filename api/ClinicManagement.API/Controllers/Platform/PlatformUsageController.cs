using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Platform.Queries;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;

namespace ClinicManagement.API.Controllers.Platform;

/// <summary>The console's « Utilisation » page: read-only, bound by <c>PlatformReadShape</c> — no patient, no amount.</summary>
[ApiController]
[Route("api/platform")]
[Authorize(Policy = AuthorizationPolicies.PlatformConsole)]
public class PlatformUsageController : ApiControllerBase
{
    /// <summary>A day just computed is served again for this long; « Recalculer » (<c>fresh</c>) always recomputes.</summary>
    public static readonly TimeSpan ReuseFor = TimeSpan.FromSeconds(30);

    private readonly IMediator _mediator;
    private readonly IMemoryCache _cache;

    public PlatformUsageController(IMediator mediator, IMemoryCache cache)
    {
        _mediator = mediator;
        _cache = cache;
    }

    /// <summary>One Tunisian day of every cabinet's use; <c>fresh</c> recomputes instead of reusing the last 30 s.</summary>
    /// <param name="day">`AAAA-MM-JJ`; absent means today. A malformed, too old or future day is a 400 with a code.</param>
    [HttpGet("usage")]
    public async Task<ActionResult<PlatformUsageDto>> GetUsage(
        [FromQuery] string? day = null, [FromQuery] bool fresh = false, CancellationToken cancellationToken = default)
    {
        var key = CacheKey(day);
        if (!fresh && _cache.TryGetValue(key, out PlatformUsageDto? reused) && reused is not null)
        {
            return Ok(reused);
        }

        var result = await _mediator.Send(new GetPlatformUsageQuery { Day = day }, cancellationToken);
        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        _cache.Set(key, result.Value, ReuseFor);
        return Ok(result.Value);
    }

    public static string CacheKey(string? day) => $"platform-usage:{day?.Trim() ?? string.Empty}";
}
