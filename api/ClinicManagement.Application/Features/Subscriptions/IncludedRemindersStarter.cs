using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Subscriptions;

/// <summary>What one start did: how many periods it marked, and whether the option went from off to on.</summary>
public sealed record IncludedRemindersStart(int PeriodsStarted, bool SwitchedOn, Guid? AnnouncementId)
{
    public static IncludedRemindersStart None { get; } = new(0, false, null);
}

/// <summary>
/// Starts the SMS reminders a paid period was sold with, on the day its cover begins (owner, 2026-12-15: « by one
/// click I activate the abonnement when the trial ends and give them the forfait SMS then »).
/// </summary>
public interface IIncludedRemindersStarter
{
    /// <summary>
    /// For one cabinet: switches the reminders on (forfait + announcement, exactly what the console's « Activer les
    /// rappels » does) when a period sold with them covers today, and marks those periods started. Saves. Throws on a
    /// failed save, so a job retries it.
    /// </summary>
    Task<IncludedRemindersStart> StartDueAsync(Guid clinicId, CancellationToken cancellationToken = default);
}

/// <summary>
/// ⚠️ <b>Signed by the console account that sold the period</b> (<c>RecordedBy</c>): the announcement and the
/// option's « changed by » name the vendor's decision, while the audit rows name this job — both are true.
///
/// <para>⚠️ <b>Already switched on → the periods are marked and nothing else moves</b>: no second forfait, no second
/// announcement, no resync. That is <see cref="RemindersOptionSwitch"/>'s « a repeated switch is not a decision ».</para>
/// </summary>
public class IncludedRemindersStarter : IIncludedRemindersStarter
{
    private readonly IClinicSubscriptionRepository _subscriptions;
    private readonly IMessagingAllowanceRepository _allowances;
    private readonly IMessagingAllowancePolicy _policy;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly IRemindersAnnouncer _announcer;
    private readonly IReminderScheduler _reminderScheduler;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<IncludedRemindersStarter> _logger;

    public IncludedRemindersStarter(
        IClinicSubscriptionRepository subscriptions,
        IMessagingAllowanceRepository allowances,
        IMessagingAllowancePolicy policy,
        IVendorMessagingAvailability vendorMessaging,
        IRemindersAnnouncer announcer,
        IReminderScheduler reminderScheduler,
        IUnitOfWork unitOfWork,
        ILogger<IncludedRemindersStarter> logger)
    {
        _subscriptions = subscriptions;
        _allowances = allowances;
        _policy = policy;
        _vendorMessaging = vendorMessaging;
        _announcer = announcer;
        _reminderScheduler = reminderScheduler;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<IncludedRemindersStart> StartDueAsync(
        Guid clinicId, CancellationToken cancellationToken = default)
    {
        if (!_vendorMessaging.SellsVendorMessaging)
        {
            return IncludedRemindersStart.None;
        }

        var subscription = await _subscriptions.GetByClinicAsync(clinicId, cancellationToken);
        if (subscription is null)
        {
            return IncludedRemindersStart.None;
        }

        var entries = await _subscriptions.GetEntriesAsync(clinicId, cancellationToken);
        var due = IncludedReminders.DueOn(entries, ClinicClock.ClinicToday());
        if (due.Count == 0)
        {
            return IncludedRemindersStart.None;
        }

        var now = DateTime.UtcNow;
        var soldBy = due[^1].RecordedBy ?? AuditActor.Process(nameof(IncludedRemindersStarter)).UserId;

        var staged = await RemindersOptionSwitch.StageAsync(
            subscription,
            included: true,
            soldBy,
            now,
            _policy.DefaultMessagesPerMonth,
            _subscriptions,
            _allowances,
            cancellationToken);

        foreach (var period in due)
        {
            period.MarkRemindersStarted(now);
        }

        var announcement = staged.Changed && AuditActor.ConsoleAccountIdOf(soldBy) is { } accountId
            ? await _announcer.StageForAccountAsync(
                clinicId,
                RemindersOptionSwitch.MonthlyMessages(staged, _policy.DefaultMessagesPerMonth),
                Guid.NewGuid(),
                accountId,
                now,
                cancellationToken)
            : null;

        var saved = await RemindersOptionSwitch.SaveAsync(
            clinicId, staged, _allowances, _unitOfWork, _logger, cancellationToken);
        if (saved.IsFailure)
        {
            throw new InvalidOperationException(
                $"Les rappels SMS du cabinet {clinicId} n'ont pas pu être activés : {saved.Error}");
        }

        _logger.LogInformation(
            "Started the SMS reminders included in {Count} period(s) of clinic {ClinicId} (switched on: {SwitchedOn})",
            due.Count, clinicId, staged.Changed);

        if (staged.Changed)
        {
            // The console switch's own step: reminders are enqueued when a visit is booked or edited, so the agenda
            // already in place needs them now. Best-effort — the switch has committed.
            try
            {
                await _reminderScheduler.ResyncUpcomingForClinicAsync(clinicId, cancellationToken);
            }
            catch (Exception ex)
            {
                // Log-only and post-commit, so it swallows everything — a conflict included.
                _logger.LogError(ex, "Could not enqueue the upcoming reminders of clinic {ClinicId}", clinicId);
            }
        }

        return new IncludedRemindersStart(due.Count, staged.Changed, announcement?.Id);
    }
}
