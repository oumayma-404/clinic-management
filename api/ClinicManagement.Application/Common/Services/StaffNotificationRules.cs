using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Common.Services;

/// <summary>
/// The facts about a staff notification that <b>two</b> writers now need: the in-app feed
/// (<see cref="NotificationGenerator"/>) and the OS-push fan-out that decorates it.
///
/// <para>It exists because each of these was a private detail of the generator, and the fan-out needs the same
/// answer. A second copy of « the reminder fires 24 h before » would mean a banner arriving at a different hour
/// from the feed row it announces — visible to a user, invisible to every test that mocks one side.</para>
/// </summary>
public static class StaffNotificationRules
{
    /// <summary>A reminder fires this far before the appointment; nothing is scheduled inside the window.</summary>
    public static readonly TimeSpan ReminderLeadTime = TimeSpan.FromHours(24);

    /// <summary>When the ~24 h reminder becomes due. The feed row's effective time and the push's earliest send.</summary>
    public static DateTime ReminderDueTimeUtc(DateTime appointmentDateTimeUtc) =>
        appointmentDateTimeUtc - ReminderLeadTime;

    /// <summary>
    /// The five categories that reach a locked phone (AC-43), and the four that deliberately do not (AC-44).
    ///
    /// <para>The line is <b>time-critical to a person</b>, not importance: a patient is arriving, or has just
    /// left. Low stock, an expiring box, a stale backup and a failed reminder are all real and all wait for
    /// somebody to be at the desk — waking a dentist at home for a box of gloves is how an OS notification
    /// permission gets revoked, and revoking it costs the four that matter.</para>
    /// </summary>
    public static bool ReachesALockedPhone(NotificationCategory category) => category switch
    {
        NotificationCategory.AppointmentCreated => true,
        NotificationCategory.AppointmentCancelled => true,
        NotificationCategory.AppointmentRescheduled => true,
        NotificationCategory.Reminder => true,
        NotificationCategory.PostVisitReview => true,
        NotificationCategory.LowStock => false,
        NotificationCategory.StockExpiringSoon => false,
        NotificationCategory.BackupStale => false,
        NotificationCategory.ReminderFailed => false,
        // AC-3.6: an accounting reminder is not time-critical to a person, and spending the OS's single
        // notification permission on one risks losing the five categories that are.
        NotificationCategory.SubscriptionExpiring => false,
        // AC-3.4: a forfait running low waits for somebody at the desk, and the person who can act on it is the
        // vendor rather than whoever is holding the phone.
        NotificationCategory.MessagingAllowanceLow => false,
        // In-app only: what it asks for is done at a keyboard, at the next sign-in — a lock-screen banner
        // would add urgency to something nobody can act on from the lock screen.
        NotificationCategory.SecondFactorReset => false,
        // The same call, for the credential beside the factor: a temporary password is relayed by voice and the
        // new one is chosen at a keyboard, so nothing here can be acted on from a lock screen.
        NotificationCategory.PasswordReset => false,
        // The export has already happened by the time this is written, so a banner would announce something
        // nobody can intervene in — and it is read by whoever next opens the app, which is when it is actionable.
        NotificationCategory.ClinicArchiveExported => false,
        // What it asks for is « téléchargez l'archive », which is done at a machine with somewhere to put a
        // multi-gigabyte file. A lock-screen banner would add urgency to something nobody can do from a phone.
        NotificationCategory.ArchiveStale => false,
        // « Branchez le disque et laissez la copie se faire » happens at the machine holding the coffre. A phone
        // is never that machine, so a banner there could only be read and dismissed.
        NotificationCategory.VaultCopyStale => false,
        // The same at the PC holding the camera originals: plug the archive disk in there, and the copy does itself.
        NotificationCategory.PhotoOriginalsCopyStale => false,
        // Deleting files or calling APEXA happens at a desk, and nothing breaks before the ceiling itself.
        NotificationCategory.StorageNearlyFull => false,
        // What it asks for is a birth date and a telephone number typed into a fiche, which happens at a keyboard;
        // and the record stays marked provisional on the patient itself, so nothing is lost by waiting.
        NotificationCategory.PatientImportedNeedsReview => false,
        // Switching the PC de secours on or freeing its disk is done at the cabinet, not from a lock screen.
        NotificationCategory.RelayAttention => false,
        // « La patiente est arrivée » is time-critical to the person it rings, and the push waits to see it unread first.
        NotificationCategory.StaffChatMessage => true,
        // « Le patient sera en retard » / « demande d'annulation » is about a visit within hours: the whole point is the ring.
        NotificationCategory.PatientReply => true,
        // A congé request or answer waits for the next opening of the app; the decision also goes by e-mail.
        NotificationCategory.StaffLeaveRequested => false,
        NotificationCategory.StaffLeaveApproved => false,
        NotificationCategory.StaffLeaveRejected => false,
        NotificationCategory.StaffLeaveCancelled => false,
        // « Départ non pointé » is read after she has left the desk — a banner on her phone is the whole point (AC-6).
        NotificationCategory.AttendanceDepartureMissing => true,
        // A borne went live and she has no schéma: she may not open the app before she needs it at the borne.
        NotificationCategory.AttendanceSchemaToCreate => true,
        // Setup facts read at the next opening of the app — by the admins, or by the device's owner on that very device.
        NotificationCategory.AttendanceBorneInstalled => false,
        NotificationCategory.AttendanceBorneNotReceived => false,
        // The admin lifts it from « Paramètres → Équipe » or « Équipe aujourd'hui », both at a keyboard.
        NotificationCategory.AttendanceSchemaBlocked => false,
        // A new category does not silently start pushing. Deciding is the point — a default of `true` would put
        // an unreviewed message on a lock screen, and `false` would look like a decision nobody made.
        _ => throw new ArgumentOutOfRangeException(
            nameof(category), category, "Cette catégorie ne dit pas si elle doit produire une notification système.")
    };

