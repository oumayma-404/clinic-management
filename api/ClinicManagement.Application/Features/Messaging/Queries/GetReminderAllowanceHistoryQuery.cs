using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Messaging.Queries;

/// <summary>
/// The cabinet's reminder consumption month by month — the current Tunisian month plus the twelve before it, newest
/// first (AC-2.3).
///
/// <para><b>⚠️ Floored, not padded (D-5).</b> The list starts at the <b>later</b> of the cabinet's creation month and
/// its first month <b>under roll-over</b>, and every month below that floor is <b>omitted entirely</b> — the same
/// treatment AC-2.4 gives a month before the cabinet existed. It needs no config key and no floor column: a row whose
/// <c>CarriedInMessages</c> is null was written before roll-over, and <c>AddRemindersOptionAndCarryOver</c> started the
/// chain at 0 on the month it ran.</para>
///
/// <para>⚠️ <b>Rows written before roll-over are not shown, though they exist</b> (owner, 2026-12-01). Their figure was
/// the WhatsApp placeholder every cabinet was provisioned with, not a forfait anybody could spend, and its « restant »
/// never carried — so « août 200 · 0 envoyé · 200 restants » above a December that starts at 200 read as 800 messages
/// lost, under a promise that unused messages are never lost.</para>
///
/// <para><b>⚠️ A gap INSIDE the range still reads « non mesuré », and that is the point.</b> The floor removes months
/// nobody promised to count; a hole above it means the daily pass did not run (FR-1a), which is exactly what the
/// reading is for.</para>
/// </summary>
public class GetReminderAllowanceHistoryQuery : IRequest<Result<ReminderAllowanceHistoryDto>>
{
    /// <summary>
    /// How many months precede the current one. Twelve, per AC-2.3 — « la même période l'an dernier » is the
    /// comparison a practice makes, and the read is bounded rather than all-time (NFR performance).
    /// </summary>
    public const int PrecedingMonths = 12;
}

public class GetReminderAllowanceHistoryQueryHandler
    : IRequestHandler<GetReminderAllowanceHistoryQuery, Result<ReminderAllowanceHistoryDto>>
{
    private readonly IMessagingAllowanceRepository _allowances;
    private readonly IClinicRepository _clinics;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly ILogger<GetReminderAllowanceHistoryQueryHandler> _logger;

    public GetReminderAllowanceHistoryQueryHandler(
        IMessagingAllowanceRepository allowances,
        IClinicRepository clinics,
        ICurrentClinicResolver clinicResolver,
        ILogger<GetReminderAllowanceHistoryQueryHandler> logger)
    {
        _allowances = allowances;
        _clinics = clinics;
        _clinicResolver = clinicResolver;
        _logger = logger;
    }

    public async Task<Result<ReminderAllowanceHistoryDto>> Handle(
        GetReminderAllowanceHistoryQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var clinicResult = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinicResult.IsFailure)
            {
                return Result<ReminderAllowanceHistoryDto>.Failure(clinicResult.Error ?? "Cabinet introuvable.");
            }

            var clinicId = clinicResult.Value;
            var currentMonth = ClinicClock.CurrentMonthKey();

            // Newest first, current month included — the order the table renders in, decided here rather than in
            // the browser so « the twelve preceding months » has one meaning.
            var window = new List<string> { currentMonth };
            window.AddRange(
                ClinicClock.PrecedingMonthKeys(currentMonth, GetReminderAllowanceHistoryQuery.PrecedingMonths));

            var rows = await _allowances.GetMonthsAsync(clinicId, window[^1], cancellationToken);
            var byMonth = rows.ToDictionary(r => r.MonthKey, StringComparer.Ordinal);

            var floor = await ResolveFloorAsync(clinicId, FirstRollOverMonth(rows, currentMonth), cancellationToken);

            var months = window
                .Where(key => floor is null || string.CompareOrdinal(key, floor) >= 0)
                .Select(key => ToDto(key, byMonth.GetValueOrDefault(key)))
                .ToList();

            return Result<ReminderAllowanceHistoryDto>.Success(new ReminderAllowanceHistoryDto(months));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error reading the WhatsApp reminder allowance history.");
            return Result<ReminderAllowanceHistoryDto>.Failure(
                "Erreur lors de la lecture de l'historique du forfait de rappels.");
        }
    }

    private static ReminderAllowanceMonthDto ToDto(string monthKey, Domain.Entities.ClinicMessagingMonth? row) => new(
        monthKey,
        ClinicClock.MonthLabelFr(monthKey),
        row?.AvailableMessages,
        // A measured 0 stays 0 and reads « 0 rappel envoyé » (AC-2.4). Only an absent row is null.
        row?.ConsumedMessages,
        row is not null,
        row is null ? null : row.CarriedInMessages ?? 0);

    /// <summary>
    /// The earliest month counted under roll-over (a non-null <c>CarriedInMessages</c>). Rows exist but none carries
    /// → the current month, so nothing written before roll-over is listed; no rows at all → null, and the creation
    /// month alone floors the list as before.
    /// </summary>
    private static string? FirstRollOverMonth(IEnumerable<Domain.Entities.ClinicMessagingMonth> rows, string currentMonth)
    {
        string? first = null;
        var anyRow = false;
        foreach (var row in rows)
        {
            anyRow = true;
            if (row.CarriedInMessages is null)
            {
                continue;
            }

            if (first is null || string.CompareOrdinal(row.MonthKey, first) < 0)
            {
                first = row.MonthKey;
            }
        }

        return first ?? (anyRow ? currentMonth : null);
    }

    /// <summary>
    /// D-5's floor: the <b>later</b> of the cabinet's creation month and its first month under roll-over, or null
    /// when neither is knowable — in which case the whole window is shown rather than nothing, since an unreadable
    /// creation date must not silently empty the table (EC-12's rule, one field over).
    /// </summary>
    private async Task<string?> ResolveFloorAsync(
        Guid clinicId, string? earliestMeasured, CancellationToken cancellationToken)
    {
        var clinic = await _clinics.GetByIdAsync(clinicId, cancellationToken);
        var creationMonth = clinic is null
            ? null
            : ClinicClock.MonthKey(ClinicClock.ToClinicLocal(clinic.CreatedAt));

        if (creationMonth is null)
        {
            return earliestMeasured;
        }

        return earliestMeasured is null || string.CompareOrdinal(creationMonth, earliestMeasured) >= 0
            ? creationMonth
            : earliestMeasured;
    }
}
