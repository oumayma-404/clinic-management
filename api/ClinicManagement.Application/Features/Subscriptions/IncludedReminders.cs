using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Subscriptions;

/// <summary>
/// When the SMS reminders a paid period includes begin: on the first day that period covers — which, for a period
/// recorded while the free trial still runs, is the day after the trial ends. Read off the fold, so « when does it
/// start » has the same answer as « période couverte » on the console's history.
/// </summary>
public static class IncludedReminders
{
    /// <summary>
    /// The entries whose reminders must start today: sold with the reminders, not started, not cancelled, and
    /// covering <paramref name="clinicToday"/>. ⚠️ A period whose cover has already ENDED is not due — starting a
    /// forfait for a stretch that is over would switch on a cabinet nobody is paying for.
    /// </summary>
    public static IReadOnlyList<SubscriptionPeriod> DueOn(
        IReadOnlyList<SubscriptionPeriod> ledger, DateTime clinicToday)
    {
        var day = clinicToday.Date;
        return Pending(ledger)
            .Where(p => p.Span.FromDay is { } from
                && from <= day
                && (p.Span.ThroughDay is not { } through || day <= through))
            .Select(p => p.Entry)
            .ToList();
    }

    /// <summary>
    /// The day the next pending period's reminders begin, or null when none is waiting — what the console states
    /// beside « Rappels inclus : non ».
    /// </summary>
    public static DateTime? StartsOn(IReadOnlyList<SubscriptionPeriod> ledger, DateTime clinicToday)
    {
        var day = clinicToday.Date;
        return Pending(ledger)
            .Where(p => p.Span.FromDay is not null
                && (p.Span.ThroughDay is not { } through || day <= through))
            .Select(p => p.Span.FromDay!.Value)
            .OrderBy(d => d)
            .Cast<DateTime?>()
            .FirstOrDefault();
    }

    /// <summary>One entry's start day, or null when it includes no reminders or is cancelled.</summary>
    public static DateTime? StartDayOf(IReadOnlyList<SubscriptionPeriod> ledger, Guid entryId) =>
        Pending(ledger, includeStarted: true)
            .Where(p => p.Entry.Id == entryId)
            .Select(p => p.Span.FromDay)
            .FirstOrDefault();

    private static IEnumerable<(SubscriptionPeriod Entry, PeriodSpan Span)> Pending(
        IReadOnlyList<SubscriptionPeriod> ledger, bool includeStarted = false)
    {
        var spans = SubscriptionLedger
            .FoldWithSpans(ledger.Select(e => e.ToLedgerEntry()))
            .Spans
            .ToDictionary(s => s.EntryId);

        return ledger
            .Where(e => e.IncludesReminders
                && !e.IsCancelled
                && (includeStarted || e.RemindersStartedAtUtc is null)
                && spans.ContainsKey(e.Id))
            .Select(e => (e, spans[e.Id]));
    }
}
