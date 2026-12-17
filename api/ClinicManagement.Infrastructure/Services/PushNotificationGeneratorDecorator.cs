using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Services;

/// <summary>
/// Queues OS push alongside the in-app feed, by <b>decorating</b> <see cref="INotificationGenerator"/>.
///
/// <para><b>A decorator and not twelve edited call sites.</b> One hook reaches every category the generator has or
/// will have, so a notification added later cannot be the one that silently never pushes — the
/// <c>fixes-dont-propagate</c> shape this repository records as its dominant defect. It also means the fan-out
/// cannot see a category it has not classified: <see cref="StaffNotificationRules.ReachesALockedPhone"/> throws on
/// an unknown one.</para>
///
/// <para><b>The feed always wins.</b> Every method awaits the inner generator first and fans out afterwards inside
/// a swallow-and-log — the whole chain is already a post-commit best-effort side effect of a clinical or financial
/// operation that has committed, so a push failure must not fail, delay or roll back it (AC-55), and must not cost
/// the in-app notification either.</para>
///
/// <para>⚠️ It lives in Infrastructure rather than beside <see cref="NotificationGenerator"/> because it reads the
/// operator's quiet-hours window from configuration — the same reason <c>ReminderScheduler</c>, the other
/// post-commit best-effort writer implementing an Application interface, lives here.</para>
/// </summary>
public sealed class PushNotificationGeneratorDecorator : INotificationGenerator
{
    private readonly INotificationGenerator _inner;
    private readonly IUserRepository _users;
    private readonly IDoctorRepository _doctors;
    private readonly IStaffNotificationRepository _staffNotifications;
    private readonly IDeviceRegistrationRepository _devices;
    private readonly IPushDeliveryRepository _deliveries;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IOsPushAvailability _availability;
    private readonly IConfiguration _configuration;
    private readonly ILogger<PushNotificationGeneratorDecorator> _logger;

    public PushNotificationGeneratorDecorator(
        INotificationGenerator inner,
        IUserRepository users,
        IDoctorRepository doctors,
        IStaffNotificationRepository staffNotifications,
        IDeviceRegistrationRepository devices,
        IPushDeliveryRepository deliveries,
        IUnitOfWork unitOfWork,
        IOsPushAvailability availability,
        IConfiguration configuration,
        ILogger<PushNotificationGeneratorDecorator> logger)
    {
        _inner = inner;
        _users = users;
        _doctors = doctors;
        _staffNotifications = staffNotifications;
        _devices = devices;
        _deliveries = deliveries;
        _unitOfWork = unitOfWork;
        _availability = availability;
        _configuration = configuration;
        _logger = logger;
    }

    // ---- The five categories that reach a locked phone (AC-43) -------------------------------------

    public async Task AppointmentCreatedAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await _inner.AppointmentCreatedAsync(
            clinicId, appointmentId, actorUserId, patientName, appointmentDateTimeUtc, doctorId, cancellationToken);

