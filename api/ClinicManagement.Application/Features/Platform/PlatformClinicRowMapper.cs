using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Relay;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>
/// The one place a JOINed <see cref="PlatformClinicRow"/> becomes the row both console screens render.
///
/// <para><b>Shared rather than written twice.</b> AC-3.1 is « the same figures », and the list and the detail held
/// byte-identical mappers until Part 4 gave them something to disagree about: the entitlement state, which is
/// <i>derived</i> rather than copied. Two derivations would drift into a cabinet reading « Actif » in the portfolio
/// and « Expiré » when opened, and both screens would look right on their own.</para>
///
/// <para>⚠️ <b>The state comes from <c>SubscriptionStateReader</c> and from nothing else</b> (FR-4). The console
/// introduces no second answer to « where does this cabinet stand? » — the gate, the cabinet's own « Abonnement »
/// screen, the banner, the warning job and the vendor verbs all read that one rule, and a console-side fold would be
/// exactly the duplication this feature is defined around.</para>
/// </summary>
public static class PlatformClinicRowMapper
{
    /// <summary>
    /// What the state column says for a cabinet with <b>no entitlement row at all</b> — FR-13's failure state.
    ///
    /// <para>⚠️ Deliberately its own sentence rather than a blank or an « Expiré »: nobody chose it, no payment
    /// fixes it, and the vendor's action is to find out how a cabinet was created without one. « Sans échéance » is
    /// a different thing entirely and is what a grandfathered cabinet reads.</para>
    /// </summary>
    public const string NoEntitlementLabel = "Aucun abonnement";

    /// <summary>A cabinet's subscription state, or null with no entitlement — there is no date or flag to read (FR-13).</summary>
    public static SubscriptionStatus? StatusOf(PlatformClinicRow row, DateTime clinicToday) =>
        row.HasEntitlement
            ? SubscriptionStateReader.Read(
                row.SubscriptionEndsOn,
                row.SubscriptionIsSuspended,
                clinicToday,
                row.LatestCoverKind == SubscriptionPeriodKind.Trial)
            : null;

    /// <param name="adminEmail">
    /// The cabinet's administrator, resolved by its caller — batched over the page in the list, singly in the fiche.
    /// It is a parameter rather than a member of <see cref="PlatformClinicRow"/> because that record is the one
    /// bounded portfolio JOIN (EC-11), and « which admin is the contact? » is a precedence rule that belongs to
    /// <c>IUserRepository</c> and must not be written a second time in SQL here.
    /// </param>
    /// <param name="relay">
    /// The cabinet's newest PC de secours row, or null — batched over the page in the list, singly in the fiche, like
    /// <paramref name="adminEmail"/>. Required rather than defaulted, so a third caller cannot forget it and render
    /// every cabinet as « Aucun ».
    /// </param>
    /// <param name="defaultQuotaBytes">The deployment's ceiling (<c>IClinicStoragePolicy.QuotaBytes</c>), used where the
    /// cabinet has none of its own; 0 where nothing is enforced, which the console reads as « no meter ».</param>
    public static PlatformClinicRowDto ToDto(
        PlatformClinicRow row, DateTime clinicToday, string? adminEmail, ClinicRelay? relay, DateTime nowUtc,
        long defaultQuotaBytes = 0)
    {
        ArgumentNullException.ThrowIfNull(row);
        var relayReading = ClinicRelayHealth.Read(relay, nowUtc);

        var status = StatusOf(row, clinicToday);

        return new PlatformClinicRowDto(
            ClinicId: row.ClinicId,
            Name: row.Name,
            City: row.City,
            CreatedAt: row.CreatedAt,
            AdminEmail: adminEmail,
            ClinicPhone: row.ClinicPhone,
            Plan: row.Plan?.ToString(),
            PlanLabel: row.Plan is { } plan ? SubscriptionLabels.Plan(plan) : null,
            State: status?.State.ToString(),
            StateLabel: status is { } s ? SubscriptionLabels.State(s.State) : NoEntitlementLabel,
            EndsOn: status?.EndsOn,
            DaysRemaining: status?.DaysRemaining,
            Users: row.Users,
            Patients: row.Patients,
            Appointments30d: row.Appointments30d,
            Writes7d: row.Writes7d,
            Writes30d: row.Writes30d,
            ActiveDays30d: row.ActiveDays30d,
            LastWriteAt: row.LastWriteAt,
            LastLoginAt: row.LastLoginAt,
            CountersComputedAt: row.CountersComputedAt,
            // ⚠️ Null, not zero, for a cabinet with no counting row (AC-8.3). The row carries a flag and two plain
            // ints — a projection cannot express « absent » in an int — and this is the one place that turns the flag
            // back into the distinction every screen renders. Reading the ints without the flag would report a broken
            // counter as a practice that sent nothing.
            MessagingMeasured: row.HasMessagingMonth,
            MessagingAllowance: row.HasMessagingMonth ? row.MessagingAllowance : null,
            MessagingConsumed: row.HasMessagingMonth ? row.MessagingConsumed : null,
            MessagingRemaining: row.HasMessagingMonth
                ? Math.Max(0, row.MessagingAllowance - row.MessagingConsumed)
                : null,
            // False where nothing was measured: an unknown is not an exhaustion, and the console's own « épuisé » chip
            // must not light up for a cabinet whose real problem is that nothing is counting.
            MessagingExhausted: row.HasMessagingMonth && row.MessagingConsumed >= row.MessagingAllowance,
            RemindersIncluded: row.RemindersIncluded,
            RelayState: RelayLabels.Key(relayReading.State),
            RelayLabel: RelayLabels.Short(relayReading, nowUtc),
            StorageUsedBytes: row.HostedBytes,
            StorageQuotaBytes: defaultQuotaBytes > 0 ? row.StorageQuotaBytes ?? defaultQuotaBytes : 0,
            StorageQuotaIsCustom: defaultQuotaBytes > 0 && row.StorageQuotaBytes is not null);
    }
}
