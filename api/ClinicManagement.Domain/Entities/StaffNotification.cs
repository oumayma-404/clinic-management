using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Entities;

/// <summary>
/// A clinic-scoped, in-app staff notification (bell/panel feed). One shared row per event; per-user
/// read state is tracked separately in <see cref="NotificationRead"/> (no write-time fan-out).
///
/// This is the in-app feed record — deliberately separate from the outbound email/SMS
/// <see cref="Notification"/> entity, which stays untouched and dormant.
/// </summary>
public class StaffNotification : AggregateRoot<Guid>
{
    public Guid ClinicId { get; private set; }
    public NotificationCategory Category { get; private set; }
    public string Title { get; private set; } = string.Empty;
    public string Message { get; private set; } = string.Empty;

    /// <summary>
    /// The time this notification takes effect in the feed: creation time for immediate categories,
    /// the reminder's due time for <see cref="NotificationCategory.Reminder"/>. It is the ordering,
    /// due-ness (<c>&lt;= now</c>), and late-joiner baseline anchor. Always UTC.
    /// </summary>
    public DateTime EffectiveFeedTime { get; private set; }

    /// <summary>
    /// The user who performed the action that generated this notification, if any. That user is
    /// excluded entirely from their own panel/badge. Null for actor-less events (reminders, low stock).
    /// </summary>
    public string? ActorUserId { get; private set; }

    public NotificationTargetKind TargetKind { get; private set; }
    public Guid? AppointmentId { get; private set; }
    public Guid? StockItemId { get; private set; }

    /// <summary>
    /// The patient this row deep-links to. Written only by <see cref="ForPatientImportReview"/>; null on every
    /// other category.
    /// </summary>
    public Guid? PatientId { get; private set; }

    /// <summary>
    /// When set, only this user sees the row (a doctor-targeted post-visit review); when null, the row
    /// stays clinic-wide (all existing categories). Repository predicates honor this in addition to
    /// <see cref="ActorUserId"/> exclusion.
    /// </summary>
    public string? TargetUserId { get; private set; }

    /// <summary>
    /// A second user who sees a targeted row besides <see cref="TargetUserId"/> — today only the person who booked
    /// the RDV a post-visit review is about (<c>cabinet-de-groupe</c> D6, owner's call 2026-11-16): in a cabinet where
    /// the secretary fills the fiches she keeps the prompt once the RDV names the dentist. Meaningless while
    /// <see cref="TargetUserId"/> is null, since the row is then clinic-wide.
    /// </summary>
    public string? AlsoTargetUserId { get; private set; }

    /// <summary>
    /// Which subscription-expiry threshold this row announces — 7, 3, 1 or 0 days
    /// (<c>clinic-subscription</c> FR-5). The dedupe key for « one genuinely new unread row per threshold », and a
    /// real column rather than a French message prefix, because recovering behaviour by matching prose is the
    /// defect this repo deleted in <c>adoption-gaps-remediation</c>.
    ///
    /// <para>Written only by <see cref="ForSubscription"/>; null on every other category.</para>
    /// </summary>
    public int? SubscriptionThresholdDays { get; private set; }

    /// <summary>
    /// Which WhatsApp-forfait threshold this row announces — 80, 95 or 100 % (<c>vendor-whatsapp-messaging-quota</c>
    /// FR-6). Written only by <see cref="ForMessagingAllowance"/>; null on every other category.
    ///
    /// <para>⚠️ Together with <see cref="MessagingAllowanceMonth"/> this is the <b>dedupe key</b> for « one genuinely
    /// new unread row per threshold crossed » (AC-3.1, AC-3.2). Both halves are needed: the threshold alone would make
    /// the next month's 80 % row a duplicate of this month's and it would never badge the bell again, which is exactly
    /// the failure <see cref="SubscriptionThresholdDays"/> exists to avoid one entitlement over.</para>
    /// </summary>
    public int? MessagingThresholdPercent { get; private set; }