        await FanOutAsync(
            clinicId, NotificationCategory.AppointmentCreated, actorUserId, targetUserId: null,
            appointmentId, DateTime.UtcNow, cancellationToken, visitDoctorId: doctorId);
    }

    public async Task ScheduleAppointmentReminderAsync(
        Guid clinicId, Guid appointmentId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await _inner.ScheduleAppointmentReminderAsync(
            clinicId, appointmentId, patientName, appointmentDateTimeUtc, doctorId, cancellationToken);

        await RequeueReminderPushAsync(clinicId, appointmentId, doctorId, cancellationToken);
    }

    public async Task AppointmentCancelledAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await _inner.AppointmentCancelledAsync(
            clinicId, appointmentId, actorUserId, patientName, appointmentDateTimeUtc, doctorId, cancellationToken);

        // The queued reminder push for this appointment is deliberately left in place rather than deleted:
        // PushDispatchJob re-checks the appointment at send time and fails it there, which also covers the
        // reschedule race a delete here could not.
        await FanOutAsync(
            clinicId, NotificationCategory.AppointmentCancelled, actorUserId, targetUserId: null,
            appointmentId, DateTime.UtcNow, cancellationToken, visitDoctorId: doctorId);
    }

    public async Task AppointmentRescheduledAsync(
        Guid clinicId, Guid appointmentId, string? actorUserId, string patientName,
        DateTime oldDateTimeUtc, DateTime newDateTimeUtc, Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await _inner.AppointmentRescheduledAsync(
            clinicId, appointmentId, actorUserId, patientName, oldDateTimeUtc, newDateTimeUtc, doctorId, cancellationToken);

        await FanOutAsync(
            clinicId, NotificationCategory.AppointmentRescheduled, actorUserId, targetUserId: null,
            appointmentId, DateTime.UtcNow, cancellationToken, visitDoctorId: doctorId);

        // The feed moved (or dropped) the reminder; its push used to stay at the OLD due time.
        await RequeueReminderPushAsync(clinicId, appointmentId, doctorId, cancellationToken);
    }

    public async Task AppointmentDentistChangedAsync(
        Guid clinicId, Guid appointmentId, string patientName, DateTime appointmentDateTimeUtc,
        Guid? doctorId, CancellationToken cancellationToken = default)
    {
        await _inner.AppointmentDentistChangedAsync(
            clinicId, appointmentId, patientName, appointmentDateTimeUtc, doctorId, cancellationToken);

        await RequeueReminderPushAsync(clinicId, appointmentId, doctorId, cancellationToken);
    }

    public async Task EnsurePostVisitReviewAsync(
        Guid clinicId, Guid appointmentId, Guid? doctorId, string patientName, DateTime appointmentEndUtc,
        CancellationToken cancellationToken = default, string? bookedByUserId = null)
    {
        await _inner.EnsurePostVisitReviewAsync(
            clinicId, appointmentId, doctorId, patientName, appointmentEndUtc, cancellationToken, bookedByUserId);

        // Every save of a live RDV lands here: the banner queued by the previous one is superseded, so a visit rings
        // once, and rings whoever the row names NOW — not the dentist it had before a reassignment (C2).
        if (!await WithdrawPendingAsync(appointmentId, NotificationCategory.PostVisitReview, SupersededReason, cancellationToken))
        {
            return;
        }

        // Read off the row the feed just wrote, so the banner and the row it announces cannot reach different
        // people — the dentist and the person who booked (cabinet-de-groupe D6). The doctor rule is only the
        // fallback for a row the generator failed to write (it swallows).
        string? targetUserId;
        string? alsoTargetUserId = null;
        try
        {
            var row = await _staffNotifications.GetPostVisitReviewByAppointmentAsync(appointmentId, cancellationToken);
            targetUserId = row is not null
                ? row.TargetUserId
                : await StaffNotificationRules.ResolveDoctorUserIdAsync(_doctors, clinicId, doctorId, cancellationToken);
            alsoTargetUserId = row?.AlsoTargetUserId;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to read the post-visit review audience for appointment {AppointmentId}", appointmentId);
            return;
        }

        await FanOutAsync(
            clinicId, NotificationCategory.PostVisitReview, actorUserId: null, targetUserId,
            appointmentId, appointmentEndUtc, cancellationToken, alsoTargetUserId);
    }

    // ---- The seven that stay in the app (AC-44) ----------------------------------------------------

    public Task LowStockAsync(
        Guid clinicId, Guid stockItemId, string itemName, int currentStock, int minimumStockLevel,
        CancellationToken cancellationToken = default) =>
        _inner.LowStockAsync(clinicId, stockItemId, itemName, currentStock, minimumStockLevel, cancellationToken);

    public Task EnsureStockExpiringSoonAsync(
        Guid clinicId, Guid stockItemId, string itemName, DateTime earliestExpiryUtc,
        CancellationToken cancellationToken = default) =>
        _inner.EnsureStockExpiringSoonAsync(clinicId, stockItemId, itemName, earliestExpiryUtc, cancellationToken);

    public Task ClearStockExpiringSoonAsync(
        Guid clinicId, Guid stockItemId, CancellationToken cancellationToken = default) =>
        _inner.ClearStockExpiringSoonAsync(clinicId, stockItemId, cancellationToken);

    public Task EnsureBackupStaleAsync(
        Guid clinicId, DateTime? lastSuccessUtc, int staleAfterHours, CancellationToken cancellationToken = default) =>
        _inner.EnsureBackupStaleAsync(clinicId, lastSuccessUtc, staleAfterHours, cancellationToken);

    public Task ClearBackupStaleAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearBackupStaleAsync(clinicId, cancellationToken);

    // AC-3.6 — never a lock-screen banner. Pass-through only, and `ReachesALockedPhone` says so a second time for
    // the reader: an accounting reminder spending the OS's single notification permission is how the five
    // time-critical categories lose it.
    public Task EnsureSubscriptionWarningAsync(
        Guid clinicId, int thresholdDays, DateTime endsOn, CancellationToken cancellationToken = default) =>
        _inner.EnsureSubscriptionWarningAsync(clinicId, thresholdDays, endsOn, cancellationToken);

    public Task ClearSubscriptionWarningsAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearSubscriptionWarningsAsync(clinicId, cancellationToken);

    // Same pass-through, same reason (vendor-whatsapp-messaging-quota AC-3.4): a quota notice is not time-critical
    // to a person, and `StaffNotificationRules.ReachesALockedPhone` answers `false` for the category so nothing here
    // could queue one even if this method tried.
    public Task EnsureMessagingAllowanceWarningAsync(
        Guid clinicId, string monthKey, int thresholdPercent, int allowance, DateTime resetsOn,
        CancellationToken cancellationToken = default) =>
        _inner.EnsureMessagingAllowanceWarningAsync(
            clinicId, monthKey, thresholdPercent, allowance, resetsOn, cancellationToken);

    public Task ClearMessagingAllowanceWarningsAsync(
        Guid clinicId, string? keepMonthKey, IReadOnlyCollection<int> keepThresholds,
        CancellationToken cancellationToken = default) =>
        _inner.ClearMessagingAllowanceWarningsAsync(clinicId, keepMonthKey, keepThresholds, cancellationToken);

    // The bell row goes, and so does its queued banner (C2): a cancelled, absent or documented visit rings nobody.
    public async Task CancelPostVisitReviewAsync(
        Guid clinicId, Guid appointmentId, CancellationToken cancellationToken = default)
    {
        await _inner.CancelPostVisitReviewAsync(clinicId, appointmentId, cancellationToken);
        await WithdrawPendingAsync(
            appointmentId, NotificationCategory.PostVisitReview, "Visite close ou annulée — notification retirée",
            cancellationToken);
    }

    public Task ReminderDeliveryFailedAsync(
        Guid clinicId, Guid? appointmentId, string patientName, string channel, string? reason,
        bool patientRequiresRecontact, CancellationToken cancellationToken = default) =>
        _inner.ReminderDeliveryFailedAsync(
            clinicId, appointmentId, patientName, channel, reason, patientRequiresRecontact, cancellationToken);

    // Pass-through, like its neighbours above: `StaffNotificationRules.ReachesALockedPhone` answers false for
    // this category, so there is nothing to fan out. Enrolling again happens at a keyboard on the next
    // sign-in, which a lock-screen banner cannot make any more actionable.
    public Task SecondFactorResetAsync(
        Guid clinicId,
        string targetUserId,
        SecondFactorResetBy by,
        CancellationToken cancellationToken = default) =>
        _inner.SecondFactorResetAsync(clinicId, targetUserId, by, cancellationToken);

    // Pass-through, exactly as its second-factor sibling above: `ReachesALockedPhone` answers false for this
    // category too. The temporary password is relayed by voice and the replacement is chosen at a keyboard, so
    // there is nothing here a lock-screen banner would make actionable.
    public Task PasswordResetAsync(
        Guid clinicId,
        string targetUserId,
        PasswordResetBy by,
        CancellationToken cancellationToken = default) =>
        _inner.PasswordResetAsync(clinicId, targetUserId, by, cancellationToken);

    // Pass-through for the same reason as the one above: not a locked-phone category.
    public Task SessionEndedForReplayAsync(
        Guid clinicId, string targetUserId, string? deviceLabel, CancellationToken cancellationToken = default) =>
        _inner.SessionEndedForReplayAsync(clinicId, targetUserId, deviceLabel, cancellationToken);

    // Pass-through: completing a fiche is keyboard work, and the patient carries the provisional mark itself, so
    // nothing is lost by this waiting for whoever next opens the app.
    public Task PatientImportedFromCalendarAsync(
        Guid clinicId, Guid patientId, string patientName, CancellationToken cancellationToken = default) =>
        _inner.PatientImportedFromCalendarAsync(clinicId, patientId, patientName, cancellationToken);

    // Pass-through: RelayAttention is in-app only — switching a PC on or freeing its disk happens at the cabinet.
    public Task SyncRelayAlertsAsync(
        Guid clinicId, IReadOnlyList<ClinicManagement.Application.Features.Relay.RelayAlertRow> wanted,
        CancellationToken cancellationToken = default) =>
        _inner.SyncRelayAlertsAsync(clinicId, wanted, cancellationToken);

    // Pass-through: a congé answer is read at the next opening, and the e-mail already reaches her phone.
    public Task StaffLeaveAsync(
        Guid clinicId, NotificationCategory category, string title, string message, string actorUserId,
        string? targetUserId, CancellationToken cancellationToken = default) =>
        _inner.StaffLeaveAsync(clinicId, category, title, message, actorUserId, targetUserId, cancellationToken);

    // Pushed: the reminder exists for the moment she has already left the desk (AC-6).
    // Pushed only once the bell row exists: the job dedupes on that row, so a push without it would repeat every 5 minutes.
    public async Task<bool> AttendanceDepartureMissingAsync(
        Guid clinicId, string targetUserId, string since, IReadOnlyList<string> bornes,
        CancellationToken cancellationToken = default)
    {
        if (!await _inner.AttendanceDepartureMissingAsync(clinicId, targetUserId, since, bornes, cancellationToken))
            return false;

        await FanOutAsync(
            clinicId, NotificationCategory.AttendanceDepartureMissing, actorUserId: null, targetUserId,
            appointmentId: null, DateTime.UtcNow, cancellationToken);
        return true;
    }

    // Pushed only for a row addressed to one person and a category that reaches a lock screen (« Créez votre schéma »);
    // the admins' setup rows stay in-app.
    public async Task<bool> AttendanceNoticeAsync(
        Guid clinicId, NotificationCategory category, string title, string message, string? targetUserId,
        string? actorUserId, CancellationToken cancellationToken = default)
    {
        if (!await _inner.AttendanceNoticeAsync(clinicId, category, title, message, targetUserId, actorUserId, cancellationToken))
            return false;

        if (targetUserId is not null)
            await FanOutAsync(clinicId, category, actorUserId, targetUserId, appointmentId: null, DateTime.UtcNow, cancellationToken);
        return true;
    }

    // Pass-through: the export has already completed by the time this is written, so there is nothing a banner
    // could let anybody intervene in.
    // Pass-through: ArchiveStale is in-app only (StaffNotificationRules.ReachesALockedPhone answers false), and
    // what it asks for — download a multi-gigabyte file — cannot be done from a lock screen.
    public Task EnsureArchiveStaleAsync(
        Guid clinicId, DateTime? lastDownloadedUtc, int staleAfterDays,
        CancellationToken cancellationToken = default) =>
        _inner.EnsureArchiveStaleAsync(clinicId, lastDownloadedUtc, staleAfterDays, cancellationToken);

    public Task ClearArchiveStaleAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearArchiveStaleAsync(clinicId, cancellationToken);

    // Pass-through, for ArchiveStale's reason one field over: what it asks for — plug the backup disk into the
    // machine holding the coffre — is not something a phone can be, let alone do.
    public Task EnsureVaultCopyStaleAsync(
        Guid clinicId, DateTime? lastCopiedUtc, int staleAfterDays,
        CancellationToken cancellationToken = default) =>
        _inner.EnsureVaultCopyStaleAsync(clinicId, lastCopiedUtc, staleAfterDays, cancellationToken);

    public Task ClearVaultCopyStaleAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearVaultCopyStaleAsync(clinicId, cancellationToken);

    // Pass-through, for VaultCopyStale's reason: plugging the archive disk into the PC holding the photos is not
    // something a phone can do.
    public Task EnsurePhotoOriginalsCopyStaleAsync(
        Guid clinicId, IReadOnlyList<StalePhotoOriginals> stale, CancellationToken cancellationToken = default) =>
        _inner.EnsurePhotoOriginalsCopyStaleAsync(clinicId, stale, cancellationToken);

    public Task ClearPhotoOriginalsCopyStaleAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearPhotoOriginalsCopyStaleAsync(clinicId, cancellationToken);

    // Pass-through: freeing space or asking for more happens at a desk.
    public Task EnsureStorageNearlyFullAsync(
        Guid clinicId, int percent, long usedBytes, long quotaBytes, CancellationToken cancellationToken = default) =>
        _inner.EnsureStorageNearlyFullAsync(clinicId, percent, usedBytes, quotaBytes, cancellationToken);

    public Task LowerStorageNearlyFullAsync(
        Guid clinicId, int percent, long usedBytes, long quotaBytes, CancellationToken cancellationToken = default) =>
        _inner.LowerStorageNearlyFullAsync(clinicId, percent, usedBytes, quotaBytes, cancellationToken);

    public Task ClearStorageNearlyFullAsync(Guid clinicId, CancellationToken cancellationToken = default) =>
        _inner.ClearStorageNearlyFullAsync(clinicId, cancellationToken);

    public Task ClinicArchiveExportedAsync(
        Guid clinicId, string actorUserId, string actorName, CancellationToken cancellationToken = default) =>
        _inner.ClinicArchiveExportedAsync(clinicId, actorUserId, actorName, cancellationToken);

    // ---- The fan-out ------------------------------------------------------------------------------

    /// <summary>
    /// One queued row per active device of the audience. Never throws.
    /// </summary>
    private async Task FanOutAsync(
        Guid clinicId,
        NotificationCategory category,
        string? actorUserId,
        string? targetUserId,
        Guid? appointmentId,
        DateTime effectiveFeedTimeUtc,
        CancellationToken cancellationToken,
        string? alsoTargetUserId = null,
        Guid? visitDoctorId = null)
    {
        try
        {
            if (!StaffNotificationRules.ReachesALockedPhone(category) || !_availability.IsAvailableAtAll)
            {
                return;
            }

            var audience = await AudienceAsync(
                clinicId, actorUserId, targetUserId, cancellationToken, alsoTargetUserId, category, visitDoctorId);
            if (audience.Count == 0)
            {
                return;
            }

            await PushFanOut.QueueAsync(
                _devices, _deliveries, _unitOfWork, _configuration, clinicId, category, audience,
                appointmentId, staffMessageId: null, effectiveFeedTimeUtc, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogError(
                ex, "Failed to queue OS push for {Category} in clinic {ClinicId}", category, clinicId);
        }
    }

    /// <summary>
    /// Who this notification is for — the in-app feed's own rule (AC-45): the actor never, a targeted row only its
    /// target, otherwise the whole clinic.
    ///
    /// <para>⚠️ <b>Inactive accounts are excluded, and that is the one place this departs from the feed's SQL</b> —
    /// which does not test <c>IsActive</c> because it does not need to: a deactivated account is refused on every
    /// request, so it can never open the app and read the feed. Its <i>device</i> is a different matter. A banner
    /// on a former employee's phone is the difference that would be visible, and their registration stays active
    /// until they sign out — which someone who was deactivated will not do.</para>
    /// </summary>
    private async Task<IReadOnlyList<string>> AudienceAsync(
        Guid clinicId, string? actorUserId, string? targetUserId, CancellationToken cancellationToken,
        string? alsoTargetUserId = null, NotificationCategory? category = null, Guid? visitDoctorId = null)
    {
        if (targetUserId != null)
        {
            // The feed's AddressedTo: the target, or the second recipient a targeted row may carry (D6).
            return new[] { targetUserId, alsoTargetUserId }
                .OfType<string>()
                .Where(id => !string.Equals(id, actorUserId, StringComparison.Ordinal))
                .Distinct(StringComparer.Ordinal)
                .ToList();
        }

        // paging: null = every member, the first-class case the paging primitive models — an audience is not a page.
        var staff = await _users.GetByClinicIdAsync(clinicId, null, null, cancellationToken);

        var audience = staff.Items
            .Where(u => u.IsActive && !string.Equals(u.Id, actorUserId, StringComparison.Ordinal))
            .Select(u => u.Id)
            .ToList();

        // Cabinet de groupe (C3): the bell's own rule — a dentist is not told about a colleague's RDV.
        if (category is { } c && visitDoctorId is not null && StaffNotificationRules.VisitDentistCategories.Contains(c))
        {
            var roster = (await _doctors.GetByClinicIdAsync(clinicId, cancellationToken)).ToList();
            audience = audience
                .Where(id => StaffNotificationRules.ReachesForVisit(
                    StaffNotificationRules.ColleaguesOf(roster, id), c, visitDoctorId))
                .ToList();
        }

        return audience;
    }

    private const string SupersededReason = "Remplacée par une notification plus récente pour ce rendez-vous";

    /// <summary>
    /// The ~24 h reminder's push, re-derived from the row the feed holds NOW: the previous one is withdrawn and, while
    /// the reminder is still to come, one is queued for its time and its audience. Shared by a booking, a reschedule
    /// and a change of dentist, so the banner always matches the bell row.
    /// </summary>
    private async Task RequeueReminderPushAsync(
        Guid clinicId, Guid appointmentId, Guid? doctorId, CancellationToken cancellationToken)
    {
        if (!await WithdrawPendingAsync(appointmentId, NotificationCategory.Reminder, SupersededReason, cancellationToken))
        {
            return;
        }

        StaffNotification? reminder;
        try
        {
            reminder = await _staffNotifications.GetReminderByAppointmentAsync(appointmentId, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to read the reminder of appointment {AppointmentId}", appointmentId);
            return;
        }

        // The generator schedules nothing inside the lead window, so a row that is due already has been announced.
        if (reminder is null || reminder.EffectiveFeedTime <= DateTime.UtcNow)
        {
            return;
        }

        await FanOutAsync(
            clinicId, NotificationCategory.Reminder, actorUserId: null, targetUserId: null,
            appointmentId, reminder.EffectiveFeedTime, cancellationToken, visitDoctorId: doctorId);
    }

    /// <summary>Withdraws a visit's not-yet-sent pushes of one category. False when it could not — never throws.</summary>
    private async Task<bool> WithdrawPendingAsync(
        Guid appointmentId, NotificationCategory category, string reason, CancellationToken cancellationToken)
    {
        try
        {
            if (await _deliveries.WithdrawPendingForAppointmentAsync(
                    appointmentId, category, reason, DateTime.UtcNow, cancellationToken) > 0)
            {
                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to withdraw queued {Category} pushes of appointment {AppointmentId}", category, appointmentId);
            return false;
        }
    }
}
