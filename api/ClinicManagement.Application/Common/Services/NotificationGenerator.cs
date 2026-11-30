using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Files;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Files;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Common.Services;

/// <summary>
/// Writes in-app staff notifications (see <see cref="INotificationGenerator"/>). Persists on the caller's
/// scoped DbContext <b>after</b> the caller has already committed the core change, then broadcasts the
/// <c>"notifications"</c> realtime key. Best-effort: each public method wraps its work in try/catch and
/// swallows so a notification failure can never fail/roll back the core operation — but logs at Error with
/// the exception so a genuine bug stays visible (per the InternetProbe learning).
/// </summary>
public class NotificationGenerator : INotificationGenerator
{
    private const string RealtimeResourceKey = "notifications";

    // The lead time and the doctor→user resolution moved to StaffNotificationRules when the OS-push fan-out
    // (Part 6) became a second writer needing the same answers. A private copy here would mean a banner arriving
    // at a different hour from the feed row it announces.
    private static readonly TimeSpan ReminderLeadTime = StaffNotificationRules.ReminderLeadTime;

    // The app is Tunisia-targeted; appointment date/times are stored UTC but read best in local time.
    // The conversion itself lives in ClinicClock (AC-P6.1) — this class used to carry its own private copy.
    private static readonly CultureInfo FrCulture = CultureInfo.GetCultureInfo("fr-FR");

    private readonly IStaffNotificationRepository _notifications;
    private readonly IDoctorRepository _doctors;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRealtimeNotifier _realtimeNotifier;
    private readonly ILogger<NotificationGenerator> _logger;

    public NotificationGenerator(
        IStaffNotificationRepository notifications,
        IDoctorRepository doctors,
        IUnitOfWork unitOfWork,
        IRealtimeNotifier realtimeNotifier,
        ILogger<NotificationGenerator> logger)
    {
        _notifications = notifications;
        _doctors = doctors;
        _unitOfWork = unitOfWork;
        _realtimeNotifier = realtimeNotifier;
        _logger = logger;
    }

