using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Application.Features.Subscriptions.Referrals;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Platform.Queries;

/// <summary>
/// One cabinet's detail (<c>platform-console</c> US-3): the list's own figures, a six-month trend, and who to
/// call.
///
/// <para>⚠️ <b>A query that writes, deliberately.</b> AC-7.3 requires the detail read to be recorded, and the
/// alternative — a command — would be worse in a specific way: <c>RealtimeBroadcastBehavior</c> derives its
/// resource key from the namespace, so a request under <c>.Commands</c> would broadcast into a clinic group on
/// every page load, announcing a change to a cabinet nobody made. Reading is what this does; the ledger row is a
/// consequence of the read, not a use case of its own.</para>
///
/// <para>⚠️ <b>The ledger row is not best-effort, and this is the one place in the codebase where that is the
/// right call.</b> Notification and reminder side effects are swallowed because the operation they follow has
/// already committed and must not be undone by a secondary failure. Here the operation <i>is</i> the thing being
/// recorded: « every detail read is recorded » is false the moment an unrecorded read succeeds, so a failed write
/// fails the read.</para>
///
/// <para>⚠️ <b>The list read is deliberately not recorded</b> (AC-3.5). One list read touches every cabinet, so a
/// row per cabinet per page load would drown every reading anyone actually wants — including this one.</para>
/// </summary>
public class GetPlatformClinicDetailQuery : IRequest<Result<PlatformClinicDetailDto>>
{
    public Guid ClinicId { get; set; }

    /// <summary>The code a vanished cabinet is refused with, so the console renders EC-13's own state rather than
    /// a generic error page. Matched on the code, never on the French sentence.</summary>
    public const string NotFoundCode = "clinic_not_found";

    /// <summary>How many clinic-local months the trend covers (AC-3.1).</summary>
    public const int TrendMonths = 6;
}

