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

            var accountId = PlatformAccessLedger.RequireAccountId(_session);
            var actor = AuditActor.Console(accountId).UserId;
            var now = DateTime.UtcNow;

            var staged = await RemindersOptionSwitch.StageAsync(
                subscription,
                request.Included,
                actor,
                now,
                _policy.DefaultMessagesPerMonth,
                _subscriptions,
                _allowances,
                cancellationToken);

            if (!staged.Changed)
            {
                return await AnswerAsync(
                    clinic.Id, subscription.RemindersIncluded, staged.LedgerAfter, staged.CurrentMonth, cancellationToken);
            }

            await PlatformAccessLedger.RecordAsync(
                _accessEntries,
                _session,
                clinic.Id,
                clinic.Name,
                request.Included ? PlatformAccessAction.RemindersIncluded : PlatformAccessAction.RemindersExcluded,
                now,
                cancellationToken,
                messagingAllowanceEntryId: staged.Entry?.Id);

            var announcement = request.Included
                ? await _announcer.StageAsync(
                    clinic.Id,
                    RemindersOptionSwitch.MonthlyMessages(staged, _policy.DefaultMessagesPerMonth),
                    Guid.NewGuid(),
                    now,
                    cancellationToken)
                : null;

            // One save for the switch, the forfait and the journal row.
            var saved = await RemindersOptionSwitch.SaveAsync(
                clinic.Id, staged, _allowances, _unitOfWork, _logger, cancellationToken);
            if (saved.IsFailure)
            {
                return Result<PlatformRemindersSwitchedDto>.FailureFrom(saved);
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
                clinic.Id, request.Included, staged.LedgerAfter, staged.CurrentMonth, cancellationToken,
                announcement?.Id);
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
