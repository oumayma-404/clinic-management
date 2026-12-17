using ClinicManagement.Application.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Messaging;

/// <summary>
/// Unused messages roll over and never expire (owner, 2026-11-30): what a month leaves over is carried into the next.
/// <b>The one definition of that chain</b> — the dispatcher's ensure-create, the daily pass, the refold and
/// <c>verify-schema</c> all compute it here.
///
/// <code>
/// carried(M) = remaining(previous row) + the forfait of every month between it and M that has no row
/// </code>
///
/// <para>A month with no row spent nothing, so its whole forfait carries. <c>remaining</c> is floored at zero, so a
/// month never starts in debt — a cancellation that put a past month under water is forgiven, not chased.</para>
///
/// <para>⚠️ <b>A row written before roll-over existed (<c>CarriedInMessages</c> null) carries nothing</b>, and is never
/// rewritten into the chain. Otherwise the first refold after deploy would bank every unused forfait since the cabinet
/// opened — months in which no reminder could even be sent.</para>
/// </summary>
public static class MessagingCarryOver
{
    /// <param name="monthKey">The month being carried into, <c>AAAA-MM</c>.</param>
    /// <param name="previous">The cabinet's latest row strictly before <paramref name="monthKey"/>, or null.</param>
    /// <param name="ledger">The cabinet's whole allocation ledger, for the months between that have no row.</param>
    public static int CarriedInto(
        string monthKey,
        ClinicMessagingMonth? previous,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(monthKey);
        ArgumentNullException.ThrowIfNull(ledger);

        return previous is null
            ? 0
            : CarriedInto(
                monthKey,
                previous.MonthKey,
                previous.CarriedInMessages,
                previous.AllowanceMessages,
                previous.ConsumedMessages,
                ledger);
    }

    /// <summary>
    /// The same rule over the previous row's stored figures — what <c>verify-schema</c> reads, since it builds no
    /// entities. The entity overload above delegates here, so the two cannot drift.
    /// </summary>
    public static int CarriedInto(
        string monthKey,
        string previousMonthKey,
        int? previousCarriedIn,
        int previousAllowance,
        int previousConsumed,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(monthKey);
        ArgumentNullException.ThrowIfNull(ledger);

        if (previousCarriedIn is null)
        {
            return 0;
        }

        if (string.CompareOrdinal(previousMonthKey, monthKey) >= 0)
        {
            throw new ArgumentException(
                $"The previous row ({previousMonthKey}) must come before {monthKey}.", nameof(previousMonthKey));
        }

        // `ClinicMessagingMonth.RemainingMessages`, from the stored figures: floored, so a month never starts in debt.
        var carried = Math.Max(0, previousAllowance + previousCarriedIn.Value - previousConsumed);
        for (var month = ClinicClock.NextMonthKey(previousMonthKey);
             string.CompareOrdinal(month, monthKey) < 0;
             month = ClinicClock.NextMonthKey(month))
        {
            carried += MessagingAllowanceLedger.Fold(ledger, month) ?? 0;
        }

        return carried;
    }

    /// <summary>
    /// Rewrites the carried-in balance of <paramref name="rows"/>, oldest first, each from the one before it.
    /// Call it <b>after</b> the rows' allowances are refolded — a month's remaining balance depends on its forfait.
    /// </summary>
    /// <param name="previous">The row just before the first of <paramref name="rows"/>, or null.</param>
    /// <returns>The rows whose figure changed, for the caller to stage.</returns>
    public static IReadOnlyList<ClinicMessagingMonth> Rechain(
        ClinicMessagingMonth? previous,
        IEnumerable<ClinicMessagingMonth> rows,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger,
        DateTime whenUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);

        var changed = new List<ClinicMessagingMonth>();
        foreach (var row in rows.OrderBy(r => r.MonthKey, StringComparer.Ordinal))
        {
            // A pre-roll-over row keeps its null: see the class note.
            if (row.CarriedInMessages is not null)
            {
                var carried = CarriedInto(row.MonthKey, previous, ledger);
                if (row.CarriedInMessages != carried)
                {
                    row.SetCarriedIn(carried, whenUtc);
                    changed.Add(row);
                }
            }

            previous = row;
        }

        return changed;
    }
}