    /// <summary>
    /// The <b>whole</b> of what a push carries besides its routing ids (AC-47) — a fixed French phrase per
    /// category, identical to the feed row's own title.
    ///
    /// <para>⚠️ « Identical to the feed row's title » is held by <c>PushFanOutTests</c>, which compares this
    /// against the <see cref="Domain.Entities.StaffNotification"/> the generator actually wrote, rather than
    /// against a retyped table. That is the only way the two can be *shown* not to drift; a constant here that
    /// merely looks right would still be a second authority.</para>
    /// </summary>
    public static string PushLabel(NotificationCategory category) => category switch
    {
        NotificationCategory.AppointmentCreated => "Nouveau rendez-vous",
        NotificationCategory.AppointmentCancelled => "Rendez-vous annulé",
        NotificationCategory.AppointmentRescheduled => "Rendez-vous reporté",
        NotificationCategory.Reminder => "Rappel de rendez-vous",
        NotificationCategory.PostVisitReview => "Compte rendu de visite",
        // No feed row to match: the message's own text is free text and never leaves the app (AC-47).
        NotificationCategory.StaffChatMessage => "Nouveau message",
        // A fixed phrase: no name and no reason reach a lock screen.
        NotificationCategory.PatientReply => "Réponse d'un patient",
        NotificationCategory.AttendanceDepartureMissing => Features.Team.AttendanceLockRules.ReminderTitle,
        NotificationCategory.AttendanceSchemaToCreate => Features.Team.AttendanceNotices.SchemaToCreateTitle,
        _ => throw new ArgumentOutOfRangeException(
            nameof(category), category, "Cette catégorie ne produit pas de notification système.")
    };

    // ---- Cabinet de groupe (round 2, C3): an RDV notice reaches its own dentist, not every dentist ----------