    public async Task AppointmentCreatedAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var with = await WithDentistAsync(clinicId, doctorId, cancellationToken);
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.AppointmentCreated,
                "Nouveau rendez-vous",
                $"Nouveau rendez-vous pour {patientName}{with} le {FormatFr(appointmentDateTimeUtc)}.",
                DateTime.UtcNow,
                NotificationTargetKind.Appointment,
                actorUserId: actorUserId,
                appointmentId: appointmentId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // immediately visible → refetch is worthwhile
        }, cancellationToken);
    }

    public async Task ScheduleAppointmentReminderAsync(
        Guid clinicId, Guid appointmentId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var dueTime = appointmentDateTimeUtc - ReminderLeadTime;
            // <24h out → the "appointment created" notification suffices; schedule nothing.
            if (dueTime <= DateTime.UtcNow)
            {
                return false;
            }

            var with = await WithDentistAsync(clinicId, doctorId, cancellationToken);
            var reminder = BuildReminder(clinicId, appointmentId, patientName, appointmentDateTimeUtc, dueTime, with);
            await _notifications.AddAsync(reminder, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            // The reminder is future-dated (surfaces only once due), so nothing is visible in any feed
            // yet — no client refetch needed now.
            return false;
        }, cancellationToken);
    }

    public async Task AppointmentCancelledAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var with = await WithDentistAsync(clinicId, doctorId, cancellationToken);
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.AppointmentCancelled,
                "Rendez-vous annulé",
                $"Le rendez-vous de {patientName}{with} du {FormatFr(appointmentDateTimeUtc)} a été annulé.",
                DateTime.UtcNow,
                NotificationTargetKind.Appointment,
                actorUserId: actorUserId,
                appointmentId: appointmentId);
            await _notifications.AddAsync(notification, cancellationToken);

            // Suppress any pending reminder — a cancelled appointment must never remind.
            var reminder = await _notifications.GetReminderByAppointmentAsync(appointmentId, cancellationToken);
            if (reminder != null)
            {
                await _notifications.RemoveAsync(reminder, cancellationToken);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the cancellation notice is immediately visible
        }, cancellationToken);
    }

    public async Task AppointmentRescheduledAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName,
        DateTime oldDateTimeUtc, DateTime newDateTimeUtc, Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var with = await WithDentistAsync(clinicId, doctorId, cancellationToken);
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.AppointmentRescheduled,
                "Rendez-vous reporté",
                $"Le rendez-vous de {patientName}{with} a été reporté du {FormatFr(oldDateTimeUtc)} au {FormatFr(newDateTimeUtc)}.",
                DateTime.UtcNow,
                NotificationTargetKind.Appointment,
                actorUserId: actorUserId,
                appointmentId: appointmentId);
            await _notifications.AddAsync(notification, cancellationToken);

            // Move the reminder to reflect the new time so no stale old-time reminder appears.
            var newDueTime = newDateTimeUtc - ReminderLeadTime;
            var reminder = await _notifications.GetReminderByAppointmentAsync(appointmentId, cancellationToken);
            if (reminder != null)
            {
                if (newDueTime > DateTime.UtcNow)
                {
                    reminder.MoveReminder(newDueTime, ReminderTitle, ReminderMessage(patientName, newDateTimeUtc, with));
                }
                else
                {
                    // New time is within the lead window → no reminder should exist anymore.
                    await _notifications.RemoveAsync(reminder, cancellationToken);
                }
            }
            else if (newDueTime > DateTime.UtcNow)
            {
                await _notifications.AddAsync(
                    BuildReminder(clinicId, appointmentId, patientName, newDateTimeUtc, newDueTime, with), cancellationToken);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the reschedule notice is immediately visible
        }, cancellationToken);
    }

    public async Task AppointmentDentistChangedAsync(
        Guid clinicId, Guid appointmentId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var reminder = await _notifications.GetReminderByAppointmentAsync(appointmentId, cancellationToken);
            if (reminder == null)
            {
                return false;
            }

            var with = await WithDentistAsync(clinicId, doctorId, cancellationToken);
            reminder.Restate(ReminderTitle, ReminderMessage(patientName, appointmentDateTimeUtc, with));
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return reminder.EffectiveFeedTime <= DateTime.UtcNow; // refetch only if it is already showing
        }, cancellationToken);
    }

    // « avec Dr X » in a cabinet de groupe, else nothing — a one-dentist cabinet reads what it always read.
    private async Task<string> WithDentistAsync(Guid clinicId, Guid? doctorId, CancellationToken cancellationToken) =>
        await StaffNotificationRules.VisitDentistNameAsync(_doctors, clinicId, doctorId, cancellationToken) is { } name
            ? $" avec {name}"
            : string.Empty;

    public async Task LowStockAsync(
        Guid clinicId, Guid stockItemId, string itemName, int currentStock, int minimumStockLevel,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.LowStock,
                "Stock faible",
                $"Stock faible : {itemName} ({currentStock}/{minimumStockLevel}).",
                DateTime.UtcNow,
                NotificationTargetKind.StockItem,
                actorUserId: null, // no single actor → visible to all staff
                stockItemId: stockItemId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // immediately visible to all staff
        }, cancellationToken);
    }

    public async Task EnsureStockExpiringSoonAsync(
        Guid clinicId, Guid stockItemId, string itemName, DateTime earliestExpiryUtc,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var title = StockExpiringSoonTitle;
            var message = StockExpiringSoonMessage(itemName, earliestExpiryUtc, DateTime.UtcNow);

            var existing = await _notifications.GetStockExpiringSoonByItemAsync(stockItemId, cancellationToken);
            if (existing != null)
            {
                // Already flagged. Restate only when the batch it is about actually changed — matched on the
                // item+date prefix, not the whole message, so the daily countdown alone is not a change.
                if (existing.Message.StartsWith(StockExpiringSoonKey(itemName, earliestExpiryUtc), StringComparison.Ordinal))
                {
                    return false;
                }

                existing.Restate(title, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.StockExpiringSoon,
                title, message,
                DateTime.UtcNow,
                NotificationTargetKind.StockItem,
                actorUserId: null, // nobody "did" an expiry → visible to all staff, like low stock
                stockItemId: stockItemId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // immediately visible to all staff
        }, cancellationToken);
    }

    public async Task ClearStockExpiringSoonAsync(
        Guid clinicId, Guid stockItemId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetStockExpiringSoonByItemAsync(stockItemId, cancellationToken);
            if (existing == null)
            {
                return false; // nothing flagged — the overwhelmingly common case on a daily scan
            }

            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the row left the feed → clients refetch
        }, cancellationToken);
    }

    public async Task EnsureBackupStaleAsync(
        Guid clinicId, DateTime? lastSuccessUtc, int staleAfterHours,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var title = BackupStaleTitle;
            var message = BackupStaleMessage(lastSuccessUtc, staleAfterHours);

            var existing = await _notifications.GetBackupStaleAsync(clinicId, cancellationToken);
            if (existing != null)
            {
                // Already flagged. Restate only when the *fact* changed — matched on the stable prefix, not the
                // whole message, exactly as the expiry alert does: the message carries an elapsed count that
                // ticks up every day, and comparing the whole thing would turn this ensure into a daily
                // broadcast (the churn the pair exists to avoid).
                if (existing.Message.StartsWith(BackupStaleKey(lastSuccessUtc), StringComparison.Ordinal))
                {
                    return false;
                }

                existing.Restate(title, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.BackupStale,
                title, message,
                DateTime.UtcNow,
                NotificationTargetKind.BackupSettings,
                actorUserId: null, // nobody "did" a staleness → visible to all staff, like low stock and expiry
                stockItemId: null);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task ClearBackupStaleAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetBackupStaleAsync(clinicId, cancellationToken);
            if (existing == null)
            {
                return false; // nothing flagged — the common case on a clinic that backs up every night
            }

            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the row left the feed → clients refetch
        }, cancellationToken);
    }

    public async Task EnsureArchiveStaleAsync(
        Guid clinicId, DateTime? lastDownloadedUtc, int staleAfterDays,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var title = ArchiveStaleTitle;
            var message = ArchiveStaleMessage(lastDownloadedUtc, staleAfterDays);

            var existing = await _notifications.GetArchiveStaleAsync(clinicId, cancellationToken);
            if (existing != null)
            {
                // Matched on the stable prefix and not the whole message, exactly as the backup and expiry alerts
                // are: the message carries an elapsed day count that ticks up every night, so comparing the whole
                // thing would restate daily and make every open browser refetch on every pass.
                if (existing.Message.StartsWith(ArchiveStaleKey(lastDownloadedUtc), StringComparison.Ordinal))
                {
                    return false;
                }

                existing.Restate(title, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.ArchiveStale,
                title, message,
                DateTime.UtcNow,
                NotificationTargetKind.BackupSettings,
                actorUserId: null, // nobody "did" a staleness → visible to all staff, like its two siblings
                stockItemId: null);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task EnsureVaultCopyStaleAsync(
        Guid clinicId, DateTime? lastCopiedUtc, int staleAfterDays,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var title = VaultCopyStaleTitle;
            var message = VaultCopyStaleMessage(lastCopiedUtc, staleAfterDays);

            var existing = await _notifications.GetVaultCopyStaleAsync(clinicId, cancellationToken);
            if (existing != null)
            {
                // The stable prefix, for EnsureArchiveStaleAsync's reason: the message carries a day count that
                // ticks up nightly, so a whole-message comparison would restate daily and refetch every browser.
                if (existing.Message.StartsWith(VaultCopyStaleKey(lastCopiedUtc), StringComparison.Ordinal))
                {
                    return false;
                }

                existing.Restate(title, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.VaultCopyStale,
                title, message,
                DateTime.UtcNow,
                NotificationTargetKind.BackupSettings,
                actorUserId: null, // nobody "did" a staleness → visible to all staff, like its siblings
                stockItemId: null);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task EnsurePhotoOriginalsCopyStaleAsync(
        Guid clinicId, IReadOnlyList<StalePhotoOriginals> stale, CancellationToken cancellationToken = default)
    {
        if (stale.Count == 0)
        {
            await ClearPhotoOriginalsCopyStaleAsync(clinicId, cancellationToken);
            return;
        }

        await SafelyAsync(clinicId, async () =>
        {
            var message = PhotoOriginalsCopyStaleMessage(stale);
            var existing = await _notifications.GetPhotoOriginalsCopyStaleAsync(clinicId, cancellationToken);
            if (existing != null)
            {
                // The message names PCs, counts and dates — nothing that ticks daily — so an unchanged one is no news.
                if (string.Equals(existing.Message, message, StringComparison.Ordinal))
                {
                    return false;
                }

                existing.Restate(PhotoOriginalsCopyStaleTitle, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.PhotoOriginalsCopyStale,
                PhotoOriginalsCopyStaleTitle, message,
                DateTime.UtcNow,
                NotificationTargetKind.BackupSettings,
                actorUserId: null, // nobody "did" a staleness → visible to all staff, like its siblings
                stockItemId: null);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task ClearPhotoOriginalsCopyStaleAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetPhotoOriginalsCopyStaleAsync(clinicId, cancellationToken);
            if (existing == null)
            {
                return false;
            }

            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task EnsureStorageNearlyFullAsync(
        Guid clinicId, int percent, long usedBytes, long quotaBytes, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(
            clinicId,
            () => SyncStorageNearlyFullAsync(clinicId, percent, usedBytes, quotaBytes, mayRaise: true, cancellationToken),
            cancellationToken);
    }

    public async Task LowerStorageNearlyFullAsync(
        Guid clinicId, int percent, long usedBytes, long quotaBytes, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(
            clinicId,
            () => SyncStorageNearlyFullAsync(clinicId, percent, usedBytes, quotaBytes, mayRaise: false, cancellationToken),
            cancellationToken);
    }

    public async Task ClearStorageNearlyFullAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            // Every row, not the first: a race lost before the ids were deterministic could have left two.
            var rows = await _notifications.GetStorageNearlyFullAlertsAsync(clinicId, cancellationToken);
            if (rows.Count == 0)
            {
                return false;
            }

            try
            {
                foreach (var row in rows)
                {
                    await _notifications.RemoveAsync(row, cancellationToken);
                }

                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }
            catch (Exception ex) when (IsLostStorageAlertRace(ex))
            {
                // Another request withdrew them first: the outcome is the one asked for.
                Discard(rows);
                return false;
            }
        }, cancellationToken);
    }

    /// <summary>
    /// The storage alert's one write path. ⚠️ <b>Only a level not yet announced in this episode is a NEW row</b> — a new
    /// row is what badges the bell again, since restating keeps who already read it, and the 95 % warning must reach
    /// somebody who dismissed the 80 % one. Every other move is silent: the same level is no news however the figures
    /// moved, and a lower one (files deleted, 95 → 85 %) restates the row in place rather than announcing « 80 % » as
    /// news. A row's announced level is read from its id (<see cref="ClinicStorageAlerts.AnnouncedLevelOf"/>), which a
    /// lowering keeps — so 96 → 85 → 96 % tells nobody 95 % twice; only a withdrawal under 75 % re-arms.
    /// </summary>
    private async Task<bool> SyncStorageNearlyFullAsync(
        Guid clinicId, int percent, long usedBytes, long quotaBytes, bool mayRaise, CancellationToken cancellationToken)
    {
        var rows = await _notifications.GetStorageNearlyFullAlertsAsync(clinicId, cancellationToken);
        var announced = rows.Count == 0 ? 0 : rows.Max(row => ClinicStorageAlerts.AnnouncedLevelOf(clinicId, row.Id));
        var title = StorageNearlyFullTitle(percent);
        var touched = new List<StaffNotification>();

        try
        {
            if (percent > announced)
            {
                if (!mayRaise)
                {
                    return false;
                }

                foreach (var row in rows)
                {
                    await _notifications.RemoveAsync(row, cancellationToken);
                    touched.Add(row);
                }

                var raised = StaffNotification.ForStorageNearlyFull(
                    ClinicStorageAlerts.AlertIdFor(clinicId, percent), clinicId, title,
                    StorageNearlyFullMessage(usedBytes, quotaBytes), DateTime.UtcNow);
                touched.Add(raised);
                await _notifications.AddAsync(raised, cancellationToken);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var kept = rows
                .OrderByDescending(row => ClinicStorageAlerts.AnnouncedLevelOf(clinicId, row.Id))
                .ThenBy(row => row.CreatedAt)
                .First();
            foreach (var extra in rows.Where(row => !ReferenceEquals(row, kept)))
            {
                await _notifications.RemoveAsync(extra, cancellationToken);
                touched.Add(extra);
            }

            if (!string.Equals(kept.Title, title, StringComparison.Ordinal))
            {
                kept.Restate(title, StorageNearlyFullMessage(usedBytes, quotaBytes));
                touched.Add(kept);
            }

            if (touched.Count == 0)
            {
                return false;
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (Exception ex) when (IsLostStorageAlertRace(ex))
        {
            // Two uploads crossed the same level at once: the other one's row stands, under the same id.
            Discard(touched);
            return false;
        }
    }

    /// <summary>
    /// A concurrent writer of the same alert got there first: the insert hit the deterministic id (23505), or the row
    /// being withdrawn or restated had already moved (the unit of work's 409). Either way the bell is already right.
    /// </summary>
    private static bool IsLostStorageAlertRace(Exception ex) =>
        ex is ConflictException || (ex is DbUpdateException update && UniqueViolation.Is(update));

    /// <summary>Drops this attempt's tracked changes, so a later save in the same request cannot replay them.</summary>
    private void Discard(IEnumerable<StaffNotification> rows)
    {
        foreach (var row in rows)
        {
            _unitOfWork.StopTracking(row);
        }
    }

    private static string StorageNearlyFullTitle(int percent) => $"Stockage du cabinet rempli à {percent} %";

    /// <summary>
    /// « 8,1 Go sur 10,0 Go utilisés. … » — what is used, what happens at the ceiling, and the two ways out. The size
    /// and the remedy are the refusal's own (<see cref="ClinicStorageRefusals"/>), so a cabinet under 1 Go reads
    /// « 46,0 Mo sur 60,0 Mo » rather than « 0,0 Go sur 0,1 Go ».
    /// </summary>
    private static string StorageNearlyFullMessage(long usedBytes, long quotaBytes) =>
        $"{ClinicStorageRefusals.Size(usedBytes)} sur {ClinicStorageRefusals.Size(quotaBytes)} utilisés. "
        + "Une fois l'espace plein, les nouveaux fichiers sont refusés ; ceux déjà enregistrés restent accessibles. "
        + ClinicStorageRefusals.Remedy;

    public async Task ClearVaultCopyStaleAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetVaultCopyStaleAsync(clinicId, cancellationToken);
            if (existing == null)
            {
                return false; // nothing flagged — the common case on a cabinet whose shell copies regularly
            }

            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the row left the feed → clients refetch
        }, cancellationToken);
    }

    public async Task ClearArchiveStaleAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetArchiveStaleAsync(clinicId, cancellationToken);
            if (existing == null)
            {
                return false; // nothing flagged — the common case on a cabinet that exports regularly
            }

            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the row left the feed → clients refetch
        }, cancellationToken);
    }

    public async Task EnsureSubscriptionWarningAsync(
        Guid clinicId, int thresholdDays, DateTime endsOn, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var title = SubscriptionWarningTitle(thresholdDays);
            var message = SubscriptionWarningMessage(endsOn);

            // ⚠️ Rows for the OTHER thresholds are withdrawn whenever they name a superseded date, and that is what
            // keeps the bell coherent when EndsOn moves *within* the warning window rather than out of it: a grant
            // of five days on a « 1 jour restant » cabinet writes a « 7 jours » row and used to leave the old one in
            // place, so the feed asserted two different end dates at once. The mirror case is a cancellation moving
            // the date closer. Message equality is date equality here — it carries the end date and nothing else.
            var withdrawn = await WithdrawStaleSubscriptionWarningsAsync(
                clinicId, thresholdDays, message, cancellationToken);

            var existing = await _notifications.GetSubscriptionWarningAsync(
                clinicId, thresholdDays, cancellationToken);
            if (existing != null)
            {
                // This threshold has already been announced, so no second row (AC-3.5). Unlike the two ensure
                // pairs above, the whole message is compared rather than a prefix: it carries no countdown, only
                // the end date, so it is stable day to day and differs exactly when a grant has moved the date.
                if (string.Equals(existing.Message, message, StringComparison.Ordinal))
                {
                    return withdrawn;
                }

                existing.Restate(title, message);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return true;
            }

            var notification = StaffNotification.ForSubscription(
                Guid.NewGuid(), clinicId, title, message, DateTime.UtcNow, thresholdDays);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // a genuinely new unread row → it badges the bell, which is the point (AC-3.4)
        }, cancellationToken);
    }

    /// <summary>
    /// Removes this cabinet's outstanding warnings for <i>other</i> thresholds that name a different end date.
    /// Returns whether anything left the feed, so the caller can broadcast even when its own row is unchanged.
    /// </summary>
    private async Task<bool> WithdrawStaleSubscriptionWarningsAsync(
        Guid clinicId, int thresholdDays, string currentMessage, CancellationToken cancellationToken)
    {
        var outstanding = await _notifications.GetSubscriptionWarningsAsync(clinicId, cancellationToken);
        var stale = outstanding
            .Where(n => n.SubscriptionThresholdDays != thresholdDays
                        && !string.Equals(n.Message, currentMessage, StringComparison.Ordinal))
            .ToList();

        if (stale.Count == 0)
        {
            return false;
        }

        foreach (var notification in stale)
        {
            await _notifications.RemoveAsync(notification, cancellationToken);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);
        return true;
    }

    public async Task ClearSubscriptionWarningsAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetSubscriptionWarningsAsync(clinicId, cancellationToken);
            if (existing.Count == 0)
            {
                return false; // nothing outstanding — the common case for a cabinet nowhere near its date
            }

            foreach (var notification in existing)
            {
                await _notifications.RemoveAsync(notification, cancellationToken);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // the rows left the feed → clients refetch
        }, cancellationToken);
    }

    public async Task EnsureMessagingAllowanceWarningAsync(
        Guid clinicId, string monthKey, int thresholdPercent, int allowance, DateTime resetsOn,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetMessagingWarningAsync(
                clinicId, monthKey, thresholdPercent, cancellationToken);
            if (existing != null)
            {
                // This threshold has already been announced for this month, so no second row (AC-3.2) and — unlike
                // the two ensure pairs above — no restatement either. The message names the threshold, the allowance
                // and the month, none of which can change for a row that already exists: a *changed* allowance means
                // the crossed set itself changed, which is the caller's business (AC-3.6), not a reword here.
                return false;
            }

            var notification = StaffNotification.ForMessagingAllowance(
                Guid.NewGuid(),
                clinicId,
                MessagingWarningTitle(thresholdPercent),
                MessagingWarningMessage(thresholdPercent, allowance, monthKey, resetsOn),
                DateTime.UtcNow,
                thresholdPercent,
                monthKey);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // a genuinely new unread row → it badges the bell, which is the point (AC-3.2)
        }, cancellationToken);
    }

    public async Task ClearMessagingAllowanceWarningsAsync(
        Guid clinicId, string? keepMonthKey, IReadOnlyCollection<int> keepThresholds,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            // Every month, not just the one being kept: a row from a *past* month is precisely what has to go, and
            // that withdrawal is what re-arms the thresholds (AC-3.7).
            var outstanding = await _notifications.GetMessagingWarningsAsync(
                clinicId, monthKey: null, cancellationToken);

            var stale = outstanding
                .Where(n => !IsStillMet(n, keepMonthKey, keepThresholds))
                .ToList();

            if (stale.Count == 0)
            {
                return false; // nothing outstanding — the common case for a cabinet well inside its forfait
            }

            foreach (var notification in stale)
            {
                await _notifications.RemoveAsync(notification, cancellationToken);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // rows left the feed → clients refetch
        }, cancellationToken);
    }

    /// <summary>
    /// Is this warning still a true statement? Only for the month being kept, and only for a threshold the cabinet
    /// still meets. A row with no threshold recorded is not kept — it cannot be matched, and leaving it would make it
    /// permanently unwithdrawable.
    /// </summary>
    private static bool IsStillMet(
        StaffNotification notification, string? keepMonthKey, IReadOnlyCollection<int> keepThresholds) =>
        keepMonthKey != null
        && string.Equals(notification.MessagingAllowanceMonth, keepMonthKey, StringComparison.Ordinal)
        && notification.MessagingThresholdPercent is { } threshold
        && keepThresholds.Contains(threshold);

    public async Task EnsurePostVisitReviewAsync(
        Guid clinicId, Guid appointmentId, Guid? doctorId, string patientName, DateTime appointmentEndUtc,
        CancellationToken cancellationToken = default, string? bookedByUserId = null)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var targetUserId = await ResolveTargetUserIdAsync(clinicId, doctorId, cancellationToken);
            var title = PostVisitReviewTitle;
            var message = PostVisitReviewMessage(patientName);

            var existing = await _notifications.GetPostVisitReviewByAppointmentAsync(appointmentId, cancellationToken);
            if (existing != null)
            {
                existing.MovePostVisitReview(appointmentEndUtc, targetUserId, title, message);
                // The booker is known on create only; an update keeps the one already recorded (D6).
                existing.SetAlsoTarget(targetUserId is null ? null : bookedByUserId ?? existing.AlsoTargetUserId);
            }
            else
            {
                var notification = new StaffNotification(
                    Guid.NewGuid(), clinicId, NotificationCategory.PostVisitReview,
                    title, message,
                    appointmentEndUtc, // effective feed time = appointment end; surfaces only once it passes
                    NotificationTargetKind.Appointment,
                    actorUserId: null, // it is a prompt TO the doctor, so no actor is excluded
                    appointmentId: appointmentId,
                    stockItemId: null,
                    targetUserId: targetUserId);
                notification.SetAlsoTarget(targetUserId is null ? null : bookedByUserId);
                await _notifications.AddAsync(notification, cancellationToken);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            // Future-dated (visible only once the end time passes) → no client refetch needed unless the
            // end is already in the past (appointment created/updated with an end already behind us).
            return appointmentEndUtc <= DateTime.UtcNow;
        }, cancellationToken);
    }

    public async Task CancelPostVisitReviewAsync(
        Guid clinicId, Guid appointmentId, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetPostVisitReviewByAppointmentAsync(appointmentId, cancellationToken);
            if (existing == null)
            {
                return false;
            }

            var wasVisible = existing.EffectiveFeedTime <= DateTime.UtcNow;
            await _notifications.RemoveAsync(existing, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return wasVisible; // only make clients refetch if it was actually showing
        }, cancellationToken);
    }

    public async Task ReminderDeliveryFailedAsync(
        Guid clinicId, Guid? appointmentId, string patientName, string channel, string? reason,
        bool patientRequiresRecontact, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var isRecall = appointmentId is null;
            var what = isRecall ? "La relance" : "Le rappel de rendez-vous";
            var why = string.IsNullOrWhiteSpace(reason) ? null : $" ({reason.Trim()})";
            var recontact = patientRequiresRecontact
                ? " Ce patient doit être recontacté."
                : string.Empty;

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.ReminderFailed,
                isRecall ? "Relance non envoyée" : "Rappel non envoyé",
                $"{what} de {patientName} par {channel} n'a pas pu être envoyé{why}.{recontact}",
                DateTime.UtcNow,
                isRecall ? NotificationTargetKind.Recall : NotificationTargetKind.Appointment,
                actorUserId: null, // no actor to exclude — whoever is at the desk must see it (AC-P3.8)
                appointmentId: appointmentId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true; // immediately visible → refetch is worthwhile
        }, cancellationToken);
    }

    public async Task ClinicArchiveExportedAsync(
        Guid clinicId, string actorUserId, string actorName, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var who = string.IsNullOrWhiteSpace(actorName) ? "Un administrateur" : actorName.Trim();

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.ClinicArchiveExported,
                "Archive du cabinet exportée",
                $"{who} a téléchargé une archive complète du cabinet : l'ensemble des dossiers patients, des "
                + "documents et de la comptabilité, dans un seul fichier non chiffré. Si vous n'êtes pas au "
                + "courant de cette exportation, prévenez immédiatement votre administrateur.",
                DateTime.UtcNow,
                NotificationTargetKind.Security,
                // Clinic-wide (no target) with the actor excluded — see the interface on why this is the one
                // security notice that is not targeted.
                actorUserId: actorUserId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task PatientImportedFromCalendarAsync(
        Guid clinicId, Guid patientId, string patientName, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var who = string.IsNullOrWhiteSpace(patientName) ? "Un patient" : patientName.Trim();

            var notification = StaffNotification.ForPatientImportReview(
                Guid.NewGuid(), clinicId,
                "Patient à compléter",
                $"« {who} » a été créé depuis Google Agenda, à partir du seul titre d'un rendez-vous. Seul le nom est "
                + "renseigné : complétez les infos patient — date de naissance, sexe, téléphone.",
                DateTime.UtcNow,
                patientId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task SyncRelayAlertsAsync(
        Guid clinicId, IReadOnlyList<Features.Relay.RelayAlertRow> wanted, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var existing = await _notifications.GetRelayAlertsAsync(clinicId, cancellationToken);
            var changed = false;

            foreach (var row in existing)
            {
                var keep = wanted.FirstOrDefault(w => w.Alert == row.RelayAlert);
                if (keep is null || existing.First(e => e.RelayAlert == row.RelayAlert).Id != row.Id)
                {
                    // Ended, or a duplicate of one kept: off the bell.
                    await _notifications.RemoveAsync(row, cancellationToken);
                    changed = true;
                }
                else if (row.Title != keep.Title || row.Message != keep.Message)
                {
                    row.Restate(keep.Title, keep.Message);
                    changed = true;
                }
            }

            foreach (var row in wanted.Where(w => existing.All(e => e.RelayAlert != w.Alert)))
            {
                await _notifications.AddAsync(
                    StaffNotification.ForRelay(Guid.NewGuid(), clinicId, row.Alert, row.Title, row.Message, DateTime.UtcNow),
                    cancellationToken);
                changed = true;
            }

            if (changed)
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }

            return changed;
        }, cancellationToken);
    }

    public async Task StaffLeaveAsync(
        Guid clinicId,
        NotificationCategory category,
        string title,
        string message,
        string actorUserId,
        string? targetUserId,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            await _notifications.AddAsync(
                StaffNotification.ForStaffLeave(
                    Guid.NewGuid(), clinicId, category, title, message, actorUserId, targetUserId),
                cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task<bool> AttendanceDepartureMissingAsync(
        Guid clinicId, string targetUserId, string since, IReadOnlyList<string> bornes,
        CancellationToken cancellationToken = default)
    {
        var written = false;
        await SafelyAsync(clinicId, async () =>
        {
            await _notifications.AddAsync(
                StaffNotification.ForDepartureMissing(
                    Guid.NewGuid(), clinicId, Features.Team.AttendanceLockRules.ReminderTitle,
                    Features.Team.AttendanceLockRules.ReminderMessage(since, bornes), targetUserId, DateTime.UtcNow),
                cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            written = true;
            return true;
        }, cancellationToken);
        return written;
    }

    public async Task<bool> AttendanceNoticeAsync(
        Guid clinicId, NotificationCategory category, string title, string message, string? targetUserId,
        string? actorUserId, CancellationToken cancellationToken = default)
    {
        var written = false;
        await SafelyAsync(clinicId, async () =>
        {
            await _notifications.AddAsync(
                StaffNotification.ForAttendance(
                    Guid.NewGuid(), clinicId, category, title, message, targetUserId, actorUserId, DateTime.UtcNow),
                cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            written = true;
            return true;
        }, cancellationToken);
        return written;
    }

    public async Task SecondFactorResetAsync(
        Guid clinicId,
        string targetUserId,
        SecondFactorResetBy by,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.SecondFactorReset,
                SecondFactorResetNotice.Title,
                // ⚠️ From the shared notice, not written here: the e-mail the command sends says the same three
                // things, and a second copy of a security sentence is a copy that drifts on the one message whose
                // wording decides where the reader reports a break-in.
                SecondFactorResetNotice.InApp(by),
                DateTime.UtcNow,
                NotificationTargetKind.Security,
                // ⚠️ A TARGET and no actor exclusion. The one person who must see this is the affected user —
                // broadcasting « le second facteur de X a été réinitialisé » to the whole practice would
                // publish a security event about one colleague to everybody.
                actorUserId: null,
                targetUserId: targetUserId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task PasswordResetAsync(
        Guid clinicId,
        string targetUserId,
        PasswordResetBy by,
        CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.PasswordReset,
                PasswordResetNotice.Title,
                // ⚠️ From the shared notice, not written here — the e-mail the command sends says the same three
                // things, and a second copy of a security sentence is a copy that drifts on the one message whose
                // wording decides where the reader reports a break-in.
                PasswordResetNotice.InApp(by),
                DateTime.UtcNow,
                NotificationTargetKind.Security,
                // ⚠️ A TARGET and no actor exclusion, exactly as the second-factor row does it: the one person who
                // must see this is the affected user, and broadcasting « le mot de passe de X a été réinitialisé »
                // to the whole practice would publish a security event about one colleague to everybody.
                actorUserId: null,
                targetUserId: targetUserId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    public async Task SessionEndedForReplayAsync(
        Guid clinicId, string targetUserId, string? deviceLabel, CancellationToken cancellationToken = default)
    {
        await SafelyAsync(clinicId, async () =>
        {
            var where = string.IsNullOrWhiteSpace(deviceLabel) ? null : $" ({deviceLabel.Trim()})";

            var notification = new StaffNotification(
                Guid.NewGuid(), clinicId, NotificationCategory.SecondFactorReset,
                "Session interrompue",
                $"Une session{where} a été interrompue : un identifiant déjà remplacé a été présenté. "
                + "Vos autres appareils restent connectés. Si ce n'était pas vous, changez votre mot de passe.",
                DateTime.UtcNow,
                NotificationTargetKind.Security,
                actorUserId: null,
                targetUserId: targetUserId);

            await _notifications.AddAsync(notification, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
    }

    // Resolves the post-visit target: the appointment's DoctorId → its linked User; any miss → null = all staff.
    // The rule itself lives in StaffNotificationRules, because the push fan-out must target the same person.
    private Task<string?> ResolveTargetUserIdAsync(Guid clinicId, Guid? doctorId, CancellationToken cancellationToken) =>
        StaffNotificationRules.ResolveDoctorUserIdAsync(_doctors, clinicId, doctorId, cancellationToken);

    // Runs the write and broadcasts the realtime key only when the write reports that something became
    // visible in the feed (returns true) — a future-dated reminder or a no-op schedule returns false, so
    // clients aren't made to refetch for no visible change. Best-effort: never throws to the caller (the
    // core operation is already committed); logs at Error so a genuine fault stays visible.
    private async Task SafelyAsync(Guid clinicId, Func<Task<bool>> write, CancellationToken cancellationToken)
    {
        try
        {
            if (await write())
            {
                await _realtimeNotifier.NotifyEntityChangedAsync(clinicId, RealtimeResourceKey, cancellationToken);
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to generate staff notification(s) for clinic {ClinicId}", clinicId);
        }
    }

    private const string PostVisitReviewTitle = "Compte rendu de visite";

    private static string PostVisitReviewMessage(string patientName) =>
        $"La visite de {patientName} est terminée. Ajoutez son dossier médical.";

    private const string StockExpiringSoonTitle = "Péremption proche";

    // States the date AND the days remaining: the date is what the operator checks on the shelf, the count is
    // what tells them whether to act today. The count is derived here rather than passed in, so it can never
    // disagree with the date. Deliberately NOT part of the idempotency comparison — see below.
    private static string StockExpiringSoonMessage(string itemName, DateTime earliestExpiryUtc, DateTime nowUtc)
    {
        var days = (earliestExpiryUtc.Date - nowUtc.Date).Days;
        var remaining = days <= 0
            ? "aujourd'hui"
            : $"dans {days} jour{(days == 1 ? "" : "s")}";
        return $"Péremption proche : {itemName} — un lot expire le {FormatFrDate(earliestExpiryUtc)} ({remaining}).";
    }

    // The stable part of the message — item name + expiry date, everything except the countdown. Two messages
    // sharing this prefix are about the same batch, so the daily re-scan restates nothing and makes nobody
    // refetch. Comparing the WHOLE message would differ every single day (the countdown ticks down), which
    // would turn the "ensure" into a daily broadcast — the exact churn this alert is meant not to cause.
    private static string StockExpiringSoonKey(string itemName, DateTime earliestExpiryUtc) =>
        $"Péremption proche : {itemName} — un lot expire le {FormatFrDate(earliestExpiryUtc)} (";

    private const string BackupStaleTitle = "Sauvegarde à vérifier";

    /// <summary>
    /// Two wordings, because « jamais sauvegardé » and « la dernière remonte à trois jours » demand different
    /// things of the reader — and firing the alarming one on a clinic created this morning is how an alert gets
    /// dismissed permanently on day one.
    /// </summary>
    private const string ArchiveStaleTitle = "Archive du cabinet à télécharger";

    /// <summary>
    /// The stable half the ensure matches on — the date and nothing that ticks.
    ///
    /// <para>« Jamais » is its own key rather than a formatted <c>null</c>, so a cabinet that has never exported does
    /// not restate its alert every night.</para>
    /// </summary>
    private static string ArchiveStaleKey(DateTime? lastDownloadedUtc) =>
        lastDownloadedUtc is DateTime last
            ? $"Dernière archive téléchargée le {ClinicClock.ToClinicLocal(last):dd/MM/yyyy}"
            : "Aucune archive de ce cabinet n'a encore été téléchargée";

    /// <summary>
    /// Two wordings, for <see cref="BackupStaleMessage"/>'s reason: « jamais » and « il y a six semaines » ask
    /// different things of the reader, and the alarming version on a cabinet created this morning is how an alert gets
    /// dismissed permanently on day one.
    ///
    /// <para>It says what the archive is <i>for</i> rather than only that it is old: a practice that does not know the
    /// nightly recovery points die with the server cannot tell why this matters, and the sentence is the only place
    /// that can say so.</para>
    /// </summary>
    private static string ArchiveStaleMessage(DateTime? lastDownloadedUtc, int staleAfterDays)
    {
        if (lastDownloadedUtc is not DateTime last)
        {
            return $"{ArchiveStaleKey(null)}. Les points de restauration automatiques sont conservés sur le "
                   + "serveur : ils ne protègent pas d'une panne du serveur lui-même. Ouvrez « Paramètres » puis "
                   + "« Sauvegarde » pour en télécharger une copie sur votre propre poste.";
        }

        // Whole days, derived here rather than passed in, so the count can never disagree with the date.
        var days = Math.Max(0, (int)(DateTime.UtcNow - last).TotalDays);
        return $"{ArchiveStaleKey(last)} (il y a {days} jours, seuil : {staleAfterDays} jours). "
               + "Téléchargez-en une nouvelle copie depuis « Paramètres » puis « Sauvegarde » : une copie gardée "
               + "sur votre poste est la seule qui survive à une panne du serveur.";
    }

    private const string PhotoOriginalsCopyStaleTitle = "Photos originales à copier";

    /// <summary>
    /// « 37 photos originales gardées sur PC ACCUEIL ne sont copiées sur aucun disque depuis le 03/11/2026. » — one
    /// sentence per PC, then what to do. Built from PCs, counts and dates only, so it changes when the facts do and
    /// never just because a day passed.
    /// </summary>
    internal static string PhotoOriginalsCopyStaleMessage(IReadOnlyList<StalePhotoOriginals> stale)
    {
        var lines = stale
            .OrderBy(s => s.HeldBy, StringComparer.OrdinalIgnoreCase)
            .Select(s =>
                $"{s.Files} photo{(s.Files > 1 ? "s" : string.Empty)} originale{(s.Files > 1 ? "s" : string.Empty)} "
                + $"gardée{(s.Files > 1 ? "s" : string.Empty)} sur {s.HeldBy} "
                + $"{(s.Files > 1 ? "ne sont copiées" : "n'est copiée")} sur aucun disque depuis le "
                + $"{ClinicClock.ToClinicLocal(s.OldestKeptAtUtc):dd/MM/yyyy}.");
        return string.Join(" ", lines)
               + " Branchez le disque d'archive sur ce poste et ouvrez l'application Windows : la copie se fait seule. "
               + "La copie en ligne de chaque photo est intacte ; c'est la pleine résolution qui n'existe qu'à un endroit.";
    }

    private const string VaultCopyStaleTitle = "Coffre du cabinet à copier";

    /// <summary>The stable half the ensure matches on — the date and nothing that ticks.</summary>
    private static string VaultCopyStaleKey(DateTime? lastCopiedUtc) =>
        lastCopiedUtc is DateTime last
            ? $"Dernière copie du coffre le {ClinicClock.ToClinicLocal(last):dd/MM/yyyy}"
            : "Le coffre de ce cabinet n'a encore jamais été copié";

    /// <summary>
    /// Two wordings, for <see cref="ArchiveStaleMessage"/>'s reason.
    ///
    /// <para>It has to say what the coffre <i>is</i>, because this is the one alert whose subject the practice may
    /// not know it has: the originals of its large imaging were never sent to the server, so nothing an owner
    /// thinks of as « la sauvegarde » has ever contained them.</para>
    /// </summary>
    private static string VaultCopyStaleMessage(DateTime? lastCopiedUtc, int staleAfterDays)
    {
        const string what =
            "Le coffre contient les originaux de vos fichiers volumineux (scanners 3D, empreintes) : ils sont "
            + "conservés au cabinet et n'ont jamais été transmis au serveur, donc aucune archive ne les contient.";

        if (lastCopiedUtc is not DateTime last)
        {
            return $"{VaultCopyStaleKey(null)}. {what} Branchez le disque de sauvegarde et laissez la copie "
                   + "automatique se faire, ou ouvrez « Copie automatique de l'archive… » sur le poste du cabinet.";
        }

        // Whole days, derived here rather than passed in, so the count can never disagree with the date.
        var days = Math.Max(0, (int)(DateTime.UtcNow - last).TotalDays);
        return $"{VaultCopyStaleKey(last)} (il y a {days} jours, seuil : {staleAfterDays} jours). {what} "
               + "Branchez le disque de sauvegarde du cabinet pour qu'une nouvelle copie soit prise.";
    }

    private static string BackupStaleMessage(DateTime? lastSuccessUtc, int staleAfterHours)
    {
        if (lastSuccessUtc is not DateTime last)
        {
            return "Aucune sauvegarde n'a encore été effectuée. Ouvrez « Paramètres » puis « Sauvegarde » "
                   + "pour en lancer une et vérifier le dossier de destination.";
        }

        // Whole hours, and derived here rather than passed in, so the count can never disagree with the date.
        var hours = Math.Max(0, (int)(DateTime.UtcNow - last).TotalHours);
        return $"{BackupStaleKey(last)} (il y a {hours} h, seuil : {staleAfterHours} h). "
               + "Vérifiez le dossier de destination dans « Paramètres ».";
    }

    /// <summary>
    /// The stable part of the message — everything up to the elapsed count. Two messages sharing this prefix are
    /// about the same last-successful-backup, so the daily re-evaluation restates nothing and makes nobody
    /// refetch.
    /// </summary>
    private static string BackupStaleKey(DateTime? lastSuccessUtc) =>
        lastSuccessUtc is DateTime last
            ? $"Dernière sauvegarde réussie le {FormatFr(last)}"
            : "Aucune sauvegarde n'a encore été effectuée.";

    /// <summary>
    /// The countdown is in the <b>title</b> so the four rows are distinguishable at a glance in the feed — with one
    /// shared title, a cabinet reading the bell could not tell « 3 jours » from the « 7 jours » it read last week.
    /// </summary>
    private static string SubscriptionWarningTitle(int thresholdDays) => thresholdDays switch
    {
        0 => "Abonnement — dernier jour",
        1 => "Abonnement — 1 jour restant",
        _ => $"Abonnement — {thresholdDays} jours restants"
    };

    /// <summary>
    /// Derived from the <b>threshold</b> and the end date, never from the live countdown: a message rebuilt from
    /// « days remaining » would differ every day, so the ensure would restate — and make everyone refetch — on every
    /// daily pass, which is the churn the dedupe exists to prevent.
    ///
    /// <para>It says what still works before what will stop, exactly as <see cref="SubscriptionRefusals"/> does: it
    /// is read chairside and the fear it answers first is « am I about to lose the patients' files? ».</para>
    /// </summary>
    private static string SubscriptionWarningMessage(DateTime endsOn) =>
        $"Votre abonnement se termine le {endsOn.ToString(SubscriptionRefusals.DateFormat, CultureInfo.InvariantCulture)}. "
        + "Vous pourrez toujours consulter et exporter vos données, mais plus enregistrer de nouveaux actes. "
        + "Rendez-vous dans « Abonnement » pour le renouveler.";

    /// <summary>
    /// The percentage is in the <b>title</b> for <see cref="SubscriptionWarningTitle"/>'s reason: with one shared
    /// title a cabinet reading the bell could not tell the 95 % row from the 80 % one it read this morning.
    /// </summary>
    private static string MessagingWarningTitle(int thresholdPercent) => thresholdPercent >= 100
        ? "Forfait de rappels épuisé"
        : $"Forfait de rappels — {thresholdPercent} % utilisés";

    /// <summary>
    /// Derived from the <b>threshold</b>, the allowance and the month — never from the live consumed count (AC-3.5).
    /// A count-bearing message differs on every send, so the ensure would restate the row and make every open browser
    /// refetch on every WhatsApp reminder the practice sends.
    ///
    /// <para>⚠️ It names <b>both</b> channels as counted (AC-2.6, revised by <c>sms-rappels-tunisie-sms</c>): the
    /// vendor sends SMS too and they spend the same forfait, so the old « Vos rappels SMS ne sont pas concernés » became
    /// false. What it says is not affected is the agenda and the records — the chairside fear it answers first.</para>
    ///
    /// <para>⚠️ The 100 % wording states the renewal date as a fact about the <b>forfait</b> and offers the top-up as
    /// the remedy — it must never promise that the held reminders themselves go out on the 1st. They are for visits
    /// about a day away, so by then they are refused as obsolete (AC-4.2, AC-4.5). Same law as
    /// <see cref="MessagingRefusals"/>, whose strings the Part 2 validation asserts this against.</para>
    /// </summary>
    private static string MessagingWarningMessage(
        int thresholdPercent, int allowance, string monthKey, DateTime resetsOn)
    {
        var month = ClinicClock.MonthLabelFr(monthKey);
        var renewal = resetsOn.ToString(MessagingRefusals.DateFormat, CultureInfo.InvariantCulture);

        return thresholdPercent >= 100
            ? $"Votre forfait de {allowance} rappels (SMS et WhatsApp) pour {month} est épuisé. "
              + "Les rappels en attente partiront dès que nous augmentons votre forfait ; "
              + $"votre forfait se renouvelle le {renewal}. "
              + "Votre agenda et vos dossiers ne sont pas concernés."
            : $"Vous avez utilisé {thresholdPercent} % de votre forfait de {allowance} rappels (SMS et WhatsApp) "
              + $"pour {month}.";
    }

    private const string ReminderTitle = "Rappel de rendez-vous";

    private static string ReminderMessage(string patientName, DateTime appointmentDateTimeUtc, string withDentist) =>
        $"Rappel : rendez-vous pour {patientName}{withDentist} le {FormatFr(appointmentDateTimeUtc)}.";

    private static StaffNotification BuildReminder(
        Guid clinicId, Guid appointmentId, string patientName, DateTime appointmentDateTimeUtc, DateTime dueTimeUtc,
        string withDentist) =>
        new(
            Guid.NewGuid(), clinicId, NotificationCategory.Reminder,
            ReminderTitle,
            ReminderMessage(patientName, appointmentDateTimeUtc, withDentist),
            dueTimeUtc, // effective feed time = due time; surfaces only once dueTime <= now
            NotificationTargetKind.Appointment,
            actorUserId: null,
            appointmentId: appointmentId);

    // An expiry is a calendar date, not a moment — no time-of-day, but still read in clinic-local time so a
    // batch expiring just after midnight UTC is not shown as the previous day.
    private static string FormatFrDate(DateTime utc) =>
        ClinicClock.ToClinicLocal(utc).ToString("dd/MM/yyyy", FrCulture);

    private static string FormatFr(DateTime utc) =>
        ClinicClock.ToClinicLocal(utc).ToString("dd/MM/yyyy 'à' HH:mm", FrCulture);

}
