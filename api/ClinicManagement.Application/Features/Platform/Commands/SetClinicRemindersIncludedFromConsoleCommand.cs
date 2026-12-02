using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Platform.Commands;

/// <summary>
/// The vendor switches a cabinet's <b>reminders option</b> on or off from the console (owner, 2026-11-30: not every
/// subscription includes reminders, and the vendor turns them on). The option and the forfait move together:
///
/// <list type="bullet">
/// <item><b>On</b> — sending starts at once, and the cabinet gets its monthly forfait from this month: the last figure it
/// had, else <see cref="IMessagingAllowancePolicy.DefaultMessagesPerMonth"/> (200).</item>
/// <item><b>Off</b> — sending stops at once, and the standing figure goes to 0 <b>this month</b>, so nothing more
/// accrues. What the cabinet had banked is kept and comes back if the option is switched on again.</item>
/// </list>
///
/// <para>⚠️ <b>« Off » records its 0 for the CURRENT month, which a lowering otherwise never does</b>
/// (<c>MessagingAllowancePlan</c>: a lowering waits for next month so a practice is not cut off mid-afternoon). That
/// rule protects sending, and here sending stops anyway because the option is off. Deferring the 0 would instead leave
/// a pending entry that a later « on » in the same month could not supersede, since the fold orders by effective month
/// first: the cabinet would be switched on and then fall back to 0 on the 1st.</para>
///
/// <para>⚠️ <b>A repeated switch changes nothing and records nothing</b> — a double tap is not two decisions.</para>
///
/// <para>⚠️ <b>« On » enqueues the reminders of every visit already booked</b>
/// (<see cref="IReminderScheduler.ResyncUpcomingForClinicAsync"/>), post-commit: reminders are otherwise only
/// enqueued when a visit is created or edited, and a cabinet switched on would get nothing for its agenda.</para>
///
/// <para>The journal row is staged before the single save, so the switch, the forfait and the record of who did it land
/// in one transaction — every console write's shape.</para>
///
/// <para>⚠️ <b>« On » also stages the cabinet's « Les rappels SMS sont activés » announcement</b> in that save (owner,
/// 2026-12-02: every real off → on is announced); the controller queues its e-mails.</para>
/// </summary>
public class SetClinicRemindersIncludedFromConsoleCommand : IRequest<Result<PlatformRemindersSwitchedDto>>
{
    public Guid ClinicId { get; set; }

    public bool Included { get; set; }
}

