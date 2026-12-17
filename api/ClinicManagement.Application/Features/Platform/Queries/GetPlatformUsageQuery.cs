using System.Globalization;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Platform.Queries;

/// <summary>
/// The console's « Utilisation » page (<c>console-usage-live</c>): every cabinet's use of one Tunisian day, read from
/// the database when the page opens — not from the nightly counters the portfolio shows.
/// <para>Not recorded in the access journal, like the portfolio list (AC-3.5): one read across every cabinet.</para>
/// </summary>
public class GetPlatformUsageQuery : IRequest<Result<PlatformUsageDto>>
{
    public const string InvalidDayCode = "usage_day_invalid";

    public const string FutureDayCode = "usage_day_in_future";

    /// <summary><c>AAAA-MM-JJ</c>, a Tunisian day; absent means today.</summary>
    public string? Day { get; set; }
}

public class GetPlatformUsageQueryHandler : IRequestHandler<GetPlatformUsageQuery, Result<PlatformUsageDto>>
{
    private readonly IPlatformUsageRepository _usage;
    private readonly IClinicActivityRepository _activity;
    private readonly ITenantScope _tenantScope;
    private readonly ILogger<GetPlatformUsageQueryHandler> _logger;

    public GetPlatformUsageQueryHandler(
        IPlatformUsageRepository usage,
        IClinicActivityRepository activity,
        ITenantScope tenantScope,
        ILogger<GetPlatformUsageQueryHandler> logger)
    {
        _usage = usage;
        _activity = activity;
        _tenantScope = tenantScope;
        _logger = logger;
    }

    public async Task<Result<PlatformUsageDto>> Handle(GetPlatformUsageQuery request, CancellationToken cancellationToken)
    {
        PlatformTenantScope.EnsureDeclared(_tenantScope);

        var nowUtc = DateTime.UtcNow;
        var today = ClinicClock.ClinicToday(nowUtc);
        var day = today;

        if (!string.IsNullOrWhiteSpace(request.Day))
        {
            if (!DateTime.TryParseExact(
                    request.Day.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
            {
                return Result<PlatformUsageDto>.Failure(
                    "Ce jour n'est pas une date valide (AAAA-MM-JJ).", GetPlatformUsageQuery.InvalidDayCode);
            }

            if (parsed.Date > today)
            {
                return Result<PlatformUsageDto>.Failure(
                    "Ce jour n'est pas encore arrivé.", GetPlatformUsageQuery.FutureDayCode);
            }

            day = parsed.Date;
        }

        try
        {
            var (fromUtc, toUtc) = PlatformUsageReport.AuditWindow(day);
            var dayFromUtc = ClinicClock.StartOfLocalDayUtc(day);
            var dayToUtc = ClinicClock.LastTickOfLocalDayUtc(day);

            // Sequential: every read shares the request's DbContext.
            var clinics = await _activity.GetPortfolioAsync(
                new PlatformPortfolioFilter(ClinicToday: today), paging: null, cancellationToken);
            var auditRows = await _usage.GetAuditRowsAsync(fromUtc, toUtc, cancellationToken);
            var appointments = await _usage.GetAppointmentsAsync(dayFromUtc, dayToUtc, cancellationToken);
            var waitingRoom = await _usage.GetWaitingRoomVisitsAsync(cancellationToken);
            var sessions = await _usage.GetSessionsAsync(dayFromUtc, dayToUtc, cancellationToken);
            var staff = await _usage.GetStaffAsync(cancellationToken);
            var totals = await _usage.GetTotalsAsync(nowUtc, cancellationToken);

            return Result<PlatformUsageDto>.Success(PlatformUsageReport.Build(new PlatformUsageInputs(
                day, nowUtc, clinics.Items, auditRows, appointments, waitingRoom, sessions, staff, totals)));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error reading the platform usage for {Day}", day);
            return Result<PlatformUsageDto>.Failure("Erreur lors de la lecture de l'utilisation des cabinets.");
        }
    }
}
