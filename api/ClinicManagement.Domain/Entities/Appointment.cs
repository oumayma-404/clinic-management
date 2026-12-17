using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Entities;

public class Appointment : AggregateRoot<Guid>
{
    public Guid ClinicId { get; private set; }
    public Guid? PatientId { get; private set; }
    /// <summary>The practitioner this appointment is booked with — an FK to <see cref="Entities.Doctor"/> (null = unassigned).</summary>
    public Guid? DoctorId { get; private set; }
    public DateTime AppointmentDateTime { get; private set; }
    public TimeSpan Duration { get; private set; }
    public string? DoctorName { get; private set; }
    public string? Notes { get; private set; }
    public AppointmentStatus Status { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public Guid? RecurringAppointmentId { get; private set; }
    public string? CancellationReason { get; private set; }
    public DateTime? CancelledAt { get; private set; }
    public string? GoogleCalendarEventId { get; private set; }

    /// <summary>« Retard » — minutes the patient arrived after the booked start; null when nobody recorded one.</summary>
    public int? LateArrivalMinutes { get; private set; }

    /// <summary>
    /// The <see cref="Common.Entity{TId}.Version"/> this row carried before the run of <b>automatic</b> writes
    /// that has touched it since the last time a person did — or null when the most recent writer was a person.
    ///
    /// <para><b>Why it exists.</b> The concurrency token is PostgreSQL's <c>xmin</c>, which is per-<i>row</i>: any
    /// write ages every version anybody is holding, whoever made it. <c>AppointmentProgressJob</c> writes this row
    /// <b>every minute</b> — it advances a visit to « En cours » at its own start minute and to « Séance passée » at
    /// its end minute — so a form opened at 15:50:04 on a 15:50 visit was already stale at 15:50:05, and its save
    /// was refused with « cet enregistrement a été modifié par quelqu'un d'autre » naming nobody, because nobody is
    /// who did it. Observed in production on 2026-09-05: one clinic, one user, one session, six refusals over
    /// eighty-one minutes on a visit whose only other writer was the job.
    ///
    /// <para>The job already believes it yields to the user — « a user's concurrent edit legitimately wins », says
    /// the comment above its save, which skips <c>SetExpectedVersion</c> for that reason. It does not: it writes
    /// first, so the user's edit is the one refused. This is what makes that intent true.</para>
    ///
    /// <para><b>Why it stays exact.</b> It records the version a person last saw, not « recently ». It is set by
    /// the first automatic write after a human one and left alone by the automatic writes that follow (two are
    /// routine: <c>Scheduled → InProgress → AwaitingClosure</c>), so a chain of them is forgiven as one. Any human
    /// write clears it, which is the whole guarantee — a colleague's edit puts the token back and the next stale
    /// save is refused exactly as before. Neither half is a call-site obligation: <c>AutomaticWriteInterceptor</c>
    /// decides from the audit actor, so a new writer cannot forget to participate.</para>
    /// </summary>
    public uint? VersionBeforeAutoAdvance { get; private set; }

    /// <summary>
    /// Is <paramref name="expected"/> a version this row may still be saved against?
    ///
    /// <para>True for the current one, and for the one an unbroken run of automatic writes superseded — see
    /// <see cref="VersionBeforeAutoAdvance"/>. <c>0</c> is « not supplied » and is not this method's business; the
    /// caller decides whether an unsupplied version skips the check.</para>
    /// </summary>
    public bool AcceptsExpectedVersion(uint expected) =>
        expected == Version || (VersionBeforeAutoAdvance is { } superseded && expected == superseded);

    /// <summary>
    /// The <see cref="CalendarImportRun"/> that <b>created</b> this appointment, or null.
    ///
    /// <para>Set only on a row the Google→App pass conjured — never on one it merely updated or linked, which
    /// existed before it and must survive the run being undone. It is what makes « Annuler cet import »
    /// answerable at all: <see cref="GoogleCalendarEventId"/> cannot serve, because the app writes it on its own
    /// bookings too, and it is <i>nulled</i> when a visit is cancelled or completed.</para>
    ///
    /// <para>⚠️ A plain indexed column, no navigation and no foreign key — <c>StaffNotification.AppointmentId</c>'s
    /// shape. A run is never deleted, so there is no cascade to reason about, and an FK would put a delete-order
    /// obligation on the one operation whose whole job is deleting rows.</para>
    /// </summary>
    public Guid? CalendarImportRunId { get; private set; }
    /// <summary>
    /// The visit's <b>lead</b> act. Since multi-act séances exist this is a **derived snapshot of the first
    /// <see cref="Procedures"/> row**, not an independent field — see <see cref="SetProcedures"/>.
    /// </summary>
    public Guid? ProcedureTypeId { get; private set; }
    public int? ProcedureDurationMinutes { get; private set; }
    public string? ProcedureColorHex { get; private set; }
    /// <summary>
    /// Optional link to the treatment-plan step this appointment schedules (null for ad-hoc visits).
    /// <para>
    /// With several acts in one séance this is the **first** linked step; the complete set lives on
    /// <see cref="Procedures"/>, and <see cref="LinkedTreatmentPlanItemIds"/> is what a read should ask.
    /// </para>
    /// </summary>
    public Guid? TreatmentPlanItemId { get; private set; }

    private readonly List<AppointmentProcedure> _procedures = new();

    /// <summary>
    /// Every act booked into this séance, in the order the dentist listed them. Empty on a « créneau occupé » or
    /// an appointment booked with no act at all — both legitimate, so an empty list is a real state and not a
    /// missing one.
    /// </summary>
    public IReadOnlyCollection<AppointmentProcedure> Procedures =>
        _procedures.OrderBy(p => p.SequenceNumber).ToList().AsReadOnly();

    /// <summary>
    /// The séance's acts by name, in booking order, each once — what a reminder's <c>{acte}</c> says. Server twin of
    /// <c>web/components/appointment-labels.ts</c>' <c>appointmentActsSummary</c>; the reminder shortens its own copy.
    /// </summary>
    public IReadOnlyList<string> BookedActNames() =>
        Procedures
            .Select(p => p.ProcedureName?.Trim())
            .Where(name => !string.IsNullOrEmpty(name))
            .Select(name => name!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

    /// <summary>
    /// Every treatment-plan act this visit carries out — the child links, plus the parent scalar for rows written
    /// before the collection existed (and never migrated because their appointment carried no procedure).
    /// <para>
    /// This is what the devis read-back must group on. Reading <see cref="TreatmentPlanItemId"/> alone was correct
    /// only while one visit meant one act: group three acts into a séance and two of them would report
    /// « À planifier » forever, offering to book a visit that already exists.
    /// </para>
    /// </summary>
    public IReadOnlyCollection<Guid> LinkedTreatmentPlanItemIds =>
        _procedures.Where(p => p.TreatmentPlanItemId.HasValue)
            .Select(p => p.TreatmentPlanItemId!.Value)
            .Concat(TreatmentPlanItemId.HasValue ? new[] { TreatmentPlanItemId.Value } : Array.Empty<Guid>())
            .Distinct()
            .ToList();

    /// <summary>
    /// Every devis <b>step</b> this visit carries out — « la préparation et l'empreinte du bridge ». Empty when
    /// the séance's acts are each done in one sitting, which is the ordinary case.
    /// <para>
    /// Deliberately has no parent scalar twin, unlike <see cref="TreatmentPlanItemId"/>: nothing existing reads
    /// a lead step, so adding a fifth derived column would be a field to keep in sync for no reader. The set is
    /// what a read should ask, and <see cref="LinkedTreatmentPlanItemIds"/> stays the answer to « which planned
    /// acts does this visit touch? » whether or not those acts have steps.
    /// </para>
    /// </summary>
    public IReadOnlyCollection<Guid> LinkedTreatmentPlanItemStepIds =>
        _procedures.Where(p => p.TreatmentPlanItemStepId.HasValue)
            .Select(p => p.TreatmentPlanItemStepId!.Value)
            .Distinct()
            .ToList();

    /// <summary>Sum of the booked acts' own durations — the default a multi-act séance should last.</summary>
    public int TotalProcedureDurationMinutes =>
        _procedures.Sum(p => p.DurationMinutes ?? 0);

    /// <summary>
    /// This booking deliberately overlaps another for the same practitioner, confirmed by the user.
    ///
    /// <para>⚠️ It once had an out-of-hours twin, deleted by <c>adoption-gaps-remediation</c> (AC-25): that flag
    /// was written by four call sites and read by <b>nothing</b> — no query, no DTO, no screen, no constraint —
    /// for its entire life, so the « audited exception » it claimed to record was unauditable. The out-of-hours
    /// <i>permission</i> is unaffected and still travels on the commands as <c>AllowOutsideWorkingHours</c>; only
    /// the write-only column went. This flag is genuinely different, and the paragraph below is the difference:
    /// the database reads it.</para>
    ///
    /// <para>It exists because a
    /// double-booking is sometimes real work, not a mistake. A second chair, an assistant taking the impression
    /// while the dentist starts next door, an emergency squeezed into an occupied slot — a clinic does all three,
    /// and a hard refusal makes the software describe a day the practice is not having.</para>
    ///
    /// <para>It is also <b>load-bearing at the database level</b>: the <c>EX_Appointments_NoDoubleBooking</c>
    /// exclusion constraint excludes acknowledged rows from its predicate, so this flag is what makes the write
    /// possible at all. That is deliberate — the constraint still blocks every <i>accidental</i> double-booking,
    /// and a deliberate one is recorded as deliberate rather than the protection being dropped wholesale.</para>
    /// </summary>
    public bool BookedWithOverlap { get; private set; }

    /// <summary>Record that this booking was an explicitly-confirmed double-booking.</summary>
    public void MarkBookedWithOverlap()
    {
        BookedWithOverlap = true;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Clear the acknowledged-overlap flag. Called when a booking is moved to a slot that no longer collides, so a
    /// once-deliberate overlap does not keep its database exemption forever — otherwise an appointment rescheduled
    /// into a free slot would remain permanently exempt from the double-booking constraint.
    /// </summary>
    public void ClearOverlapAcknowledgement()
    {
        if (!BookedWithOverlap) return;
        BookedWithOverlap = false;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// When somebody recorded that this visit will raise no document — the escape hatch of « à clôturer ».
    ///
    /// <para><b>It is the LAST resort, not the first.</b> Three legitimate « rien à facturer » cases are derived
    /// and must stay derived: a fiche whose <c>Cost</c> is zero (contrôle gratuit), a séance carrying a
    /// treatment-plan link (the money lives on the échéancier), and a non-cancelled invoice (already billed). A
    /// patient who will pay later is not one of them either — that is an issued note with an outstanding balance,
    /// i.e. a créance, which the product already models. What is left is the case none of those describe, and it
    /// needs somewhere to go: without it a row nothing can satisfy stays flagged for ever, and an alarm that is
    /// always on is one nobody reads.</para>
    ///
    /// <para>Recorded, never inferred — the motif is mandatory precisely so « pourquoi cette séance n'a produit
    /// aucun document ? » stays answerable months later.</para>
    /// </summary>
    public DateTime? NothingToBillAtUtc { get; private set; }

    /// <inheritdoc cref="NothingToBillAtUtc"/>
    public string? NothingToBillReason { get; private set; }

    /// <inheritdoc cref="NothingToBillAtUtc"/>
    public string? NothingToBillByUserId { get; private set; }

    /// <summary>True when this visit has been recorded as raising no document.</summary>
    public bool IsNothingToBill => NothingToBillAtUtc.HasValue;

    /// <summary>
    /// Record that this visit will raise no note d'honoraires. <b>Idempotent</b>: re-marking an already-marked
    /// visit keeps the first motif and the first author, because the second caller is a double-click far more
    /// often than a considered change of mind, and overwriting would erase a colleague's reasoning with no trace.
    /// Changing a motif is <see cref="ClearNothingToBill"/> then this again — both are ordinary audited writes.
    /// </summary>
    /// <exception cref="ArgumentException">The motif is blank.</exception>
    public void MarkNothingToBill(string reason, string userId, DateTime whenUtc)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ArgumentException("Le motif est obligatoire.", nameof(reason));
        }

        if (NothingToBillAtUtc.HasValue)
        {
            return;
        }

        NothingToBillAtUtc = whenUtc;
        NothingToBillReason = reason.Trim();
        NothingToBillByUserId = userId;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Withdraw the « rien à facturer » note, putting the visit back on the worklist.
    ///
    /// <para>This exists because the mark is a claim about money that can turn out to be wrong — the patient does
    /// owe something after all — and a claim nobody can withdraw is one people stop making. It is <b>not</b> a
    /// counter-example to « record yes, erase no »: that rule is about the clinical record, and nothing clinical
    /// is destroyed here. Idempotent.</para>
    /// </summary>
    public void ClearNothingToBill()
    {
        if (!NothingToBillAtUtc.HasValue)
        {
            return;
        }

        NothingToBillAtUtc = null;
        NothingToBillReason = null;
        NothingToBillByUserId = null;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// When somebody took this visit off « À clôturer » without claiming anything clinical about it.
    ///
    /// <para><b>Why this is not <see cref="NothingToBillAtUtc"/>, and not a status.</b> The worklist's only exits
    /// were <c>Completed</c>, <c>Cancelled</c> and <c>NoShow</c> — three statements about what happened to a
    /// patient. A row that should never have been on the list answers none of them, so clearing it meant forging
    /// one: the practice that cancelled a hundred phantom imported visits watched its « taux d'absence » climb,
    /// because <c>DashboardActivityReader</c> counts <c>Cancelled</c> as a missed visit. « Rien à facturer »
    /// cannot serve either — it answers the <i>third</i> question (money) and leaves the first two open.</para>
    ///
    /// <para>⚠️ This mark means « ne comptez pas cette ligne », so it must be honoured by the <b>figures</b> as
    /// well as the worklist. A disregarded visit leaves <c>VisitClosureRules.IsClosable</c> AND the appointment
    /// status counts behind the dashboard. Excluded from one but not the other, the list goes quiet while the
    /// absence rate stays exactly as wrong as it was — which is the complaint this exists to answer.</para>
    ///
    /// <para>⚠️ <b>No motif, deliberately — and this is a reversal.</b> The mark first shipped demanding one, on
    /// <see cref="NothingToBillAtUtc"/>'s reasoning that « pourquoi ? » should stay answerable. It does not carry
    /// over: « rien à facturer » is a claim about money that the cabinet will be asked to justify later, whereas
    /// this one asserts nothing at all, so there is nothing to justify. Charging a mandatory sentence for saying
    /// « cette ligne ne me concerne pas » — across the hundred-odd rows this exists for — made the honest exit the
    /// expensive one, which is how a cabinet ends up back on <c>Cancel()</c> and back to a false absence rate.
    /// <c>AuditSaveChangesInterceptor</c> still answers « qui, et quand ».</para>
    /// </summary>
    public DateTime? DisregardedAtUtc { get; private set; }

    /// <inheritdoc cref="DisregardedAtUtc"/>
    public string? DisregardedByUserId { get; private set; }

    /// <summary>True when this visit has been taken off the worklist and out of the figures.</summary>
    public bool IsDisregarded => DisregardedAtUtc.HasValue;

    /// <summary>
    /// Take this visit off « À clôturer ». <b>Idempotent</b>, for <see cref="MarkNothingToBill"/>'s reason: the
    /// second caller is a double-click or a bulk selection overlapping a previous one far more often than a
    /// considered change of mind, so the first removal's stamp is the one that stands.
    /// </summary>
    public void Disregard(string userId, DateTime whenUtc)
    {
        if (DisregardedAtUtc.HasValue)
        {
            return;
        }

        DisregardedAtUtc = whenUtc;
        DisregardedByUserId = userId;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Put the visit back on the worklist and back into the figures. Idempotent.
    ///
    /// <para>Load-bearing, not a courtesy: a removal nobody can undo is a black hole, and a worklist with a
    /// black hole in it is one people stop trusting. It is also what makes the mark safe to offer in bulk.</para>
    /// </summary>
    public void RestoreToWorklist()
    {
        if (!DisregardedAtUtc.HasValue)
        {
            return;
        }

        DisregardedAtUtc = null;
        DisregardedByUserId = null;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Record that <paramref name="runId"/>'s Google→App pass created this appointment. Called only on creation,
    /// so a row is stamped once and never re-attributed to a later run.
    /// </summary>
    public void StampImportRun(Guid runId) => CalendarImportRunId = runId;

    // Navigation properties
    public Clinic Clinic { get; private set; } = null!;
    public Patient? Patient { get; private set; }
    public Doctor? Doctor { get; private set; }
    public ProcedureType? ProcedureType { get; private set; }

    /// <summary>
    /// The declared legal status moves — **the single authority** on what an appointment may become
    /// (AC-P1.3). Every mutator below asks this table; nothing decides for itself, and the command layer asks
    /// it too instead of carrying a parallel <c>switch</c> that silently fell through to HTTP 200.
    /// <para>
    /// Shape of the lifecycle: a booked visit may be started, closed, cancelled or marked absent; a started
    /// visit can no longer be un-started; and the two terminal-looking states are **not** dead ends —
    /// <c>Cancelled → Scheduled</c> is the existing reactivation path, and <c>NoShow → Scheduled</c> is
    /// rebooking a patient who missed their slot.
    /// </para>
    /// <para>
    /// <b><c>Completed → Cancelled</c> is new (AC-P1.5)</b> and is the point of the table: a visit is
    /// auto-completed merely by saving its fiche de soins, so "completed" is reached by accident often enough
    /// that having no way back made a mis-saved fiche permanent. It is the ONLY exit from
    /// <c>Completed</c> — a closed visit cannot be re-opened, only voided.
    /// </para>
    /// <para>
    /// <b><c>Confirmed</c> is no longer reachable from anywhere</b>: it distinguished « the patient said yes »
    /// from « we put them in the book » and nothing in the product ever acted on the difference — no read
    /// branched on it, no reminder keyed off it, and it was set only by a human picking it out of a list. Its
    /// row stays so the rows already stored in that state can still be moved on; deleting the member instead
    /// would make them unloadable.
    /// </para>
    /// </summary>
    private static readonly Dictionary<AppointmentStatus, AppointmentStatus[]> AllowedTransitions = new()
    {
        [AppointmentStatus.Scheduled] = new[]
        {
            AppointmentStatus.InProgress, AppointmentStatus.Completed,
            AppointmentStatus.Cancelled, AppointmentStatus.NoShow,
            AppointmentStatus.AwaitingClosure,
        },
        // Legacy-only, per the note above: no transition leads here any more, so this row exists for the rows
        // already stored as Confirmed. Still no Confirmed → Scheduled — "withdrawing a confirmation" has no
        // clinical meaning (the slot is booked either way) and Reschedule *preserves* Confirmed (A-2).
        [AppointmentStatus.Confirmed] = new[]
        {
            AppointmentStatus.InProgress, AppointmentStatus.Completed,
            AppointmentStatus.Cancelled, AppointmentStatus.NoShow,
            AppointmentStatus.AwaitingClosure,
        },
        // A visit that has started cannot be un-started; it ends one of three ways, or its slot simply runs out.
        [AppointmentStatus.InProgress] = new[]
        {
            AppointmentStatus.Completed, AppointmentStatus.Cancelled, AppointmentStatus.NoShow,
            AppointmentStatus.AwaitingClosure,
        },
        // The presence question, still open. Its three exits are the three answers to it — there is no way back
        // to InProgress, because a slot that has ended cannot start again.
        [AppointmentStatus.AwaitingClosure] = new[]
        {
            AppointmentStatus.Completed, AppointmentStatus.Cancelled, AppointmentStatus.NoShow,
        },
        [AppointmentStatus.Completed] = new[] { AppointmentStatus.Cancelled },
        [AppointmentStatus.Cancelled] = new[] { AppointmentStatus.Scheduled },
        // Cancelled stays reachable from NoShow: `CancelRecurringSeriesCommand` voids a whole series and does
        // not skip missed occurrences, so removing it would make that command throw on rows it cancels today.
        // Completed is the very late patient who turns up after being marked absent (« finalement venu »).
        [AppointmentStatus.NoShow] = new[]
        {
            AppointmentStatus.Scheduled, AppointmentStatus.Cancelled, AppointmentStatus.Completed,
        },
    };

    /// <summary>The longest retard that can be recorded, in minutes.</summary>
    public const int MaxLateArrivalMinutes = 240;

    /// <summary>The statuses that may carry a retard — the patient is, or was, there. Every other status erases it.</summary>
    public static readonly IReadOnlyCollection<AppointmentStatus> LateArrivalStatuses = new[]
    {
        AppointmentStatus.InProgress, AppointmentStatus.AwaitingClosure, AppointmentStatus.Completed,
    };

    /// <summary>When a séance really ends: the booked end plus any retard. The booked slot itself never grows.</summary>
    public static DateTime ExpectedEnd(DateTime startUtc, TimeSpan duration, int? lateArrivalMinutes) =>
        startUtc + duration + TimeSpan.FromMinutes(lateArrivalMinutes ?? 0);

    /// <inheritdoc cref="ExpectedEnd(DateTime, TimeSpan, int?)"/>
    public DateTime ExpectedEndUtc => ExpectedEnd(AppointmentDateTime, Duration, LateArrivalMinutes);

    /// <summary>True once the séance has really ended — the one rule the progress job, the post-visit prompt and « À clôturer » share.</summary>
    public bool HasEndedBy(DateTime nowUtc) => ExpectedEndUtc <= nowUtc;

    /// <summary>
    /// The statuses this appointment may move to right now. Surfaced on <c>AppointmentDto</c> so the status
    /// control and the « Annuler » button derive their options and their <c>disabled</c> state from the domain
    /// instead of re-deriving a second, drifting copy client-side (AC-P1.6).
    /// </summary>
    public static IReadOnlyCollection<AppointmentStatus> NextStatusesFrom(AppointmentStatus current) =>
        AllowedTransitions.TryGetValue(current, out var allowed) ? allowed : Array.Empty<AppointmentStatus>();

    /// <summary>
    /// True when <paramref name="to"/> is reachable from <paramref name="from"/>. Re-assigning the current
    /// status counts as legal — a UI select can re-emit it, and the mutators treat it as a no-op.
    /// </summary>
    public static bool CanTransition(AppointmentStatus from, AppointmentStatus to) =>
        from == to || NextStatusesFrom(from).Contains(to);

    /// <summary>
    /// The statuses that state a fact about the <b>clock</b> rather than a decision anybody makes, and are
    /// therefore never offered as a choice: <c>AppointmentProgressJob</c> writes them, and so does the salle d'attente
    /// when it puts a patient whose slot has already ended back to wait (<see cref="WaitingStatus"/>) — the clock
    /// deciding again, not a person.
    /// <para>
    /// ⚠️ These stay in <see cref="AllowedTransitions"/> — the job itself asks
    /// <see cref="CanTransition"/> and <see cref="MarkAwaitingClosure"/> re-checks it, so removing the row would
    /// break the only writer. « May this happen at all? » and « may a <i>human</i> ask for it? » are two
    /// questions, and this is the second one's answer.
    /// </para>
    /// </summary>
    private static readonly AppointmentStatus[] JobWrittenStatuses = { AppointmentStatus.AwaitingClosure };

    /// <summary>
    /// True when <paramref name="status"/> is written by the progress job alone and must never be offered as a
    /// manual choice — see <see cref="JobWrittenStatuses"/>.
    /// </summary>
    public static bool IsJobWritten(AppointmentStatus status) => JobWrittenStatuses.Contains(status);

    /// <summary>
    /// The statuses a <b>human</b> may move this appointment to — <see cref="NextStatusesFrom"/> minus the
    /// job-written ones. <b>This is what <c>AppointmentDto.AllowedNextStatuses</c> carries</b>, because that
    /// field exists to drive the status control and the « Annuler » button.
    ///
    /// <para>
    /// ⚠️ Why this exists. `AllowedNextStatuses` was projected straight from <see cref="NextStatusesFrom"/> at
    /// **four** sites, so from `Scheduled`, `Confirmed` and `InProgress` the dropdown offered « Séance passée »
    /// — a claim that a slot has ended, which a human has no business asserting. The frontend had already
    /// decided against it in as many words (`MANUALLY_SETTABLE_STATUSES`, and the edit dialog's own ⚠️ note),
    /// but applied that filter only on the **fallback** branch taken when the server sends no list; the live
    /// branch returned the server's verbatim. Picking it then hit
    /// <c>UpdateAppointmentCommandHandler</c>'s transition <c>switch</c>, which had no arm for it and no
    /// <c>default</c> — so the request returned <b>HTTP 200 having changed nothing</b>, with an audit row
    /// recording zero changed fields. Measured in production 2026-09-11: two such requests, 11 seconds apart,
    /// on one appointment, neither erroring and neither moving it.
    /// </para>
    /// </summary>
    public static IReadOnlyCollection<AppointmentStatus> ManualNextStatusesFrom(AppointmentStatus current) =>
        NextStatusesFrom(current).Where(s => !IsJobWritten(s)).ToArray();

    /// <summary>French stage name, so a refusal names the statuses the way the user sees them.</summary>
    public static string FrenchLabel(AppointmentStatus status) => status switch
    {
        AppointmentStatus.Scheduled => "Planifié",
        AppointmentStatus.Confirmed => "Confirmé",
        AppointmentStatus.InProgress => "En cours",
        AppointmentStatus.Completed => "Terminé",
        AppointmentStatus.Cancelled => "Annulé",
        AppointmentStatus.NoShow => "Absent",
        AppointmentStatus.AwaitingClosure => "Séance passée",
        _ => status.ToString(),
    };

    /// <summary>
    /// Guard every mutator funnels through. Throws a French <see cref="InvalidOperationException"/> naming
    /// **both** statuses (AC-P1.2) — the old messages were English and named neither, so a refusal told the
    /// user nothing about what state their appointment was actually in.
    /// </summary>
    private void EnsureCanTransitionTo(AppointmentStatus target)
    {
        if (!CanTransition(Status, target))
        {
            throw new InvalidOperationException(
                $"Transition impossible : un rendez-vous « {FrenchLabel(Status)} » ne peut pas passer à « {FrenchLabel(target)} ».");
        }
    }

    private Appointment() { } // For EF Core

    public Appointment(
        Guid id,
        Guid clinicId,
        Guid? patientId,
        Guid? doctorId,
        DateTime appointmentDateTime,
        TimeSpan duration,
        string? doctorName = null,
        string? notes = null,
        Guid? recurringAppointmentId = null,
        Guid? procedureTypeId = null,
        int? procedureDurationMinutes = null,
        string? procedureColorHex = null,
        Guid? treatmentPlanItemId = null)
    {
        Id = id;
        ClinicId = clinicId;
        PatientId = patientId;
        DoctorId = doctorId;
        AppointmentDateTime = appointmentDateTime;
        Duration = duration;
        DoctorName = doctorName;
        Notes = notes;
        Status = AppointmentStatus.Scheduled;
        RecurringAppointmentId = recurringAppointmentId;
        ProcedureTypeId = procedureTypeId;
        ProcedureDurationMinutes = procedureDurationMinutes;
        ProcedureColorHex = procedureColorHex;
        TreatmentPlanItemId = treatmentPlanItemId;
        CreatedAt = DateTime.UtcNow;
    }

    // `Confirm()` is deleted with the transition that reached it — see the table's note on `Confirmed`. Nothing
    // can produce that status any more; a stored one still loads, still renders and still moves on.
    public void Start()
    {
        EnsureCanTransitionTo(AppointmentStatus.InProgress);
        if (Status == AppointmentStatus.InProgress)
        {
            return;
        }

        Status = AppointmentStatus.InProgress;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Record that the slot has ended with the presence still unanswered — « Séance passée ».
    /// <para>
    /// The counterpart to <see cref="Start"/> and, like it, written only by <c>AppointmentProgressJob</c>. It
    /// deliberately does <b>not</b> close the visit: leaving a slot is not evidence the patient came, so the
    /// three real answers stay human (or arrive via <see cref="MarkVisitCompleted"/> when a fiche is filed).
    /// </para>
    /// </summary>
    public void MarkAwaitingClosure()
    {
        EnsureCanTransitionTo(AppointmentStatus.AwaitingClosure);
        if (Status == AppointmentStatus.AwaitingClosure)
        {
            return;
        }

        Status = AppointmentStatus.AwaitingClosure;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Close the visit. Reachable from <c>Scheduled</c> and <c>Confirmed</c> as well as <c>InProgress</c>
    /// (AC-P1.1) — it previously demanded <c>InProgress</c>, which no UI ever sets, so « Terminé » chosen in
    /// the status control hit the command layer's no-op arm and returned HTTP 200 having changed nothing.
    /// </summary>
    public void Complete()
    {
        EnsureCanTransitionTo(AppointmentStatus.Completed);
        if (Status == AppointmentStatus.Completed)
        {
            return;
        }

        Status = AppointmentStatus.Completed;
        SettleChairTime();
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Records that the visit happened, because a fiche de soins or a medical document was filed against it.
    /// <para>
    /// Returns an <see cref="VisitCompletionOutcome"/> rather than throwing, and rather than the silent
    /// <c>return</c> it used to do (AC-P1.12). Both callers are **post-commit best-effort** helpers running
    /// after the fiche has already committed, inside a catch that only logs — so a throw here would jump over
    /// <c>CancelPostVisitReviewAsync</c> and leave the post-visit prompt nagging forever, trading a harmless
    /// no-op for a stuck loop. But the two "nothing happened" cases are **not** the same thing and must stop
    /// being collapsed into one:
    /// </para>
    /// <list type="bullet">
    /// <item><see cref="VisitCompletionOutcome.Completed"/> — the visit was open and is now closed.</item>
    /// <item><see cref="VisitCompletionOutcome.AlreadyCompleted"/> — idempotent. A second staff member filing a
    /// record is harmless, and the caller must still cancel the review and broadcast.</item>
    /// <item><see cref="VisitCompletionOutcome.Contradicted"/> — the appointment is <c>Cancelled</c> or
    /// <c>NoShow</c>, so a fiche has been filed against a visit the schedule says did not happen. That is a
    /// real inconsistency for someone to look at, not a no-op to swallow.</item>
    /// </list>
    /// </summary>
    public VisitCompletionOutcome MarkVisitCompleted()
    {
        if (Status == AppointmentStatus.Completed)
        {
            return VisitCompletionOutcome.AlreadyCompleted;
        }

        if (Status == AppointmentStatus.Cancelled || Status == AppointmentStatus.NoShow)
        {
            return VisitCompletionOutcome.Contradicted;
        }

        Status = AppointmentStatus.Completed;
        SettleChairTime();
        UpdatedAt = DateTime.UtcNow;
        return VisitCompletionOutcome.Completed;
    }

    /// <summary>
    /// Void the appointment. <b>Now reachable from <c>Completed</c> (AC-P1.5)</b>: a visit is auto-completed
    /// merely by saving its fiche, so a fiche saved against the wrong appointment used to leave that
    /// appointment permanently closed with no way to void it.
    /// </summary>
    public void Cancel(string? reason = null)
    {
        EnsureCanTransitionTo(AppointmentStatus.Cancelled);
        if (Status == AppointmentStatus.Cancelled)
        {
            return;
        }

        Status = AppointmentStatus.Cancelled;
        CancellationReason = reason;
        CancelledAt = DateTime.UtcNow;
        LateArrivalMinutes = null;
        // A cancellation made here leaves the salle d'attente: only the board's « Parti sans être vu » says the
        // patient left unseen (round 2, C3).
        LeftUnseenAtUtc = null;
        SettleChairTime();
        UpdatedAt = DateTime.UtcNow;
    }

    public void MarkAsNoShow()
    {
        EnsureCanTransitionTo(AppointmentStatus.NoShow);
        if (Status == AppointmentStatus.NoShow)
        {
            return;
        }

        // « Absent » for a patient reception had marked in the salle d'attente: he came and left unseen (round 2, C3)
        // — he used to vanish from the board with nothing said.
        LeftUnseenAtUtc = WaitingRoomLane == WaitingRoomLane.Waiting ? DateTime.UtcNow : null;
        Status = AppointmentStatus.NoShow;
        LateArrivalMinutes = null;
        SettleChairTime();
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Record — or clear, with null — how late the patient arrived. A fact about the visit: it never moves the
    /// booked slot, and only a status in <see cref="LateArrivalStatuses"/> may carry it.
    /// </summary>
    public void RecordLateArrival(int? minutes)
    {
        if (minutes is not null)
        {
            if (!LateArrivalStatuses.Contains(Status))
            {
                throw new InvalidOperationException(
                    $"Un retard ne se note que pour un patient venu : ce rendez-vous est « {FrenchLabel(Status)} ».");
            }

            if (minutes < 1 || minutes > MaxLateArrivalMinutes)
            {
                throw new InvalidOperationException(
                    $"Le retard doit être compris entre 1 et {MaxLateArrivalMinutes} minutes.");
            }
        }

        if (LateArrivalMinutes == minutes)
        {
            return;
        }

        LateArrivalMinutes = minutes;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Move the appointment to a new time.
    /// <para>
    /// <b>Preserves <c>Confirmed</c>, and <c>InProgress</c> on the same clinic day</b> — adjacent defect
    /// <b>A-2</b>: it force-set <c>Scheduled</c>, so moving a visit the patient had already confirmed silently
    /// discarded that confirmation. A visit « En cours » moved to <b>another day</b> has not started on that day,
    /// so it goes back to <c>Scheduled</c> (wave 4, H10). The caller says which, because only
    /// <c>ClinicClock</c> knows where a Tunisian day starts.
    /// </para>
    /// <para>
    /// <c>NoShow</c> is deliberately **not** preserved (AC-P1.9): rebooking a patient who missed their slot is
    /// exactly how a no-show is resolved, and carrying the absence onto the new date would mark them absent
    /// from a visit that has not happened yet.
    /// </para>
    /// <para>
    /// <c>Completed</c> moves and stays <c>Completed</c> (H1): the visit happened and its date was mistyped. It used
    /// to throw here, and the handler skipped the call to avoid the throw — so the edit returned 200 with the date
    /// unchanged. <c>Cancelled</c> still refuses: <see cref="Reactivate"/> is the only way to move one.
    /// </para>
    /// </summary>
    public void Reschedule(DateTime newDateTime, bool sameClinicDay)
    {
        if (Status == AppointmentStatus.Cancelled)
        {
            throw new InvalidOperationException(CancelledCannotMoveMessage);
        }

        // Compared to the minute: a form rebuilds the instant without its seconds, which is not a move.
        var moved = ToMinute(newDateTime) != ToMinute(AppointmentDateTime);
        AppointmentDateTime = newDateTime;
        if (moved)
        {
            // The time somebody just set on the agenda is the booking now.
            ForgetPlannedTime();
        }

        // Another day: what the salle d'attente knew was about today (round 2, C2). Left in place, the patient read
        // « en salle d'attente » — or « au fauteuil » — on tomorrow's board, timed from today's arrival.
        if (!sameClinicDay)
        {
            ClearPresence();
            IsWalkIn = false;
        }

        // `AwaitingClosure` joins NoShow for the same reason: both are statements about a slot that has passed,
        // and carrying either onto a new date would badge a visit that has not happened yet as one that has.
        if (Status is AppointmentStatus.NoShow or AppointmentStatus.AwaitingClosure
            || (Status == AppointmentStatus.InProgress && !sameClinicDay))
        {
            Status = AppointmentStatus.Scheduled;
        }

        // A retard is measured against the booked start, so it cannot outlive a move.
        if (moved || !LateArrivalStatuses.Contains(Status))
        {
            LateArrivalMinutes = null;
        }

        UpdatedAt = DateTime.UtcNow;
    }

    private static DateTime ToMinute(DateTime value) =>
        new(value.Ticks - value.Ticks % TimeSpan.TicksPerMinute, value.Kind);

    /// <summary>The refusal for moving a cancelled visit — shared by the domain and the edit handler.</summary>
    public const string CancelledCannotMoveMessage =
        "Un rendez-vous annulé ne peut pas être déplacé : repassez-le en « Planifié » pour changer sa date.";

    /// <summary>
    /// Un-cancel a cancelled appointment back to Scheduled at the given time. This is the explicit
    /// reactivation path — <see cref="Reschedule"/> deliberately forbids operating on a cancelled
    /// appointment, so a "reactivate and move" edit routes here instead.
    /// </summary>
    public void Reactivate(DateTime newDateTime)
    {
        if (Status != AppointmentStatus.Cancelled)
            throw new InvalidOperationException("Only a cancelled appointment can be reactivated");

        AppointmentDateTime = newDateTime;
        Status = AppointmentStatus.Scheduled;
        CancellationReason = null;
        CancelledAt = null;
        LateArrivalMinutes = null;
        // A visit brought back from « Annulé » is a booking again, not the presence it had before.
        ClearPresence();
        ForgetPlannedTime();
        UpdatedAt = DateTime.UtcNow;
    }

    public void UpdateNotes(string? notes)
    {
        Notes = notes;
        UpdatedAt = DateTime.UtcNow;
    }

    public void UpdateDoctorName(string? doctorName)
    {
        DoctorName = doctorName;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Move this appointment onto another patient's file — the merge of a calendar-imported duplicate, and its
    /// <b>only</b> caller (<c>calendar-import-duplicate-merge</c> AC-9).
    ///
    /// <para>⚠️ The row is <b>moved, not recreated</b>, which is the point: it keeps its
    /// <see cref="GoogleCalendarEventId"/>, and the import dedupes on that id clinic-wide. A fresh appointment plus
    /// a deleted one would take the event id out of the database, and the next sync — every 15 minutes — would
    /// re-import the event and recreate the very patient the merge had just removed.</para>
    ///
    /// <para>⚠️ No clinic argument and no overlap check: the caller has already established that both patients
    /// belong to one clinic, and an imported appointment carries no <see cref="DoctorId"/>, so the database's
    /// partial exclusion constraint (keyed on the practitioner) does not apply to it.</para>
    /// </summary>
    public void ReassignToPatient(Guid patientId)
    {
        PatientId = patientId;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>Assign (or clear) the practitioner this appointment is booked with.</summary>
    public void SetDoctorId(Guid? doctorId)
    {
        DoctorId = doctorId;
        UpdatedAt = DateTime.UtcNow;
    }

    public void UpdateDuration(TimeSpan duration)
    {
        if (duration <= TimeSpan.Zero)
            throw new ArgumentException("Duration must be greater than zero", nameof(duration));

        if (Duration != duration)
        {
            ForgetPlannedTime();
        }

        Duration = duration;
        UpdatedAt = DateTime.UtcNow;
    }

    public void SetGoogleCalendarEventId(string? eventId)
    {
        GoogleCalendarEventId = eventId;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Book a <b>single</b> act (or clear it with a null id) — the one-act path, unchanged for its callers.
    /// <para>
    /// Implemented on top of <see cref="SetProcedures"/> so the two can never disagree: leaving this writing only
    /// the scalars would let a one-act edit keep a stale three-act collection, and the collection is what the
    /// agenda and the devis read. The plan link is deliberately <b>preserved</b> — clearing the act does not mean
    /// the patient is no longer coming in for that step, and <see cref="SetTreatmentPlanItem"/> owns that decision.
    /// </para>
    /// </summary>
    public void SetProcedureType(
        Guid? procedureTypeId,
        int? procedureDurationMinutes,
        string? procedureColorHex,
        string? procedureName = null)
    {
        var keptLink = TreatmentPlanItemId;

        SetProcedures(procedureTypeId.HasValue
            ? new[]
            {
                // No agreed price: this is the one-act shorthand used by the recurring-series expansion and the
                // older integrations, none of which negotiates — so the catalogue tarif stands.
                new AppointmentProcedureInput(
                    procedureTypeId, procedureName, procedureDurationMinutes, procedureColorHex, null, keptLink),
            }
            : Array.Empty<AppointmentProcedureInput>());

        // SetProcedures derives the scalar from the rows; with no rows it clears it. Neither is what "the act was
        // cleared / replaced" should do to the devis link, so restore what the caller had.
        TreatmentPlanItemId = keptLink;
        // Clearing every act must not also erase the snapshot duration the caller passed for a one-act booking's
        // sake — but with no act there is nothing to snapshot, so the null-id branch legitimately clears all three.
        if (!procedureTypeId.HasValue)
        {
            ProcedureDurationMinutes = procedureDurationMinutes;
            ProcedureColorHex = procedureColorHex;
        }
    }

    /// <summary>
    /// Replace the whole list of acts booked into this séance, and **re-derive** the lead-act snapshot
    /// (<see cref="ProcedureTypeId"/> / <see cref="ProcedureDurationMinutes"/> / <see cref="ProcedureColorHex"/>)
    /// plus <see cref="TreatmentPlanItemId"/> from it.
    /// <para>
    /// Replace rather than add/remove: the picker in the booking dialog hands over the list the user is looking at,
    /// and a diffing API would need the caller to know each row's id — which for a brand-new booking it does not.
    /// The ids are regenerated on every save, and nothing on <see cref="AppointmentProcedure"/> is discovered
    /// server-side and worth preserving across one: no état, and no <b>performed</b> money — the fiche de soins is
    /// where an act carried out is recorded and priced.
    /// </para>
    /// <para>
    /// ⚠️ <b>It does carry <see cref="AppointmentProcedure.AgreedCost"/></b>, the price negotiated for this visit,
    /// which the caller therefore has to re-send on every edit. That is the tri-state on the wire doing its job:
    /// omitting <c>procedures</c> leaves the acts — and so the agreed prices — untouched, while sending the list
    /// means « these acts at these prices ». Sending the list <i>without</i> the prices is how a rescheduling
    /// would silently restore every act to its catalogue tarif.
    /// </para>
    /// </summary>
    public void SetProcedures(IEnumerable<AppointmentProcedureInput> procedures)
    {
        ArgumentNullException.ThrowIfNull(procedures);

        // Materialise and validate before mutating: a half-applied list would leave the séance with some of the
        // new acts and a lead-act snapshot describing one of the old ones.
        var rows = new List<AppointmentProcedure>();
        var seenProcedureIds = new HashSet<Guid>();
        var wholeActs = new HashSet<Guid>();
        var seenSteps = new HashSet<(Guid Item, Guid Step)>();
        var index = 0;
        foreach (var input in procedures)
        {
            // Same act twice in one séance is a mis-click, not a quantity: the fiche de soins is what records
            // « deux obturations », per tooth, with its own prices.
            //
            // ⚠️ Exempt when the row names a devis STEP, and that exemption is the whole point of steps:
            // « préparation » and « empreinte » are two steps of one bridge, so they resolve to the SAME
            // catalogue act — and booking them into one séance is the headline case. Keyed on the step below
            // instead, which is this row's real identity.
            if (input.ProcedureTypeId.HasValue
                && !input.TreatmentPlanItemStepId.HasValue
                && !seenProcedureIds.Add(input.ProcedureTypeId.Value))
            {
                throw new InvalidOperationException(
                    $"L'acte « {input.ProcedureName ?? input.ProcedureTypeId.ToString()} » est déjà présent dans ce rendez-vous.");
            }

            if (input.TreatmentPlanItemId is { } itemId)
            {
                var label = input.ProcedureName ?? "du devis";
                if (input.TreatmentPlanItemStepId is { } stepId)
                {
                    if (!seenSteps.Add((itemId, stepId)))
                    {
                        throw new InvalidOperationException(
                            "La même étape du devis ne peut pas être planifiée deux fois dans le même rendez-vous.");
                    }
                    // « tout le bridge » and « le scellement du bridge » in one séance contradict each other:
                    // the first says the act is finished here, the second that one step of it is.
                    if (wholeActs.Contains(itemId))
                    {
                        throw new InvalidOperationException(
                            $"L'acte « {label} » est planifié à la fois en entier et par étape dans ce rendez-vous.");
                    }
                }
                else
                {
                    if (!wholeActs.Add(itemId))
                    {
                        throw new InvalidOperationException(
                            "Le même acte du devis ne peut pas être planifié deux fois dans le même rendez-vous.");
                    }
                    if (seenSteps.Any(s => s.Item == itemId))
                    {
                        throw new InvalidOperationException(
                            $"L'acte « {label} » est planifié à la fois en entier et par étape dans ce rendez-vous.");
                    }
                }
            }

            rows.Add(new AppointmentProcedure(
                Guid.NewGuid(),
                Id,
                input.ProcedureTypeId,
                input.ProcedureName,
                input.DurationMinutes,
                input.ColorHex,
                input.AgreedCost,
                input.TreatmentPlanItemId,
                index++,
                input.TreatmentPlanItemStepId));
        }

        _procedures.Clear();
        _procedures.AddRange(rows);

        var lead = rows.FirstOrDefault();
        ProcedureTypeId = lead?.ProcedureTypeId;
        ProcedureDurationMinutes = lead?.DurationMinutes;
        ProcedureColorHex = lead?.ColorHex;
        TreatmentPlanItemId = rows.FirstOrDefault(r => r.TreatmentPlanItemId.HasValue)?.TreatmentPlanItemId;

        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Re-snapshot the name/colour of one catalog act everywhere it appears on this visit — the lead-act scalars
    /// **and** the matching child rows. <c>UpdateProcedureTypeCommand</c> used to call
    /// <see cref="SetProcedureType"/> for this, which now means "replace the whole séance with one act": renaming
    /// a procedure would have deleted the other acts of every appointment using it.
    /// </summary>
    public void RefreshProcedureSnapshot(Guid procedureTypeId, string? procedureName, string? colorHex)
    {
        var touched = false;

        foreach (var row in _procedures.Where(p => p.ProcedureTypeId == procedureTypeId))
        {
            row.RefreshSnapshot(procedureName, colorHex);
            touched = true;
        }

        if (ProcedureTypeId == procedureTypeId && !string.IsNullOrWhiteSpace(colorHex))
        {
            ProcedureColorHex = colorHex.Trim();
            touched = true;
        }

        if (touched)
        {
            UpdatedAt = DateTime.UtcNow;
        }
    }

    /// <summary>Link (or unlink) the treatment-plan step this appointment schedules.</summary>
    public void SetTreatmentPlanItem(Guid? treatmentPlanItemId)
    {
        TreatmentPlanItemId = treatmentPlanItemId;
        UpdatedAt = DateTime.UtcNow;
    }

    public bool IsUpcoming()
    {
        return AppointmentDateTime > DateTime.UtcNow &&
               (Status == AppointmentStatus.Scheduled || Status == AppointmentStatus.Confirmed);
    }

    // ---------------------------------------------------------------------------------------- salle d'attente

    /// <summary>
    /// When reception said the patient is in the salle d'attente (`salle-attente`) — null when nobody did, which
    /// is every visit of a cabinet that never uses the board, and every card moved on the board without anybody
    /// saying when he came (round 2, C8: an unknown time stays unknown rather than being stamped with the minute of
    /// the drag). <b>Everything the board changes is keyed on a presence time being set</b>, so a cabinet that never
    /// uses the board sees the job, the agenda and « À clôturer » behave exactly as before.
    /// </summary>
    public DateTime? ArrivedAtUtc { get; private set; }

    /// <summary>When the patient was called into the chair — « Patient suivant », « Faire entrer », or a drag.</summary>
    public DateTime? CalledInAtUtc { get; private set; }

    /// <summary>
    /// When the patient left the chair. Null while in it — and null, never invented, when nobody said: the job that
    /// closes yesterday's leftovers does not make up a time, and neither does a card dragged to « Terminé ».
    /// </summary>
    public DateTime? LeftChairAtUtc { get; private set; }

    /// <summary>
    /// Created at reception for a patient who walked in without a RDV. Such a visit has no slot to go back to, so
    /// it is the one card the board refuses to move to « À venir ».
    /// </summary>
    public bool IsWalkIn { get; private set; }

    /// <summary>
    /// When the patient left without being seen — the board's « Parti sans être vu », or « Absent » chosen for a
    /// patient who was sitting in the salle d'attente (round 2, C3). <b>This, and not the cancellation, is what puts
    /// a card under « Parti sans être vu »</b>: a visit cancelled from the agenda leaves the board, whether or not the
    /// patient had arrived — it used to read « Parti sans être vu » even for a visit already seen.
    /// </summary>
    public DateTime? LeftUnseenAtUtc { get; private set; }

    /// <summary>« Passer en premier » (round 2, E2) — when reception put this patient ahead of the queue.</summary>
    public DateTime? UrgentAtUtc { get; private set; }

    /// <summary>« Pas là » (round 2, E1) — when the patient was called and was not there. Cleared at his next call.</summary>
    public DateTime? CallSkippedAtUtc { get; private set; }

    /// <summary>
    /// The booked start, kept while the RDV shows the real chair time (round 2, Q1). Null while the RDV holds its
    /// booking — which is every RDV but a visit finished on the board with a known call and departure.
    /// </summary>
    public DateTime? PlannedStartUtc { get; private set; }

    /// <summary>The booked length, kept beside <see cref="PlannedStartUtc"/>.</summary>
    public TimeSpan? PlannedDuration { get; private set; }

    /// <summary>The motif a « Parti sans être vu » cancellation carries. Read for display, never branched on.</summary>
    public const string LeftWithoutBeingSeenReason = "Parti sans être vu";

    /// <summary>
    /// The shortest stay in the chair that makes the RDV take the real chair time (Q1). Anything shorter is two
    /// clicks, not a séance — see <see cref="SettleChairTime"/>.
    /// </summary>
    public static readonly TimeSpan ShortestRealChairTime = TimeSpan.FromMinutes(5);

    /// <summary>The refusal for moving a walk-in back to « À venir ».</summary>
    public const string WalkInHasNoSlotMessage =
        "Un patient venu sans rendez-vous n'a pas de créneau où revenir : utilisez « Annuler » ou « Parti sans être vu ».";

    /// <summary>The refusal for a board move on a slot that carries no patient.</summary>
    public const string NoPatientOnBoardMessage = "Un créneau sans patient n'a pas sa place dans la salle d'attente.";

    /// <summary>
    /// Where this visit sits on the board, derived from the status and the presence times — the <b>one</b> owner of
    /// that question, read by the board, the doctor's queue and the job's skip alike.
    ///
    /// <para>The status decides first for the three states that are answers (Completed, Cancelled, NoShow); the
    /// times decide among the open ones. That order is what lets a visit completed by its fiche, with nobody
    /// having touched the board, still show under « Terminé ».</para>
    /// </summary>
    public WaitingRoomLane WaitingRoomLane
    {
        get
        {
            if (PatientId is null || IsDisregarded)
            {
                return WaitingRoomLane.None;
            }

            return Status switch
            {
                AppointmentStatus.Cancelled or AppointmentStatus.NoShow =>
                    LeftUnseenAtUtc is null ? WaitingRoomLane.None : WaitingRoomLane.Left,
                AppointmentStatus.Completed => WaitingRoomLane.Done,
                _ => CalledInAtUtc is not null
                    ? (LeftChairAtUtc is not null ? WaitingRoomLane.Done : WaitingRoomLane.InChair)
                    : ArrivedAtUtc is not null ? WaitingRoomLane.Waiting : WaitingRoomLane.Upcoming,
            };
        }
    }

    /// <summary>
    /// A visit for a patient who walked in: booked at the minute he arrived, already in the salle d'attente.
    ///
    /// <para>⚠️ <b>Acknowledged as an overlap whenever it names a practitioner</b>: a walk-in takes no slot — he is
    /// seen when the chair frees up — so the double-booking constraint must not refuse him for sitting on top of a
    /// booked RDV, which is exactly the ordinary case.</para>
    /// </summary>
    public static Appointment WalkIn(Guid id, Guid clinicId, Guid patientId, Guid? doctorId, DateTime nowUtc, TimeSpan duration)
    {
        var appointment = new Appointment(id, clinicId, patientId, doctorId, ToMinute(nowUtc), duration)
        {
            IsWalkIn = true,
            ArrivedAtUtc = nowUtc,
        };

        if (doctorId.HasValue)
        {
            appointment.BookedWithOverlap = true;
        }

        return appointment;
    }

    /// <summary>
    /// « Le recevoir aujourd'hui » (round 2, C6): a patient who turns up today for a RDV booked on another day. The
    /// RDV itself moves to now and is marked arrived — never a second visit beside it, which is how he would come
    /// back on Thursday too. Like a walk-in it takes no slot, so it is an acknowledged overlap.
    /// </summary>
    public void ReceiveToday(DateTime nowUtc)
    {
        if (PatientId is null)
        {
            throw new InvalidOperationException(NoPatientOnBoardMessage);
        }

        if (Status is not (AppointmentStatus.Scheduled or AppointmentStatus.Confirmed))
        {
            throw new InvalidOperationException(
                $"Ce rendez-vous est « {FrenchLabel(Status)} » : il ne peut pas être avancé à aujourd'hui.");
        }

        AppointmentDateTime = ToMinute(nowUtc);
        ClearPresence();
        PlannedStartUtc = null;
        PlannedDuration = null;
        ArrivedAtUtc = nowUtc;
        LateArrivalMinutes = null;
        BookedWithOverlap = true;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Move this visit to <paramref name="target"/> on the board. Every lane reaches every other one (`salle-attente`
    /// D6, « all actions reversible ») with one refusal — a walk-in back to « À venir ». Returns false when the
    /// visit is already there.
    ///
    /// <para>⚠️ <b>Deliberately not routed through <see cref="AllowedTransitions"/></b>, and that table gains no
    /// edge: <see cref="ManualNextStatusesFrom"/> derives the status control from it, so an edge added for the board
    /// (« Terminé » → « En cours ») would be offered in every RDV window. The board's own guard is the caller's
    /// « today only » — a reversal undoes the day's presence, never a closed past visit — and nothing here touches a
    /// fiche, a note or a payment: only the status, the presence times and (Q1) the RDV's real time move.</para>
    ///
    /// <para>⚠️ <b>A move never invents a time it does not know</b> (round 2, C8). « Faire entrer » straight from
    /// « À venir » records the call and no arrival; a card dragged to « Terminé » from anywhere but the chair records
    /// no call and no departure. Those visits stay out of « Attente moyenne » and keep their booked RDV time.</para>
    /// </summary>
    public bool MoveInWaitingRoom(WaitingRoomLane target, DateTime nowUtc)
    {
        if (PatientId is null)
        {
            throw new InvalidOperationException(NoPatientOnBoardMessage);
        }

        if (target == WaitingRoomLane.None || !Enum.IsDefined(target))
        {
            throw new ArgumentOutOfRangeException(nameof(target), target, "Destination inconnue.");
        }

        if (WaitingRoomLane == target)
        {
            return false;
        }

        switch (target)
        {
            case WaitingRoomLane.Upcoming:
                if (IsWalkIn)
                {
                    throw new InvalidOperationException(WalkInHasNoSlotMessage);
                }

                ClearPresence();
                SetStatusFromWaitingRoom(AppointmentStatus.Scheduled);
                break;

            case WaitingRoomLane.Waiting:
                // He is here: back from the chair, or arriving. The arrival kept is the first one recorded.
                ArrivedAtUtc ??= nowUtc;
                CalledInAtUtc = null;
                LeftChairAtUtc = null;
                LeftUnseenAtUtc = null;
                LateArrivalMinutes = null;
                SetStatusFromWaitingRoom(WaitingStatus(nowUtc));
                break;

            case WaitingRoomLane.InChair:
                // Back from « Terminé » keeps the time he was called: re-opening a visit ended by mistake must not
                // make the chair time start again.
                CalledInAtUtc ??= nowUtc;
                LeftChairAtUtc = null;
                LeftUnseenAtUtc = null;
                CallSkippedAtUtc = null;
                SetStatusFromWaitingRoom(AppointmentStatus.InProgress);
                break;

            case WaitingRoomLane.Done:
                // Only a patient who was in the chair has a known end.
                if (CalledInAtUtc is not null)
                {
                    LeftChairAtUtc ??= nowUtc;
                }

                LeftUnseenAtUtc = null;
                SetStatusFromWaitingRoom(AppointmentStatus.Completed);
                break;

            case WaitingRoomLane.Left:
                CalledInAtUtc = null;
                LeftChairAtUtc = null;
                LeftUnseenAtUtc = nowUtc;
                SetStatusFromWaitingRoom(AppointmentStatus.Cancelled);
                CancellationReason = LeftWithoutBeingSeenReason;
                CancelledAt = nowUtc;
                break;
        }

        return true;
    }

    /// <summary>
    /// « Pas là » (round 2, E1): the patient was called and is not there — out at the pharmacy, on the phone. He goes
    /// back to the salle d'attente and <b>keeps his place</b> (his ready time is unchanged), tagged until his next
    /// call. A patient called straight from « À venir » has no recorded arrival, so he goes back there.
    /// </summary>
    public void SkipCall(DateTime nowUtc)
    {
        if (WaitingRoomLane != WaitingRoomLane.InChair)
        {
            throw new InvalidOperationException("Ce patient n'est pas au fauteuil.");
        }

        CalledInAtUtc = null;
        LeftChairAtUtc = null;
        CallSkippedAtUtc = nowUtc;
        LateArrivalMinutes = null;
        SetStatusFromWaitingRoom(WaitingStatus(nowUtc));
    }

    /// <summary>
    /// « Passer en premier » (round 2, E2) — or its undo with <paramref name="urgent"/> false. Only a patient in the
    /// salle d'attente has a place in a queue to jump. Returns whether anything changed.
    /// </summary>
    public bool SetUrgent(bool urgent, DateTime nowUtc)
    {
        if (WaitingRoomLane != WaitingRoomLane.Waiting)
        {
            throw new InvalidOperationException("Seul un patient en salle d'attente peut passer en premier.");
        }

        if (urgent == UrgentAtUtc.HasValue)
        {
            return false;
        }

        UrgentAtUtc = urgent ? nowUtc : null;
        UpdatedAt = DateTime.UtcNow;
        return true;
    }

    /// <summary>Everything a board action can change on this visit — what « Annuler » restores and compares.</summary>
    public WaitingRoomState CaptureWaitingRoomState() => new(
        WaitingRoomLane,
        ArrivedAtUtc,
        CalledInAtUtc,
        LeftChairAtUtc,
        LeftUnseenAtUtc,
        UrgentAtUtc,
        CallSkippedAtUtc,
        DoctorId,
        AppointmentDateTime,
        Duration,
        PlannedStartUtc,
        PlannedDuration,
        BookedWithOverlap);

    /// <summary>
    /// Put the board back exactly as a snapshot says — the « Annuler » of every board action. Validated as a
    /// coherent board state (the times agree with the lane and with each other), because the snapshot travels
    /// through the browser. The practitioner is the caller's business: only it knows the cabinet's dentists.
    /// </summary>
    public void RestoreWaitingRoom(WaitingRoomState state, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(state);
        if (PatientId is null)
        {
            throw new InvalidOperationException(NoPatientOnBoardMessage);
        }

        var coherent = state.Lane switch
        {
            WaitingRoomLane.Upcoming => !IsWalkIn && state.ArrivedAtUtc is null && state.CalledInAtUtc is null
                                        && state.LeftChairAtUtc is null && state.LeftUnseenAtUtc is null,
            WaitingRoomLane.Waiting => state.ArrivedAtUtc is not null && state.CalledInAtUtc is null
                                       && state.LeftChairAtUtc is null && state.LeftUnseenAtUtc is null,
            WaitingRoomLane.InChair => state.CalledInAtUtc is not null && state.LeftChairAtUtc is null
                                       && state.LeftUnseenAtUtc is null,
            WaitingRoomLane.Done => (state.LeftChairAtUtc is null || state.CalledInAtUtc is not null)
                                    && state.LeftUnseenAtUtc is null,
            WaitingRoomLane.Left => state.CalledInAtUtc is null && state.LeftChairAtUtc is null
                                    && state.LeftUnseenAtUtc is not null,
            _ => false,
        };

        var latest = nowUtc.AddMinutes(1);
        var ordered = (state.ArrivedAtUtc is null || state.CalledInAtUtc is null || state.ArrivedAtUtc <= state.CalledInAtUtc)
                      && (state.CalledInAtUtc is null || state.LeftChairAtUtc is null || state.CalledInAtUtc <= state.LeftChairAtUtc)
                      && new[] { state.ArrivedAtUtc, state.CalledInAtUtc, state.LeftChairAtUtc, state.LeftUnseenAtUtc, state.UrgentAtUtc, state.CallSkippedAtUtc }
                          .All(t => t is null || t <= latest)
                      && state.Duration > TimeSpan.Zero
                      && (state.PlannedDuration is null || state.PlannedDuration > TimeSpan.Zero)
                      && (state.PlannedStartUtc is null) == (state.PlannedDuration is null);

        if (!coherent || !ordered)
        {
            throw new InvalidOperationException("Cet état de la salle d'attente n'est pas cohérent.");
        }

        switch (state.Lane)
        {
            case WaitingRoomLane.Upcoming:
                SetStatusFromWaitingRoom(AppointmentStatus.Scheduled);
                break;
            case WaitingRoomLane.Waiting:
                // Judged on the booking the snapshot restores, not on the times this row holds right now.
                LateArrivalMinutes = null;
                SetStatusFromWaitingRoom(
                    BookedEndOf(state.PlannedStartUtc ?? state.AppointmentDateTime, state.PlannedDuration ?? state.Duration) <= nowUtc
                        ? AppointmentStatus.AwaitingClosure
                        : AppointmentStatus.Scheduled);
                break;
            case WaitingRoomLane.InChair:
                SetStatusFromWaitingRoom(AppointmentStatus.InProgress);
                break;
            case WaitingRoomLane.Done:
                SetStatusFromWaitingRoom(AppointmentStatus.Completed);
                break;
            case WaitingRoomLane.Left:
                SetStatusFromWaitingRoom(AppointmentStatus.Cancelled);
                CancellationReason = LeftWithoutBeingSeenReason;
                CancelledAt = state.LeftUnseenAtUtc;
                break;
        }

        // After the status write, which settles the RDV's time on its own rule: the snapshot is the truth here.
        ArrivedAtUtc = state.ArrivedAtUtc;
        CalledInAtUtc = state.CalledInAtUtc;
        LeftChairAtUtc = state.LeftChairAtUtc;
        LeftUnseenAtUtc = state.LeftUnseenAtUtc;
        UrgentAtUtc = state.UrgentAtUtc;
        CallSkippedAtUtc = state.CallSkippedAtUtc;
        AppointmentDateTime = state.AppointmentDateTime;
        Duration = state.Duration;
        PlannedStartUtc = state.PlannedStartUtc;
        PlannedDuration = state.PlannedDuration;
        BookedWithOverlap = state.BookedWithOverlap;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Record that a patient in the chair has left it — the fiche's « Terminer la séance », an encaissement, a
    /// « Terminé » chosen in the RDV window. Stamps the time only; the caller owns the status. Returns whether
    /// anything changed, so a caller that would otherwise skip its save knows it must not.
    /// </summary>
    public bool StampLeftChairIfOpen(DateTime nowUtc)
    {
        if (WaitingRoomLane != WaitingRoomLane.InChair)
        {
            return false;
        }

        LeftChairAtUtc = nowUtc;
        UpdatedAt = DateTime.UtcNow;
        return true;
    }

    /// <summary>
    /// End the chair of a patient who is in it, and close the visit (`salle-attente` S6: the payment proves he has
    /// left the chair). A no-op on any other lane.
    /// </summary>
    public bool EndChairIfOpen(DateTime nowUtc)
    {
        if (WaitingRoomLane != WaitingRoomLane.InChair)
        {
            return false;
        }

        LeftChairAtUtc = nowUtc;
        SetStatusFromWaitingRoom(AppointmentStatus.Completed);
        return true;
    }

    /// <summary>
    /// The status of a patient the board puts in the salle d'attente (« Arrivé », back from the chair, « Pas là »):
    /// « Prévu » while his booked slot is ahead or running, « Séance passée » once it has ended. Owner, 2026-12-07:
    /// a patient who came is « Séance passée » when his slot ends, like everyone else — the secretary who marked him
    /// arrived simply had no time to press « Terminer ». It used to be « Prévu » whatever the hour, so an « Arrivé »
    /// pressed after the slot moved a « Séance passée » back to « Prévu » until midnight. Judged on the BOOKED slot:
    /// a visit coming back from « Terminé » still holds the real chair time until the status write gives it back.
    /// </summary>
    private AppointmentStatus WaitingStatus(DateTime nowUtc) =>
        BookedEndOf(PlannedStartUtc ?? AppointmentDateTime, PlannedDuration ?? Duration) <= nowUtc
            ? AppointmentStatus.AwaitingClosure
            : AppointmentStatus.Scheduled;

    /// <summary>The end of a booked slot, with no retard — on the board the arrival time answers « en retard ».</summary>
    private static DateTime BookedEndOf(DateTime startUtc, TimeSpan duration) => ExpectedEnd(startUtc, duration, null);

    /// <summary>The board's presence facts, all forgotten — a RDV that has not happened yet.</summary>
    private void ClearPresence()
    {
        ArrivedAtUtc = null;
        CalledInAtUtc = null;
        LeftChairAtUtc = null;
        LeftUnseenAtUtc = null;
        UrgentAtUtc = null;
        CallSkippedAtUtc = null;
    }

    /// <summary>
    /// The board's status write. Leaving « Annulé » forgets its motif; a status that cannot carry a retard drops it
    /// (<see cref="LateArrivalStatuses"/> — the arrival time now answers « en retard de combien ? »).
    /// </summary>
    private void SetStatusFromWaitingRoom(AppointmentStatus status)
    {
        if (Status == AppointmentStatus.Cancelled && status != AppointmentStatus.Cancelled)
        {
            CancellationReason = null;
            CancelledAt = null;
        }

        Status = status;
        if (!LateArrivalStatuses.Contains(status))
        {
            LateArrivalMinutes = null;
        }

        SettleChairTime();
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// The RDV takes the real chair time once the visit is over (round 2, Q1): a visit called at 10:07 and finished
    /// at 10:21 reads 10:07–10:22 on the agenda, in Google and in the free-slot search, and its booking is kept in
    /// <see cref="PlannedStartUtc"/> for « prévu 10:00 ». Anything that re-opens the visit puts the booking back.
    ///
    /// <para><b>Only when both ends are known</b> — a call and a departure the board recorded. A visit completed by
    /// its fiche alone, or dragged to « Terminé » from the waiting room, keeps its booked time (C8).</para>
    ///
    /// <para>⚠️ <b>And only when he was in the chair for at least <see cref="ShortestRealChairTime"/></b> (owner,
    /// 2026-12-07). Under that the two clicks were bookkeeping — a card pushed through « Au fauteuil » to
    /// « Terminé » after the fact — not a séance: measured on prod, 7 s and 3 s, which cut a 09:00–10:00 RDV to
    /// 09:43–09:44 and a 10:00–11:00 one to 10:44–10:45. Such a visit keeps its booking.</para>
    ///
    /// <para>⚠️ <b>The real interval is an acknowledged overlap</b>, and that is load-bearing: a séance that started
    /// late overlaps the next booked RDV of the same dentist, and without it the double-booking constraint would
    /// refuse « Patient suivant » with a 409. It is never cleared when the booking comes back either — the visit
    /// happened today, and a reopened séance must not be refused because somebody booked the minutes it had freed.
    /// The agenda's own collision check still sees the row.</para>
    /// </summary>
    private void SettleChairTime()
    {
        if (Status == AppointmentStatus.Completed && CalledInAtUtc is { } called && LeftChairAtUtc is { } left
            && left - called >= ShortestRealChairTime)
        {
            if (PlannedStartUtc is null)
            {
                PlannedStartUtc = AppointmentDateTime;
                PlannedDuration = Duration;
            }

            var start = ToMinute(called);
            var end = CeilToMinute(left);
            AppointmentDateTime = start;
            Duration = end - start;
            BookedWithOverlap = true;
            return;
        }

        if (PlannedStartUtc is { } planned)
        {
            AppointmentDateTime = planned;
            Duration = PlannedDuration ?? Duration;
            PlannedStartUtc = null;
            PlannedDuration = null;
        }
    }

    /// <summary>The booking becomes whatever the agenda just set: a user's move or resize is the new plan.</summary>
    private void ForgetPlannedTime()
    {
        PlannedStartUtc = null;
        PlannedDuration = null;
    }

    private static DateTime CeilToMinute(DateTime value)
    {
        var floor = ToMinute(value);
        return floor == value ? floor : floor.AddMinutes(1);
    }
}

/// <summary>
/// One visit's board state at one instant (`salle-attente` round 2, C9) — what « Annuler » puts back, and what it
/// compares with the visit as it is now, so an undo never overwrites a move somebody made since.
/// </summary>
public sealed record WaitingRoomState(
    WaitingRoomLane Lane,
    DateTime? ArrivedAtUtc,
    DateTime? CalledInAtUtc,
    DateTime? LeftChairAtUtc,
    DateTime? LeftUnseenAtUtc,
    DateTime? UrgentAtUtc,
    DateTime? CallSkippedAtUtc,
    Guid? DoctorId,
    DateTime AppointmentDateTime,
    TimeSpan Duration,
    DateTime? PlannedStartUtc,
    TimeSpan? PlannedDuration,
    bool BookedWithOverlap)
{
    /// <summary>
    /// Same board state, to the millisecond — a time read back from PostgreSQL has lost its sub-microsecond ticks,
    /// and one that travelled through the browser as JSON may have lost more, so exact equality would refuse every
    /// undo. The status is deliberately not compared: the progress job may write « En cours » on a card nobody
    /// moved, and the lane is what the board shows.
    /// </summary>
    public bool SameAs(WaitingRoomState other)
    {
        ArgumentNullException.ThrowIfNull(other);
        return Lane == other.Lane
               && Near(ArrivedAtUtc, other.ArrivedAtUtc)
               && Near(CalledInAtUtc, other.CalledInAtUtc)
               && Near(LeftChairAtUtc, other.LeftChairAtUtc)
               && Near(LeftUnseenAtUtc, other.LeftUnseenAtUtc)
               && Near(UrgentAtUtc, other.UrgentAtUtc)
               && Near(CallSkippedAtUtc, other.CallSkippedAtUtc)
               && DoctorId == other.DoctorId
               && Near(AppointmentDateTime, other.AppointmentDateTime)
               && Duration == other.Duration
               && Near(PlannedStartUtc, other.PlannedStartUtc)
               && PlannedDuration == other.PlannedDuration;
    }

    private static bool Near(DateTime? a, DateTime? b) =>
        a is null || b is null ? a is null && b is null : Math.Abs((a.Value - b.Value).TotalMilliseconds) < 1;
}