    /// <summary>
    /// The Tunisian month (<c>AAAA-MM</c>) the threshold was crossed in. The second half of the dedupe key, and what
    /// lets the daily pass withdraw <i>last</i> month's rows while leaving this month's alone (AC-3.7).
    /// </summary>
    public string? MessagingAllowanceMonth { get; private set; }

    /// <summary>
    /// When set, only users holding this role (<see cref="User.RoleAdmin"/> …) see the row — on top of
    /// <see cref="TargetUserId"/> and the actor exclusion (<c>clinic-pc-copy</c> D9). Null keeps the row clinic-wide.
    ///
    /// <para>⚠️ A column the feed checks rather than one row per admin: rows fanned out per person go stale the day an
    /// admin is added or demoted, and an audience read at display time cannot.</para>
    /// </summary>
    public string? TargetRole { get; private set; }

    /// <summary>Which PC de secours problem this row names. Written only by <see cref="ForRelay"/>; the dedupe key.</summary>
    public RelayAlert? RelayAlert { get; private set; }

    public const int MaxTargetRoleLength = 20;

    public DateTime CreatedAt { get; private set; }

    private StaffNotification() { } // For EF Core

    public StaffNotification(
        Guid id,
        Guid clinicId,
        NotificationCategory category,
        string title,
        string message,
        DateTime effectiveFeedTime,
        NotificationTargetKind targetKind,
        string? actorUserId = null,
        Guid? appointmentId = null,
        Guid? stockItemId = null,
        string? targetUserId = null)
    {
        Id = id;
        ClinicId = clinicId;
        Category = category;
        Title = title ?? throw new ArgumentNullException(nameof(title));
        Message = message ?? throw new ArgumentNullException(nameof(message));
        EffectiveFeedTime = effectiveFeedTime;
        TargetKind = targetKind;
        ActorUserId = actorUserId;
        AppointmentId = appointmentId;
        StockItemId = stockItemId;
        TargetUserId = targetUserId;
        CreatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// A subscription-expiry warning for one crossed threshold (<c>clinic-subscription</c> AC-3.4, AC-3.7).
    /// Clinic-wide with no actor and no target user: it is addressed to the whole practice, because the more
    /// likely the owner hears about it the better, and nobody « did » a date arriving.
    ///
    /// <para>A factory rather than a twelfth constructor parameter, because the threshold is meaningful for
    /// exactly one category — an optional argument on the ctor would let any of the other nine carry one.</para>
    /// </summary>
    public static StaffNotification ForSubscription(
        Guid id, Guid clinicId, string title, string message, DateTime effectiveFeedTimeUtc, int thresholdDays)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.SubscriptionExpiring, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.Subscription);
        notification.SubscriptionThresholdDays = thresholdDays;
        return notification;
    }

    /// <summary>
    /// A WhatsApp-forfait warning for one crossed threshold (<c>vendor-whatsapp-messaging-quota</c> AC-3.1–3.3).
    /// Clinic-wide with no actor and no target user: nobody « did » a quota being reached, and the practice as a whole
    /// is who has to decide whether to ask for more.
    ///
    /// <para>A factory rather than two more constructor parameters, on <see cref="ForSubscription"/>'s reasoning: the
    /// threshold and the month are meaningful for exactly one category, and optional arguments on the ctor would let
    /// any of the other ten carry them.</para>
    ///
    /// <para>⚠️ It deep-links to <c>NotificationTargetKind.MessagingAllowance</c>, which carries <b>no id</b>: the
    /// alert is about the clinic and everything it asks for is on « Rappels » (AC-3.3).</para>
    /// </summary>
    public static StaffNotification ForMessagingAllowance(
        Guid id,
        Guid clinicId,
        string title,
        string message,
        DateTime effectiveFeedTimeUtc,
        int thresholdPercent,
        string monthKey)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.MessagingAllowanceLow, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.MessagingAllowance);
        notification.MessagingThresholdPercent = thresholdPercent;
        notification.MessagingAllowanceMonth = monthKey
            ?? throw new ArgumentNullException(nameof(monthKey));
        return notification;
    }

    /// <summary>
    /// A patient the Google Calendar import conjured from an event title, awaiting confirmation
    /// (<c>calendar-import-review</c>). Clinic-wide with no actor: a scheduled job did it, not a person.
    ///
    /// <para>A factory rather than a twelfth constructor parameter, on <see cref="ForSubscription"/>'s reasoning —
    /// the patient id is meaningful for exactly one category, and an optional ctor argument would let any of the
    /// other sixteen carry one.</para>
    /// </summary>
    public static StaffNotification ForPatientImportReview(
        Guid id, Guid clinicId, string title, string message, DateTime effectiveFeedTimeUtc, Guid patientId)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.PatientImportedNeedsReview, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.Patient);
        notification.PatientId = patientId;
        return notification;
    }

    /// <summary>
    /// A PC de secours problem, for the clinic's administrators only (<c>clinic-pc-copy</c> AC-2.2, AC-2.3). No actor
    /// (nobody « did » a PC going quiet) and no target user.
    /// </summary>
    public static StaffNotification ForRelay(
        Guid id, Guid clinicId, RelayAlert alert, string title, string message, DateTime effectiveFeedTimeUtc)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.RelayAttention, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.RelaySettings);
        notification.TargetRole = User.RoleAdmin;
        notification.RelayAlert = alert;
        return notification;
    }

    /// <summary>
    /// « Stockage presque plein » (<c>features/camera-photo-import</c>), for the clinic's administrators only: both ways
    /// out — deleting large files, asking APEXA for more space from « Abonnement » — are theirs, and reception can use
    /// neither. No actor (nobody « did » a disk filling up) and no target user.
    /// </summary>
    public static StaffNotification ForStorageNearlyFull(
        Guid id, Guid clinicId, string title, string message, DateTime effectiveFeedTimeUtc)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.StorageNearlyFull, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.Subscription);
        notification.TargetRole = User.RoleAdmin;
        return notification;
    }

    /// <summary>
    /// « Votre filleul s'est abonné » (<c>clinic-referral</c>), for the referrer's administrators only — the remise is
    /// about what the cabinet pays its software vendor, which reception does not see. No actor: the vendor recorded the
    /// friend's payment, nobody at this cabinet did anything. Deep-links to « Abonnement », where the remise is shown.
    /// </summary>
    public static StaffNotification ForReferralReward(
        Guid id, Guid clinicId, string title, string message, DateTime effectiveFeedTimeUtc)
    {
        var notification = new StaffNotification(
            id, clinicId, NotificationCategory.ReferralRewardEarned, title, message,
            effectiveFeedTimeUtc, NotificationTargetKind.Subscription);
        notification.TargetRole = User.RoleAdmin;
        return notification;
    }

    /// <summary>A congé event: for one secretary (<paramref name="targetUserId"/>) or, when null, for every admin.</summary>
    public static StaffNotification ForStaffLeave(
        Guid id, Guid clinicId, NotificationCategory category, string title, string message,
        string actorUserId, string? targetUserId)
    {
        if (category is not (NotificationCategory.StaffLeaveRequested or NotificationCategory.StaffLeaveApproved
            or NotificationCategory.StaffLeaveRejected or NotificationCategory.StaffLeaveCancelled))
            throw new ArgumentOutOfRangeException(nameof(category), category, "Not a congé category.");
        var notification = new StaffNotification(
            id, clinicId, category, title, message, DateTime.UtcNow, NotificationTargetKind.StaffLeaveRequest,
            actorUserId: actorUserId, targetUserId: targetUserId);
        if (targetUserId == null)
            notification.TargetRole = User.RoleAdmin;
        return notification;
    }

    /// <summary>
    /// A pointage setup event: for one person (<paramref name="targetUserId"/>, opening her pointage) or, when null, for
    /// every admin (opening « Paramètres → Équipe »).
    /// </summary>
    public static StaffNotification ForAttendance(
        Guid id, Guid clinicId, NotificationCategory category, string title, string message, string? targetUserId,
        string? actorUserId, DateTime nowUtc)
    {
        if (category is not (NotificationCategory.AttendanceSchemaToCreate or NotificationCategory.AttendanceBorneInstalled
            or NotificationCategory.AttendanceBorneNotReceived or NotificationCategory.AttendanceSchemaBlocked))
            throw new ArgumentOutOfRangeException(nameof(category), category, "Not a pointage setup category.");
        var notification = new StaffNotification(
            id, clinicId, category, title, message, nowUtc,
            targetUserId is null ? NotificationTargetKind.AttendanceSettings : NotificationTargetKind.Attendance,
            actorUserId: actorUserId, targetUserId: targetUserId);
        if (targetUserId is null)
            notification.TargetRole = User.RoleAdmin;
        return notification;
    }

    /// <summary>« Départ non pointé » (<c>pointage-obligatoire</c> AC-6): for her alone; nobody « did » it.</summary>
    public static StaffNotification ForDepartureMissing(
        Guid id, Guid clinicId, string title, string message, string targetUserId, DateTime nowUtc)
    {
        if (string.IsNullOrWhiteSpace(targetUserId))
            throw new ArgumentException("The reminder is for one person.", nameof(targetUserId));
        return new StaffNotification(
            id, clinicId, NotificationCategory.AttendanceDepartureMissing, title, message, nowUtc,
            NotificationTargetKind.Attendance, targetUserId: targetUserId);
    }

    /// <summary>
    /// Repoints a pending reminder to a new due time (used when its appointment is rescheduled),
    /// refreshing the French title/message to reflect the new time.
    /// </summary>
    public void MoveReminder(DateTime newDueTimeUtc, string title, string message)
    {
        EffectiveFeedTime = newDueTimeUtc;
        Title = title ?? throw new ArgumentNullException(nameof(title));
        Message = message ?? throw new ArgumentNullException(nameof(message));
    }

    /// <summary>
    /// Repoints a pending post-visit review to a new visible-at time (the appointment's new end) and
    /// recomputes its target user (the doctor may have changed on reschedule/update), refreshing text.
    /// </summary>
    public void MovePostVisitReview(DateTime newEffectiveFeedTimeUtc, string? targetUserId, string title, string message)
    {
        EffectiveFeedTime = newEffectiveFeedTimeUtc;
        TargetUserId = targetUserId;
        Title = title ?? throw new ArgumentNullException(nameof(title));
        Message = message ?? throw new ArgumentNullException(nameof(message));
    }

    /// <summary>
    /// Sets the second recipient of a targeted row (<see cref="AlsoTargetUserId"/>). Cleared when it is the target
    /// itself, so one person never reads one prompt as two.
    /// </summary>
    public void SetAlsoTarget(string? userId)
    {
        AlsoTargetUserId = string.IsNullOrWhiteSpace(userId) || userId == TargetUserId ? null : userId;
    }

    /// <summary>
    /// Restates a live <see cref="NotificationCategory.StockExpiringSoon"/> alert to the item's current
    /// earliest expiring batch (AC-P4.6). Unlike <see cref="LowStock"/>, which fires once per not-low→low
    /// crossing, this alert is *ensured*: the daily scan re-evaluates the same item every run, so the row is
    /// kept in step with the batch it is about instead of a second row being written every day. The feed time
    /// is deliberately left alone — the alert's place in the feed is when the clinic was first told.
    /// </summary>
    /// <summary>
    /// Re-words a live alert in place, for the <b>ensure</b> categories whose underlying fact changed (a stock
    /// item's expiring batch, or the clinic's last successful backup).
    ///
    /// <para>Renamed from <c>RestateStockExpiry</c> when the backup-staleness pair arrived (L4d): it was never
    /// about stock — it is the one operation « ensure » needs beyond create — and a second, byte-identical
    /// mutator with a different name is how two categories start disagreeing about what restating means.</para>
    /// </summary>
    public void Restate(string title, string message)
    {
        Title = title ?? throw new ArgumentNullException(nameof(title));
        Message = message ?? throw new ArgumentNullException(nameof(message));
    }
}
