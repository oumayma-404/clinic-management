using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>
/// What switching a cabinet's reminders option on or off writes: the option on the entitlement, and the standing
/// forfait that moves with it. Two doors use it — the console's « Activer / Couper les rappels » and the automatic
/// start of the reminders a paid period includes (<see cref="Subscriptions.IncludedRemindersStarter"/>) — so « what
/// does switching on give a cabinet » has one answer.
///
/// <para>It stages and saves; it never announces, journals or re-syncs the agenda — each door does those itself,
/// because they differ (a console session vs. a job acting on a recorded decision).</para>
/// </summary>
public static class RemindersOptionSwitch
{
    /// <summary>
    /// What a switch staged. <paramref name="Changed"/> false = the option already had that value: nothing was staged,
    /// since a repeated switch is not a second decision. <paramref name="Entry"/> null = the figure in force was
    /// already right.
    /// </summary>
    public sealed record Staged(
        bool Changed,
        MessagingAllowanceEntry? Entry,
        IReadOnlyList<MessagingAllowanceLedgerEntry> LedgerAfter,
        string CurrentMonth);

    /// <summary>Sets the option and stages the forfait (never saves).</summary>
    public static async Task<Staged> StageAsync(
        ClinicSubscription subscription,
        bool included,
        string actor,
        DateTime nowUtc,
        int defaultMessagesPerMonth,
        IClinicSubscriptionRepository subscriptions,
        IMessagingAllowanceRepository allowances,
        CancellationToken cancellationToken)
    {
        var currentMonth = ClinicClock.CurrentMonthKey();
        var entries = await allowances.GetEntriesAsync(subscription.ClinicId, cancellationToken);
        var ledger = entries.Select(e => e.ToLedgerEntry()).ToList();

        if (!subscription.SetRemindersIncluded(included, actor, nowUtc))
        {
            return new Staged(false, null, ledger, currentMonth);
        }

        await subscriptions.UpdateAsync(subscription, cancellationToken);

        var entry = PlanForfait(
            subscription.ClinicId, included, ledger, currentMonth, actor, nowUtc, defaultMessagesPerMonth);
        if (entry is not null)
        {
            await allowances.AddEntryAsync(entry, cancellationToken);
        }

        var after = entry is null ? ledger : ledger.Append(entry.ToLedgerEntry()).ToList();
        return new Staged(true, entry, after, currentMonth);
    }

    /// <summary>The standing figure a cabinet has this month once switched on (what its announcement states).</summary>
    public static int MonthlyMessages(Staged staged, int defaultMessagesPerMonth) =>
        MessagingAllowanceLedger.StandingInForce(staged.LedgerAfter, staged.CurrentMonth) ?? defaultMessagesPerMonth;

    /// <summary>
    /// One save for everything the caller staged — through the refold when the forfait moved, since this month's
    /// counting row (and the carry chain after it) must follow the ledger.
    /// </summary>
    public static async Task<Result> SaveAsync(
        Guid clinicId,
        Staged staged,
        IMessagingAllowanceRepository allowances,
        IUnitOfWork unitOfWork,
        ILogger logger,
        CancellationToken cancellationToken)
    {
        if (staged.Entry is null)
        {
            await unitOfWork.SaveChangesAsync(cancellationToken);
            return Result.Success();
        }

        return await MessagingAllowanceRefold.SaveAsync(
            clinicId, staged.Entry, staged.CurrentMonth, allowances, unitOfWork, logger, cancellationToken);
    }

    /// <summary>
    /// The standing entry the switch records, or null where the figure in force is already the right one.
    ///
    /// <list type="bullet">
    /// <item><b>On</b> — the last figure the cabinet had above zero, else the deployment's default (200), from this
    /// month.</item>
    /// <item><b>Off</b> — 0 from <b>this</b> month (see the console command for why not next month). What was banked
    /// is kept.</item>
    /// </list>
    /// </summary>
    public static MessagingAllowanceEntry? PlanForfait(
        Guid clinicId,
        bool included,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger,
        string currentMonth,
        string actor,
        DateTime nowUtc,
        int defaultMessagesPerMonth)
    {
        var inForce = MessagingAllowanceLedger.StandingInForce(ledger, currentMonth);

        if (!included)
        {
            return inForce is null or 0
                ? null
                : MessagingAllowanceEntry.Create(
                    clinicId,
                    MessagingAllowanceKind.Standing,
                    messages: 0,
                    effectiveMonth: currentMonth,
                    recordedAtUtc: nowUtc,
                    note: "Rappels retirés : plus de nouveau forfait. Les messages non utilisés restent acquis.",
                    recordedBy: actor);
        }

        if (inForce is > 0)
        {
            return null;
        }

        var figure = LastFigureOrDefault(ledger, defaultMessagesPerMonth);
        return MessagingAllowanceEntry.Create(
            clinicId,
            MessagingAllowanceKind.Standing,
            messages: figure,
            effectiveMonth: currentMonth,
            recordedAtUtc: nowUtc,
            note: $"Rappels inclus : {figure} messages par mois.",
            recordedBy: actor);
    }

    /// <summary>
    /// The last monthly figure the cabinet had above zero — so switching off and on again gives back a forfait raised
    /// to 400 rather than the default — else the deployment's default.
    /// </summary>
    private static int LastFigureOrDefault(
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger, int defaultMessagesPerMonth)
    {
        var last = ledger
            .Where(e => !e.IsCancelled && e.Kind == MessagingAllowanceKind.Standing && e.Messages > 0)
            .OrderBy(e => e.EffectiveMonth, StringComparer.Ordinal)
            .ThenBy(e => e.RecordedAtUtc)
            .ThenBy(e => e.Id)
            .LastOrDefault();

        return last?.Messages ?? defaultMessagesPerMonth;
    }
}