public class SetClinicRemindersIncludedFromConsoleCommandHandler
    : IRequestHandler<SetClinicRemindersIncludedFromConsoleCommand, Result<PlatformRemindersSwitchedDto>>
{
    public const string UnknownClinicCode = "clinic_not_found";

    public const string NotSoldCode = "reminders_not_sold";

    public const string NoSubscriptionCode = "subscription_missing";

    public const string NotSoldError =
        "Ce déploiement n'envoie pas de rappels depuis notre compte : chaque cabinet configure les siens.";

    public const string NoSubscriptionError =
        "Ce cabinet n'a pas d'abonnement enregistré : impossible d'y attacher l'option rappels.";

    private readonly IClinicRepository _clinics;
    private readonly IClinicSubscriptionRepository _subscriptions;
    private readonly IMessagingAllowanceRepository _allowances;
    private readonly IMessagingAllowancePolicy _policy;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly IPlatformAccessEntryRepository _accessEntries;
    private readonly IPlatformSessionContext _session;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ITenantScope _tenantScope;
    private readonly IReminderScheduler _reminderScheduler;
    private readonly IRemindersAnnouncer _announcer;
    private readonly ILogger<SetClinicRemindersIncludedFromConsoleCommandHandler> _logger;

    public SetClinicRemindersIncludedFromConsoleCommandHandler(
        IClinicRepository clinics,
        IClinicSubscriptionRepository subscriptions,
        IMessagingAllowanceRepository allowances,
        IMessagingAllowancePolicy policy,
        IVendorMessagingAvailability vendorMessaging,
        IPlatformAccessEntryRepository accessEntries,
        IPlatformSessionContext session,
        IUnitOfWork unitOfWork,
        ITenantScope tenantScope,
        IReminderScheduler reminderScheduler,
        IRemindersAnnouncer announcer,
        ILogger<SetClinicRemindersIncludedFromConsoleCommandHandler> logger)
    {
        _clinics = clinics;
        _subscriptions = subscriptions;
        _allowances = allowances;
        _policy = policy;
        _vendorMessaging = vendorMessaging;
        _accessEntries = accessEntries;
        _session = session;
        _unitOfWork = unitOfWork;
        _tenantScope = tenantScope;
        _reminderScheduler = reminderScheduler;
        _announcer = announcer;
        _logger = logger;
    }

    public async Task<Result<PlatformRemindersSwitchedDto>> Handle(
        SetClinicRemindersIncludedFromConsoleCommand request, CancellationToken cancellationToken)
    {
        // EC-12, as on every console path: an undeclared scope would read zero rows and call every cabinet unknown.
        PlatformTenantScope.EnsureDeclared(_tenantScope);

        try
        {
            if (!_vendorMessaging.SellsVendorMessaging)
            {
                return Result<PlatformRemindersSwitchedDto>.Failure(NotSoldError, NotSoldCode);
            }

            var clinic = await _clinics.GetByIdAsync(request.ClinicId, cancellationToken);
            if (clinic is null)
            {
                return Result<PlatformRemindersSwitchedDto>.Failure("Cabinet introuvable.", UnknownClinicCode);
            }

            var subscription = await _subscriptions.GetByClinicAsync(clinic.Id, cancellationToken);
            if (subscription is null)
            {
                return Result<PlatformRemindersSwitchedDto>.Failure(NoSubscriptionError, NoSubscriptionCode);
            }

            var currentMonth = ClinicClock.CurrentMonthKey();
            var entries = await _allowances.GetEntriesAsync(clinic.Id, cancellationToken);
            var ledger = entries.Select(e => e.ToLedgerEntry()).ToList();

            var accountId = PlatformAccessLedger.RequireAccountId(_session);
            var actor = AuditActor.Console(accountId).UserId;
            var now = DateTime.UtcNow;

            if (!subscription.SetRemindersIncluded(request.Included, actor, now))
            {
                return await AnswerAsync(clinic.Id, subscription.RemindersIncluded, ledger, currentMonth, cancellationToken);
            }

            await _subscriptions.UpdateAsync(subscription, cancellationToken);

            var entry = PlanForfait(clinic.Id, request.Included, ledger, currentMonth, actor, now);
            if (entry is not null)
            {
                await _allowances.AddEntryAsync(entry, cancellationToken);
            }

            await PlatformAccessLedger.RecordAsync(
                _accessEntries,
                _session,
                clinic.Id,
                clinic.Name,
                request.Included ? PlatformAccessAction.RemindersIncluded : PlatformAccessAction.RemindersExcluded,
                now,
                cancellationToken,
                messagingAllowanceEntryId: entry?.Id);

            var after = entry is null ? ledger : ledger.Append(entry.ToLedgerEntry()).ToList();
            var announcement = request.Included
                ? await _announcer.StageAsync(
                    clinic.Id,
                    MessagingAllowanceLedger.StandingInForce(after, currentMonth) ?? _policy.DefaultMessagesPerMonth,
                    Guid.NewGuid(),
                    now,
                    cancellationToken)
                : null;

            // One save for the switch, the forfait and the journal row — through the refold when the forfait moved,
            // since this month's counting row (and the carry chain after it) must follow the ledger.
            if (entry is not null)
            {
                var saved = await MessagingAllowanceRefold.SaveAsync(
                    clinic.Id, entry, currentMonth, _allowances, _unitOfWork, _logger, cancellationToken);

                if (saved.IsFailure)
                {
                    return Result<PlatformRemindersSwitchedDto>.FailureFrom(saved);
                }
            }
            else
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }

            _logger.LogInformation(
                "Console account {AccountId} switched clinic {ClinicId}'s reminders {State}",
                accountId, clinic.Id, request.Included ? "on" : "off");

            // « 24 h avant le rendez-vous » is a promise about the visits already in the agenda too: reminders are only
            // enqueued when a visit is booked or edited, so switching on must enqueue them for every upcoming visit.
            // Switching off needs nothing — the dispatcher parks what is queued, and switching on again re-syncs.
            if (request.Included)
            {
                await _reminderScheduler.ResyncUpcomingForClinicAsync(clinic.Id, cancellationToken);
            }

            return await AnswerAsync(
                clinic.Id, request.Included, after, currentMonth, cancellationToken, announcement?.Id);
        }
        catch (ArgumentException ex)
        {
            return Result<PlatformRemindersSwitchedDto>.Failure(ex.Message);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error switching the reminders option of clinic {ClinicId}", request.ClinicId);
            return Result<PlatformRemindersSwitchedDto>.Failure("Erreur lors du changement de l'option rappels.");
        }
    }

    /// <summary>
    /// The standing entry the switch records, or null where the figure in force is already the right one. Public so
    /// the rule is assertable without a database.
    /// </summary>
    public MessagingAllowanceEntry? PlanForfait(
        Guid clinicId,
        bool included,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger,
        string currentMonth,
        string actor,
        DateTime nowUtc)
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

        var figure = LastFigureOrDefault(ledger);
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
    private int LastFigureOrDefault(IReadOnlyList<MessagingAllowanceLedgerEntry> ledger)
    {
        var last = ledger
            .Where(e => !e.IsCancelled && e.Kind == MessagingAllowanceKind.Standing && e.Messages > 0)
            .OrderBy(e => e.EffectiveMonth, StringComparer.Ordinal)
            .ThenBy(e => e.RecordedAtUtc)
            .ThenBy(e => e.Id)
            .LastOrDefault();

        return last?.Messages ?? _policy.DefaultMessagesPerMonth;
    }

    private async Task<Result<PlatformRemindersSwitchedDto>> AnswerAsync(
        Guid clinicId,
        bool included,
        IReadOnlyList<MessagingAllowanceLedgerEntry> ledger,
        string currentMonth,
        CancellationToken cancellationToken,
        Guid? announcementId = null)
    {
        var month = await _allowances.GetMonthAsync(clinicId, currentMonth, cancellationToken);
        return Result<PlatformRemindersSwitchedDto>.Success(new PlatformRemindersSwitchedDto(
            ClinicId: clinicId,
            RemindersIncluded: included,
            StandingAllowance: MessagingAllowanceLedger.StandingInForce(ledger, currentMonth),
            Allowance: month?.AvailableMessages,
            AnnouncementId: announcementId));
    }
}