    /// <summary>
    /// The four RDV notices that follow the visit's dentist in a cabinet de groupe. The post-visit prompt is not one
    /// of them: it is already addressed to one person (<c>TargetUserId</c>).
    /// </summary>
    public static readonly IReadOnlyList<NotificationCategory> VisitDentistCategories = new[]
    {
        NotificationCategory.AppointmentCreated,
        NotificationCategory.AppointmentCancelled,
        NotificationCategory.AppointmentRescheduled,
        NotificationCategory.Reminder,
    };

    /// <summary>
    /// The practitioners whose RDV notices <paramref name="userId"/> does NOT get: in a cabinet with 2+ active
    /// practitioners, a user linked to an active one is reached only for that practitioner's RDV and for RDV naming
    /// no dentist. Empty — reached for everything — for a one-dentist cabinet and for anybody with no active
    /// practitioner record (secrétaire, gestionnaire, admin non dentiste).
    ///
    /// <para>⚠️ The ONE rule behind both the bell (<c>StaffNotificationRepository</c>, as SQL) and the phone
    /// (<c>PushNotificationGeneratorDecorator</c>): both only test membership of this set, so they cannot disagree
    /// about who is told.</para>
    /// </summary>
    public static IReadOnlySet<Guid> ColleaguesOf(IEnumerable<Doctor> clinicDoctors, string userId)
    {
        var roster = clinicDoctors.ToList();
        if (roster.Count(d => d.IsActive) < 2)
        {
            return new HashSet<Guid>();
        }

        var own = roster
            .Where(d => d.IsActive && string.Equals(d.UserId, userId, StringComparison.Ordinal))
            .Select(d => d.Id)
            .ToHashSet();

        return own.Count == 0
            ? new HashSet<Guid>()
            : roster.Where(d => !own.Contains(d.Id)).Select(d => d.Id).ToHashSet();
    }

    /// <summary>Does a <paramref name="category"/> notice about an RDV with <paramref name="visitDoctorId"/> reach this user?</summary>
    public static bool ReachesForVisit(
        IReadOnlySet<Guid> colleagues, NotificationCategory category, Guid? visitDoctorId) =>
        !VisitDentistCategories.Contains(category)
        || visitDoctorId is not { } doctorId
        || !colleagues.Contains(doctorId);

    /// <summary>
    /// « Dr X » for the text of an RDV notice — only when the cabinet has 2+ active practitioners (a one-dentist
    /// cabinet reads exactly what it read before) and the RDV names one. Retired practitioners keep their name.
    /// </summary>
    public static async Task<string?> VisitDentistNameAsync(
        IDoctorRepository doctors, Guid clinicId, Guid? doctorId, CancellationToken cancellationToken)
    {
        if (doctorId is not { } id)
        {
            return null;
        }

        var roster = (await doctors.GetByClinicIdAsync(clinicId, cancellationToken)).ToList();
        if (roster.Count(d => d.IsActive) < 2 || roster.FirstOrDefault(d => d.Id == id) is not { } doctor)
        {
            return null;
        }

        return Features.StaffChat.StaffChatRoster.DentistName(doctor.FullName);
    }

    /// <summary>
    /// The user a doctor-targeted notification belongs to: the appointment's <c>DoctorId</c> → its linked
    /// <c>User</c>. Any miss — no id, unknown doctor, another clinic's doctor, or a doctor with no linked account
    /// — resolves to <c>null</c>, meaning « all staff ».
    ///
    /// <para>The cross-clinic degradation is not politeness: the feed read filters on clinic <b>and</b> target
    /// user, so a foreign doctor's user id would make the notification visible to nobody at all.</para>
    /// </summary>
    public static async Task<string?> ResolveDoctorUserIdAsync(
        IDoctorRepository doctors, Guid clinicId, Guid? doctorId, CancellationToken cancellationToken)
    {
        if (doctorId is null)
        {
            return null;
        }

        var doctor = await doctors.GetByIdAsync(doctorId.Value, cancellationToken);
        return doctor == null || doctor.ClinicId != clinicId ? null : doctor.UserId;
    }
}
