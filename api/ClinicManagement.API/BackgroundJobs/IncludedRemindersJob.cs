using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Repositories;
using Hangfire;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.API.BackgroundJobs;

/// <summary>
/// Starts the SMS reminders a paid period was sold with, on the day its cover begins (owner, 2026-12-15): the vendor
/// records a year « avec rappels SMS » during a free trial, and on the day after the trial the cabinet's reminders
/// and its monthly forfait switch on, with the « rappels activés » announcement — what « Activer les rappels » does.
///
/// <para><b>A job, not a write hook</b> — <see cref="SubscriptionWarningJob"/>'s argument: the day arrives by itself,
/// with no write on it. Every 15 minutes rather than daily, so a cabinet whose cover starts at Tunisian midnight is
/// not left until the morning, and a pass that fails is retried within the quarter hour.</para>
///
/// <para>⚠️ <b>Registered only where the vendor sells reminders AND subscriptions are enforced</b>, and asked again
/// here — a reprofiled install can still hold the recurring registration in Hangfire storage.</para>
/// </summary>
public class IncludedRemindersJob
{
    private readonly IClinicSubscriptionRepository _subscriptions;
    private readonly IIncludedRemindersStarter _starter;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly ISubscriptionPolicy _policy;
    private readonly IAuditActorProvider _auditActor;
    private readonly ITenantScope _tenantScope;
    private readonly IClinicWriteFence _fence;
    private readonly ILogger<IncludedRemindersJob> _logger;

    public IncludedRemindersJob(
        IClinicSubscriptionRepository subscriptions,
        IIncludedRemindersStarter starter,
        IVendorMessagingAvailability vendorMessaging,
        ISubscriptionPolicy policy,
        IAuditActorProvider auditActor,
        ITenantScope tenantScope,
        IClinicWriteFence fence,
        ILogger<IncludedRemindersJob> logger)
    {
        _subscriptions = subscriptions;
        _starter = starter;
        _vendorMessaging = vendorMessaging;
        _policy = policy;
        _auditActor = auditActor;
        _tenantScope = tenantScope;
        _fence = fence;
        _logger = logger;
    }

    [DisableConcurrentExecution(timeoutInSeconds: 600)]
    [AutomaticRetry(Attempts = 0)]
    public async Task StartDueReminders()
    {
        if (!_vendorMessaging.SellsVendorMessaging || !_policy.RequiresSubscription)
        {
            return;
        }

        // I6: the audit rows name this job; the option's « changed by » names the vendor who sold the period.
        _auditActor.RunAs(nameof(IncludedRemindersJob));

        // US-2: the entitlement and forfait tables are clinic-filtered, so the pass needs every cabinet. Unscoped it
        // would find no pending period anywhere and log a clean run.
        _tenantScope.UseSystemWide("IncludedRemindersJob starts the reminders included in paid periods");

        var clinicIds = await _subscriptions.GetClinicIdsWithPendingRemindersAsync();

        foreach (var clinicId in clinicIds)
        {
            try
            {
                // A cabinet whose saves are on its PC de secours is left for a later pass (clinic-pc-copy D15).
                if (await _fence.RefusesAsync(clinicId))
                {
                    continue;
                }

                var start = await _starter.StartDueAsync(clinicId);

                if (start.AnnouncementId is { } announcementId)
                {
                    BackgroundJob.Enqueue<PlatformNewsDispatchJob>(
                        job => job.Dispatch(announcementId, CancellationToken.None));
                }
            }
            catch (Exception ex)
            {
                // One cabinet's failure must not stop the others; the next pass (15 min) tries it again.
                _logger.LogError(ex, "Could not start the included reminders of clinic {ClinicId}", clinicId);
            }
        }
    }
}