public class GetPlatformClinicDetailQueryHandler
    : IRequestHandler<GetPlatformClinicDetailQuery, Result<PlatformClinicDetailDto>>
{
    private readonly IClinicActivityRepository _activityRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicSubscriptionRepository _subscriptions;
    private readonly IPlatformAccessEntryRepository _accessEntryRepository;
    private readonly IPlatformSessionContext _session;
    private readonly IUnitOfWork _unitOfWork;
    /// <summary>The deployment's default storage ceiling (features/camera-photo-import, phase 3). Optional: a test
    /// harness that does not care about storage leaves it out, and the row then reads « no meter ».</summary>
    private readonly IClinicStoragePolicy? _storage;
    private readonly ITenantScope _tenantScope;
    private readonly IMessagingAllowanceRepository _allowances;
    private readonly IClinicReminderSettingsRepository _reminderSettings;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly IClinicRelayRepository _relays;
    private readonly IReferralRepository? _referrals;
    /// <summary>The « rappels activés » announcement's status. Optional like <see cref="_storage"/>: absent reads « none ».</summary>
    private readonly IPlatformNewsRepository? _news;
    private readonly ILogger<GetPlatformClinicDetailQueryHandler> _logger;

    public GetPlatformClinicDetailQueryHandler(
        IClinicActivityRepository activityRepository,
        IUserRepository userRepository,
        IClinicSubscriptionRepository subscriptions,
        IPlatformAccessEntryRepository accessEntryRepository,
        IPlatformSessionContext session,
        IUnitOfWork unitOfWork,
        ITenantScope tenantScope,
        IMessagingAllowanceRepository allowances,
        IClinicReminderSettingsRepository reminderSettings,
        IVendorMessagingAvailability vendorMessaging,
        IClinicRelayRepository relays,
        ILogger<GetPlatformClinicDetailQueryHandler> logger,
        IClinicStoragePolicy? storage = null,
        IReferralRepository? referrals = null,
        IPlatformNewsRepository? news = null)
    {
        _storage = storage;
        _referrals = referrals;
        _news = news;
        _relays = relays;
        _activityRepository = activityRepository;
        _userRepository = userRepository;
        _subscriptions = subscriptions;
        _accessEntryRepository = accessEntryRepository;
        _session = session;
        _unitOfWork = unitOfWork;
        _tenantScope = tenantScope;
        _allowances = allowances;
        _reminderSettings = reminderSettings;
        _vendorMessaging = vendorMessaging;
        _logger = logger;
    }

    public async Task<Result<PlatformClinicDetailDto>> Handle(
        GetPlatformClinicDetailQuery request, CancellationToken cancellationToken)
    {
        // EC-12, as on every console read: an undeclared scope reads zero rows with no error, and « ce cabinet
        // n'existe plus » is exactly what that would look like here.
        PlatformTenantScope.EnsureDeclared(_tenantScope);

        try
        {
            // One clock read for the whole request: the row's forfait figures, the history's own month labels and the
            // per-entry preview must all describe the same month, and two reads either side of Tunisian midnight would
            // not.
            var clinicToday = ClinicClock.ClinicToday();
            var messagingMonth = ClinicClock.MonthKey(clinicToday);

            var row = await _activityRepository.GetClinicRowAsync(
                request.ClinicId, messagingMonth, cancellationToken);

            if (row is null)
            {
                // EC-13. A refusal with a code, not a 500 and not an empty detail: the console turns this into
                // « ce cabinet n'existe plus » with a way back to the portfolio.
                return Result<PlatformClinicDetailDto>.Failure(
                    "Ce cabinet n'existe plus : il a été supprimé depuis l'affichage de la liste.",
                    GetPlatformClinicDetailQuery.NotFoundCode);
            }

            var admin = await _userRepository.GetPrimaryAdminContactAsync(request.ClinicId, cancellationToken);
            var trend = await ReadTrendAsync(request.ClinicId, cancellationToken);
            // clinic-referral: read first — the payment history shows each entry's remises and what cancelling it
            // would do to them.
            var referral = _referrals is null
                ? null
                : await ReferralStandingReader.ReadAsync(row.ClinicId, _referrals, cancellationToken);
            var payments = await ReadPaymentsAsync(row, referral, cancellationToken);
            var suspension = await ReadSuspensionAsync(row.ClinicId, cancellationToken);
            var messaging = await ReadMessagingAsync(row, messagingMonth, cancellationToken);
            var relay = await _relays.GetLatestForClinicAsync(row.ClinicId, cancellationToken);

            // AC-7.3. Staged before the save below, and its failure fails the read — see the class remarks.
            await PlatformAccessLedger.RecordAsync(
                _accessEntryRepository,
                _session,
                row.ClinicId,
                row.Name,
                PlatformAccessAction.ViewedClinic,
                DateTime.UtcNow,
                cancellationToken);

            await _unitOfWork.SaveChangesAsync(cancellationToken);

            return Result<PlatformClinicDetailDto>.Success(new PlatformClinicDetailDto(
                Clinic: PlatformClinicRowMapper.ToDto(
                    row, clinicToday, admin?.Email, relay, DateTime.UtcNow, _storage?.QuotaBytes ?? 0),
                AdminName: admin?.FullName,
                AdminEmail: admin?.Email,
                // No admin at all reads as « inactive » rather than as a reachable person: the screen shows a
                // marker either way, and a missing contact must not look like a live one.
                AdminIsActive: admin?.IsActive ?? false,
                Trend: trend,
                Payments: payments,
                Suspension: suspension,
                Messaging: messaging,
                Referral: referral is null ? null : ToReferralDto(referral)));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error reading the platform detail of clinic {ClinicId}", request.ClinicId);
            return Result<PlatformClinicDetailDto>.Failure("Erreur lors de la lecture de la fiche du cabinet.");
        }
    }

    /// <summary>
    /// The six clinic-local months ending with the current one, oldest first.
    ///
    /// <para>⚠️ <b>Bucketed on <c>ClinicActivityDay.Day</c>, which is already a Tunisian calendar day</b>, so no
    /// timezone arithmetic happens here at all — that conversion was done once by the counter pass and stored. A
    /// second conversion would move the last day of every month into the next one.</para>
    ///
    /// <para>⚠️ <b>Every month is present, including the empty ones.</b> The pass writes a rolling 30-day window
    /// (progress.md DEV-5), so five of these six hold nothing on a young deployment; returning them with
    /// <c>DaysMeasured = 0</c> is what lets the screen say « pas encore mesuré » instead of drawing a cabinet
    /// collapsing to zero the further back the reader looks.</para>
    /// </summary>
    private async Task<IReadOnlyList<PlatformActivityMonthDto>> ReadTrendAsync(
        Guid clinicId, CancellationToken cancellationToken)
    {
        var today = DateOnly.FromDateTime(ClinicClock.ClinicToday());
        var firstMonth = new DateOnly(today.Year, today.Month, 1)
            .AddMonths(-(GetPlatformClinicDetailQuery.TrendMonths - 1));

        var days = await _activityRepository.GetDaysAsync(clinicId, firstMonth, today, cancellationToken);
        var byMonth = days.ToLookup(d => (d.Day.Year, d.Day.Month));

        return Enumerable.Range(0, GetPlatformClinicDetailQuery.TrendMonths)
            .Select(offset => firstMonth.AddMonths(offset))
            .Select(month => Bucket(month, byMonth[(month.Year, month.Month)].ToList()))
            .ToList();
    }

    private static PlatformActivityMonthDto Bucket(DateOnly month, IReadOnlyList<ClinicActivityDay> days) => new(
        Year: month.Year,
        Month: month.Month,
        MonthLabel: ClinicClock.MonthLabelFr(month.Year, month.Month),
        Writes: days.Sum(d => d.Writes),
        Appointments: days.Sum(d => d.Appointments),
        PatientsCreated: days.Sum(d => d.PatientsCreated),
        DaysMeasured: days.Count);

    /// <summary>
    /// AC-6.1's suspension trail — why this cabinet is stopped, by whom and since when, or <b>null when it is not
    /// suspended at all</b>.
    ///
    /// <para>⚠️ <b>Read off the entitlement rather than added to the portfolio JOIN</b>, deliberately: the JOIN is the
    /// one bounded read the whole portfolio is cut from (EC-11), and three columns only the detail renders would ride
    /// on every row of every page for nothing. One extra read on a screen a vendor opens by hand is the cheaper end
    /// of that trade.</para>
    ///
    /// <para>⚠️ <b>The flag itself comes from the row, not from here.</b> Whether the cabinet reads « Suspendu » is
    /// <c>SubscriptionStateReader</c>'s answer on <see cref="PlatformClinicRowMapper"/>'s side — this only explains a
    /// suspension the state has already declared, which is what keeps « suspendu » having one authority.</para>
    /// </summary>
    private async Task<PlatformSuspensionDto?> ReadSuspensionAsync(
        Guid clinicId, CancellationToken cancellationToken)
    {
        var entitlement = await _subscriptions.GetByClinicAsync(clinicId, cancellationToken);

        // `Suspend` requires a motif and stamps the moment, so a suspended entitlement always has both. The guard is
        // for a row written before those fields existed rather than for a state the domain can reach today.
        if (entitlement is not { IsSuspended: true, SuspensionReason: { } reason, SuspendedAtUtc: { } at })
        {
            return null;
        }

        return new PlatformSuspensionDto(reason, at, entitlement.SuspendedBy);
    }

    /// <summary>
    /// AC-3.2's payment history — <b>the companion's ledger, read</b>, never a console-side re-derivation (FR-4).
    ///
    /// <para>⚠️ <b>The « période couverte » of each entry comes from the fold</b>, exactly as the cabinet's own
    /// « Abonnement » screen builds it: the span an entry covers is a function of every non-cancelled entry
    /// recorded before it, so computing it here from the entry alone would produce plausible dates describing
    /// periods no cabinet was ever entitled to.</para>
    ///
    /// <para>⚠️ <b>Newest first, cancelled entries included and marked.</b> An entry is never edited and never
    /// deleted (AC-5.2); a history that hid the cancelled ones would answer « what were we paid, and for what? »
    /// with a tidied version of the truth, on the one screen whose purpose is to check that.</para>
    ///
    /// <para>⚠️ <b>Each live entry also carries what cancelling it would do</b> (AC-5.3, EC-7) — see
    /// <see cref="PreviewCancellation"/>. That is why this takes the JOINed row rather than an id: the preview has to
    /// be read through the FR-1 rule, which needs the cabinet's suspension flag.</para>
    /// </summary>
    private async Task<IReadOnlyList<PlatformSubscriptionEntryDto>> ReadPaymentsAsync(
        PlatformClinicRow row, ReferralStanding? referral, CancellationToken cancellationToken)
    {
        var entries = await _subscriptions.GetEntriesAsync(row.ClinicId, cancellationToken);
        var referralEffects = await ReferralEffectsAsync(referral, entries, cancellationToken);
        var ledger = entries.Select(e => e.ToLedgerEntry()).ToList();
        var spans = SubscriptionLedger.FoldWithSpans(ledger).Spans.ToDictionary(s => s.EntryId);
        var clinicToday = ClinicClock.ClinicToday();

        return entries
            .OrderByDescending(e => e.RecordedAtUtc)
            .ThenByDescending(e => e.Id)
            .Select(e =>
            {
                var span = spans.TryGetValue(e.Id, out var found) ? found : null;
                return new PlatformSubscriptionEntryDto(
                    EntryId: e.Id,
                    Kind: e.Kind.ToString(),
                    KindLabel: SubscriptionLabels.PeriodKind(e.Kind),
                    RecordedOn: e.RecordedOnClinicDay,
                    CoversFrom: span?.FromDay,
                    CoversThrough: span?.ThroughDay,
                    AmountDt: e.Amount,
                    Method: e.Method?.ToString(),
                    MethodLabel: e.Method is { } method ? SubscriptionLabels.PaymentMethod(method) : null,
                    Reference: e.Reference,
                    Note: e.Note,
                    RecordedBy: e.RecordedBy,
                    IsCancelled: e.IsCancelled,
                    CancelledAt: e.CancelledAtUtc,
                    CancelledBy: e.CancelledBy,
                    CancelReason: e.CancelReason,
                    IfCancelled: e.IsCancelled
                        ? null
                        : PreviewCancellation(ledger, e.Id, row, clinicToday) is { } preview
                            ? preview with
                            {
                                ReferralRewardsReturned = referralEffects.ReturnedBy(e.Id),
                                ReferralRewardLostBy = referralEffects.LostBy(e.Id),
                            }
                            : null,
                    IncludesReminders: e.IncludesReminders,
                    RemindersStartOn: e.IncludesReminders && !e.IsCancelled ? span?.FromDay : null,
                    RemindersStartedAt: e.RemindersStartedAtUtc,
                    ListAmountDt: e.ListAmount,
                    ReferralRewardPercent: referralEffects.PercentOn(e.Id));
            })
            .ToList();
    }

    /// <summary>The announcement of the reminders now on, or null when this activation was never announced.</summary>
    private async Task<PlatformRemindersAnnouncementDto?> ReadRemindersAnnouncementAsync(
        Guid clinicId, CancellationToken cancellationToken)
    {
        if (_news is null)
        {
            return null;
        }

        var latest = await _news.GetLatestClinicAnnouncementAsync(
            clinicId, PlatformNewsTopic.RemindersActivated, cancellationToken);
        if (latest is null)
        {
            return null;
        }

        var subscription = await _subscriptions.GetByClinicAsync(clinicId, cancellationToken);
        return RemindersActivatedAnnouncement.BelongsToCurrentActivation(latest.CreatedAtUtc, subscription)
            ? new PlatformRemindersAnnouncementDto(
                latest.Id,
                latest.CreatedAtUtc,
                latest.Recipients,
                latest.Sent,
                latest.Failed,
                InProgress: latest.CompletedAtUtc is null)
            : null;
    }

    /// <summary>
    /// AC-8.1's WhatsApp reminder section: this month's figures, the sender and template state, and the whole
    /// allocation history with each live entry's cancellation consequence beside it.
    ///
    /// <para><b>⚠️ Absent where the deployment does not sell vendor messaging</b> (EC-16). The whole section is null
    /// rather than a set of zeros, so the console renders no heading at all — « absent, not present-and-empty », the
    /// same line every surface of this feature is held to. The capability is asked here, once, rather than by each
    /// field: it is derived from the deployment kind and cannot change within a request.</para>
    ///
    /// <para>⚠️ <b>Every figure comes from the counting row and none of them is folded here.</b> Where that row is
    /// absent the three figures are <b>null</b> and <c>Measured</c> is false (AC-8.3) — filling them from the ledger
    /// would paper over exactly the fault the vendor needs to see, and it would make « non mesuré » unreachable.</para>
    ///
    /// <para>⚠️ <b><c>StandingAllowance</c> is folded and the month's figure is not, deliberately.</b> They answer two
    /// different questions — « what does this cabinet get every month? » and « what was it allowed <i>this</i> month? »
    /// — and they differ whenever a top-up is in play or a lowering is pending. Re-deriving either beside the other is
    /// how the file comes to state two forfaits and label them the same.</para>
    /// </summary>
    private async Task<PlatformMessagingDto?> ReadMessagingAsync(
        PlatformClinicRow row, string monthKey, CancellationToken cancellationToken)
    {
        if (!_vendorMessaging.SellsVendorMessaging)
        {
            return null;
        }

        var entries = await _allowances.GetEntriesAsync(row.ClinicId, cancellationToken);
        var ledger = entries.Select(e => e.ToLedgerEntry()).ToList();
        var settings = await _reminderSettings.GetByClinicIdAsync(row.ClinicId, cancellationToken);

        var senderState = MessagingSender.From(
            settings?.WhatsAppConnectionStatus ?? WhatsAppConnectionStatus.NotConnected,
            settings?.WhatsAppTemplateStatus);

        var history = entries
            .OrderByDescending(e => e.RecordedAtUtc)
            .ThenByDescending(e => e.Id)
            .Select(e => new PlatformMessagingEntryDto(
                EntryId: e.Id,
                Kind: e.Kind.ToString(),
                KindLabel: MessagingAllowanceLabels.Kind(e.Kind),
                Messages: e.Messages,
                EffectiveMonth: e.EffectiveMonth,
                EffectiveMonthLabel: ClinicClock.MonthLabelFr(e.EffectiveMonth),
                RecordedOn: e.RecordedAtUtc,
                AmountDt: e.Amount,
                Method: e.Method?.ToString(),
                MethodLabel: e.Method is { } method ? SubscriptionLabels.PaymentMethod(method) : null,
                Reference: e.Reference,
                Note: e.Note,
                RecordedBy: e.RecordedBy,
                IsCancelled: e.IsCancelled,
                CancelledAt: e.CancelledAtUtc,
                CancelledBy: e.CancelledBy,
                CancelReason: e.CancelReason,
                IfCancelled: e.IsCancelled
                    ? null
                    : PreviewAllowanceCancellation(ledger, e.Id, monthKey, row)))
            .ToList();

        return new PlatformMessagingDto(
            Month: monthKey,
            MonthLabel: ClinicClock.MonthLabelFr(monthKey),
            Allowance: row.HasMessagingMonth ? row.MessagingAllowance : null,
            Consumed: row.HasMessagingMonth ? row.MessagingConsumed : null,
            Remaining: row.HasMessagingMonth
                ? Math.Max(0, row.MessagingAllowance - row.MessagingConsumed)
                : null,
            Measured: row.HasMessagingMonth,
            Exhausted: row.HasMessagingMonth && row.MessagingConsumed >= row.MessagingAllowance,
            StandingAllowance: MessagingAllowanceLedger.StandingInForce(ledger, monthKey),
            SenderState: senderState.ToString(),
            SenderStateLabel: MessagingSender.Label(senderState),
            WhatsAppOffered: _vendorMessaging.OffersWhatsApp,
            // Null stays « we do not track a template for this cabinet », which the console states rather than
            // rendering « Modèle non soumis » about one sending perfectly well on the install's own template.
            TemplateStatus: settings?.WhatsAppTemplateStatus?.ToString(),
            TemplateStatusLabel: settings?.WhatsAppTemplateStatus is { } status
                ? MessagingAllowanceLabels.TemplateStatus(status)
                : null,
            // FR-7b — the granted category, and the vendor's own concern: it is what a message COSTS us, so it is
            // stated here and is a messaging-report finding, while the practice is never shown it (the wording is not
            // theirs to change, and holding their reminders over our commercial exposure is the ungentle enforcement
            // this feature is defined against).
            TemplateCategory: settings?.WhatsAppTemplateCategory,
            TemplateCategoryLabel: MessagingAllowanceLabels.TemplateCategory(settings?.WhatsAppTemplateCategory),
            Entries: history,
            CarriedIn: row.HasMessagingMonth ? row.MessagingCarriedIn : null,
            RemindersIncluded: row.RemindersIncluded,
            Announcement: row.RemindersIncluded
                ? await ReadRemindersAnnouncementAsync(row.ClinicId, cancellationToken)
                : null,
            // A paid period sold « avec rappels SMS » that has not begun yet: the day they switch on.
            RemindersStartOn: row.RemindersIncluded
                ? null
                : IncludedReminders.StartsOn(
                    await _subscriptions.GetEntriesAsync(row.ClinicId, cancellationToken),
                    ClinicClock.ClinicToday()));
    }

    /// <summary>
    /// AC-7.3 — what the cabinet's forfait becomes if <i>this</i> allocation goes, so the confirmation can say it
    /// <b>before</b> the vendor commits.
    ///
    /// <para><b>⚠️ It re-folds the real ledger with that entry marked cancelled, and nothing here does arithmetic.</b>
    /// The tempting shortcut — « the current allowance minus this entry's messages » — is wrong for a <b>standing</b>
    /// entry, which does not add but <i>replaces</i>: cancelling one hands the month back to whatever earlier standing
    /// figure was in force, which may be higher, lower, or absent entirely. Re-folding is also what makes the preview
    /// and the write agree by construction, since <c>MessagingAllowanceRefold</c> runs the same fold over the same rows
    /// a moment later.</para>
    ///
    /// <para>⚠️ <b>Consumption comes from the counting row and is untouched</b> (AC-7.4) — which is the whole point:
    /// this is the number that can put the month into « épuisé », and it is shown beside the reduced forfait rather
    /// than left implicit. With no counting row there is nothing to compare, so the preview reports the new forfait and
    /// <c>Exhausted: false</c> — an unknown is not an exhaustion.</para>
    /// </summary>
    private static PlatformMessagingCancellationPreviewDto PreviewAllowanceCancellation(
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger,
        Guid entryId,
        string monthKey,
        PlatformClinicRow row)
    {
        var without = ledger
            .Select(e => e.Id == entryId ? e with { IsCancelled = true } : e)
            .ToList();

        // « Allowance » stays the month's FORFAIT — what the cancellation's own answer reports (`saved.Value`, the fold)
        // — while « restants » and « épuisé » count what last month carried in too, as the counting row does. The carry
        // is last month's leftover and does not move with this entry.
        var allowance = MessagingAllowanceLedger.Fold(without, monthKey);
        var available = allowance is { } folded ? folded + (row.HasMessagingMonth ? row.MessagingCarriedIn : 0) : (int?)null;
        var consumed = row.HasMessagingMonth ? row.MessagingConsumed : (int?)null;

        return new PlatformMessagingCancellationPreviewDto(
            Allowance: allowance,
            Consumed: consumed,
            Remaining: available is { } left && consumed is { } spent ? Math.Max(0, left - spent) : null,
            Exhausted: available is { } cap && consumed is { } used && used >= cap);
    }

    /// <summary>
    /// AC-5.3 / EC-7 — where the cabinet would stand if this one entry went, so the confirmation can say it
    /// <b>before</b> the vendor commits.
    ///
    /// <para><b>⚠️ It re-folds the real ledger with that entry marked cancelled, and nothing here computes a date.</b>
    /// The tempting shortcut — « the current end minus this entry's duration » — is wrong whenever the entry is not
    /// the latest one, which is precisely the case a correction is for: with durations folded on an exclusive cursor,
    /// removing a <i>middle</i> entry shortens every stretch after it. Re-folding is also what makes the preview and
    /// the write agree by construction rather than by review, since <c>SubscriptionRefold</c> will run the same fold
    /// over the same rows a moment later.</para>
    ///
    /// <para>⚠️ <c>isTrial</c> comes from the <b>previewed</b> fold, not the cabinet's current cover: cancelling a
    /// paid entry can hand the cover back to the trial, and labelling that « Actif » would describe the state the
    /// cabinet is leaving.</para>
    /// </summary>
    /// <summary>The cabinet's parrainage, for the vendor (<c>clinic-referral</c>). Newest invitation first.</summary>
    private static PlatformClinicReferralDto ToReferralDto(ReferralStanding standing) => new(
        ReferralCode: standing.Code,
        ReferredByClinicId: standing.ReferredBy?.ClinicId,
        ReferredByName: standing.Referrer?.Name,
        ReferralFirstPaymentPending: standing.ReferredBy is not null && standing.OwnFirstPaymentAtUtc is null,
        ReferralRewardsUsed: standing.Fold.UsedCount,
        ReferralRewardsAvailable: standing.Fold.AvailableCount,
        ReferralAvailablePercent: standing.Fold.AvailablePercent,
        ReferralMaxRewards: ReferralRewardPolicy.MaxRewards,
        ReferralPercentPerReward: ReferralRewardPolicy.PercentPerReward,
        Items: standing.Items
            .OrderByDescending(i => i.Referral.CreatedAtUtc)
            .ThenBy(i => i.Referral.Id)
            .Select(i => new PlatformReferralItemDto(
                ClinicId: i.Referral.ReferredClinicId,
                Name: i.Friend?.Name ?? "Cabinet",
                City: i.Friend?.City,
                ReferralStatus: i.Status.ToString(),
                ReferralStatusLabel: ReferralLabels.Status(i.Status),
                QualifiedOn: i.Friend?.FirstPaymentAtUtc is { } paid ? ReferralLabels.Day(paid) : null,
                UsedOn: i.Status == ReferralRewardStatus.Used && i.Referral.RewardAppliedAtUtc is { } applied
                    ? ReferralLabels.Day(applied)
                    : null))
            .ToList());

    /// <summary>
    /// What each of this cabinet's payments means for the parrainage: the remises spent on it, the remises cancelling
    /// it would give back, and — for its first payment — the parrain whose remise cancelling it would take away.
    /// </summary>
    private async Task<ReferralEffects> ReferralEffectsAsync(
        ReferralStanding? standing, IReadOnlyList<SubscriptionPeriod> entries, CancellationToken cancellationToken)
    {
        if (standing is null || _referrals is null)
        {
            return ReferralEffects.None;
        }

        var spentOn = standing.Items
            .Where(i => i.Referral.RewardPeriodId is not null)
            .GroupBy(i => i.Referral.RewardPeriodId!.Value)
            .ToDictionary(
                g => g.Key,
                g => (Percent: Math.Min(ReferralRewardPolicy.MaxStackedPercent, g.Sum(i => i.Referral.RewardPercent)),
                      Returned: g.Count(i => i.Status == ReferralRewardStatus.Used)));

        // The one payment whose cancellation would take the parrain's remise away: this cabinet's only live
        // qualifying payment, while that remise has not been spent.
        Guid? onlyQualifying = null;
        var qualifying = entries.Where(e => e.Kind == SubscriptionPeriodKind.Paid && !e.IsCancelled && e.Amount > 0)
            .ToList();
        if (qualifying.Count == 1 && standing.ReferredBy is { } by)
        {
            // Asked of the parrain's own fold: a remise already spent, or one past its limit, is not lost.
            var parrain = await ReferralStandingReader.ReadAsync(by.ClinicId, _referrals, cancellationToken);
            if (parrain.Items.Any(i => i.Referral.Id == by.Id && i.Status == ReferralRewardStatus.Earned))
            {
                onlyQualifying = qualifying[0].Id;
            }
        }

        return new ReferralEffects(spentOn, onlyQualifying, standing.Referrer?.Name ?? "Le cabinet parrain");
    }

    private sealed record ReferralEffects(
        IReadOnlyDictionary<Guid, (int Percent, int Returned)> SpentOn,
        Guid? OnlyQualifyingEntryId,
        string ReferrerName)
    {
        public static readonly ReferralEffects None =
            new(new Dictionary<Guid, (int, int)>(), null, string.Empty);

        public int PercentOn(Guid entryId) => SpentOn.TryGetValue(entryId, out var s) ? s.Percent : 0;

        public int ReturnedBy(Guid entryId) => SpentOn.TryGetValue(entryId, out var s) ? s.Returned : 0;

        public string? LostBy(Guid entryId) => OnlyQualifyingEntryId == entryId ? ReferrerName : null;
    }

    private static PlatformCancellationPreviewDto? PreviewCancellation(
        IReadOnlyList<SubscriptionLedgerEntry> ledger, Guid entryId, PlatformClinicRow row, DateTime clinicToday)
    {
        // FR-13's failure state has no entitlement to move, and the portfolio already says so in words.
        if (!row.HasEntitlement)
        {
            return null;
        }

        var without = ledger
            .Select(e => e.Id == entryId ? e with { IsCancelled = true } : e)
            .ToList();

        var folded = SubscriptionLedger.FoldWithSpans(without);
        var status = SubscriptionStateReader.Read(
            folded.EndsOn,
            row.SubscriptionIsSuspended,
            clinicToday,
            folded.LatestCoverKind == SubscriptionPeriodKind.Trial);

        return new PlatformCancellationPreviewDto(
            EndsOn: status.EndsOn,
            State: status.State.ToString(),
            StateLabel: SubscriptionLabels.State(status.State),
            MakesReadOnly: !status.AllowsWrites);
    }
}
