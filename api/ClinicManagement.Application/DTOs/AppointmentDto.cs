namespace ClinicManagement.Application.DTOs;

public class AppointmentDto
{
    public Guid Id { get; set; }
    public Guid ClinicId { get; set; }
    public Guid? PatientId { get; set; }
    public string? PatientName { get; set; }
    public Guid? DoctorId { get; set; }
    public string? DoctorName { get; set; }
    public DateTime AppointmentDateTime { get; set; }
    public TimeSpan Duration { get; set; }
    public string? Notes { get; set; }
    public string Status { get; set; } = string.Empty;

    /// <summary>
    /// The statuses a <b>human</b> may move this appointment to right now, from the domain's declared transition
    /// table (AC-P1.6). The status control offers exactly these, and « Annuler le rendez-vous » derives its
    /// <c>disabled</c> state from whether <c>Cancelled</c> is in the list — instead of the client re-deriving a
    /// second copy of the rules that could disagree with the server (and did: the button was disabled on a
    /// completed appointment, which is now a legal cancellation).
    /// <para>
    /// ⚠️ <c>Appointment.ManualNextStatusesFrom</c>, <b>never</b>
    /// <c>Appointment.NextStatusesFrom</c> — this list is read by a control a person clicks, so it
    /// excludes the job-written statuses. Projected straight from the transition table, it offered
    /// « Séance passée » from three of the seven statuses and the pick then failed silently. See that method.
    /// </para>
    /// </summary>
    public List<string> AllowedNextStatuses { get; set; } = new();
    /// <summary>
    /// The visit's <b>lead</b> act — the first of <see cref="Procedures"/>. Kept alongside the list because it is
    /// what paints the agenda card and what the fiche de soins proposes; a client that only cares about "what is
    /// this visit" still reads these three and needs no notion of a list.
    /// </summary>
    public Guid? ProcedureTypeId { get; set; }
    public string? ProcedureTypeName { get; set; }
    public string? ProcedureColorHex { get; set; }

    /// <summary>
    /// Every act booked into this séance, in the dentist's order. A visit is routinely several acts
    /// (« détartrage + deux obturations »), and before this existed the second one could only live in the notes.
    /// <para>
    /// Empty on a « créneau occupé » or a visit booked without an act — a real state, not a missing one. A
    /// one-act visit has exactly one entry, and it agrees with the three lead-act fields above.
    /// </para>
    /// </summary>
    public List<AppointmentProcedureDto> Procedures { get; set; } = new();

    /// <summary>
    /// The treatment-plan step this appointment schedules, if any — the <b>first</b> linked one when a séance
    /// groups several devis acts. Each act's own link is on its <see cref="AppointmentProcedureDto"/>.
    /// </summary>
    public Guid? TreatmentPlanItemId { get; set; }

    /// <summary>
    /// The note d'honoraires raised against this visit, if any — the read side of <c>Invoice.AppointmentId</c>
    /// (AC-P6.13). Null means the visit is not billed yet, which is what the « Facturer » action keys off.
    /// <para>
    /// A <b>cancelled</b> invoice does not count as billing the visit: it would show « Facturé » with no money
    /// behind it and hide the action needed to raise a replacement. Same rule the plan and fiche links apply.
    /// </para>
    /// </summary>
    public Guid? InvoiceId { get; set; }

    /// <summary>The billing invoice's number, or null while it is still a draft (a draft consumes no number).</summary>
    public string? InvoiceNumber { get; set; }

    /// <summary>« Retard » — minutes the patient arrived after the booked start; null when nobody recorded one.</summary>
    public int? LateArrivalMinutes { get; set; }

    /// <summary>
    /// The visit on the « Salle d'attente » board (`salle-attente`): its lane and its three presence times. Filled
    /// at all four sites that build this DTO through <c>AppointmentWaitingRoomMapping.ToWaitingRoomDto</c> —
    /// <c>AppointmentDtoWaitingRoomCoverageTests</c> fails on a fifth that forgets it.
    /// </summary>
    public AppointmentWaitingRoomDto? WaitingRoom { get; set; }

    /// <summary>
    /// The bons de prothèse whose « RDV de pose » is this visit (<c>lab-order-fitting-booking</c>) — what lets the
    /// appointment say « Prothèse : couronne · 46 ». Filled at every build site by <c>AppointmentLabOrderLinks</c>.
    /// </summary>
    public List<AppointmentLabOrderDto> LabOrders { get; set; } = new();

    public DateTime CreatedAt { get; set; }

    /// <summary>
    /// Optimistic-concurrency token (PostgreSQL <c>xmin</c>). Send it back on the matching update command so
    /// the save is checked against the copy the user actually edited; a peer's change in between then yields
    /// a 409 instead of a silent overwrite.
    /// </summary>
    public uint Version { get; set; }

    /// <summary>
    /// True when this appointment is reflected in Google Calendar (derived from
    /// <c>GoogleCalendarEventId != null</c>). Drives the "non synchronisé" badge + manual push in
    /// Local offline UX (US-3). Additive — Cloud consumers ignore it.
    /// </summary>
    public bool IsSyncedToGoogle { get; set; }
}

/// <summary>One act booked into a séance — the read side of <c>AppointmentProcedure</c>.</summary>
public class AppointmentProcedureDto
{
    public Guid Id { get; set; }

    /// <summary>The catalog act, or null once that procedure has been retired (the name still stands).</summary>
    public Guid? ProcedureTypeId { get; set; }

    /// <summary>Live catalog name when the link still resolves, else the snapshot taken at booking.</summary>
    public string? Name { get; set; }

    public int? DurationMinutes { get; set; }
    public string? ColorHex { get; set; }

    /// <summary>The devis act this line carries out, if any — how a grouped séance reports each of its steps.</summary>
    public Guid? TreatmentPlanItemId { get; set; }

    /// <summary>
    /// Which step of that devis act this séance carries out, when the act is done over several — « la
    /// préparation », « le scellement ». Null for an act done in one sitting.
    /// <para>
    /// The <b>id only</b>, deliberately not the label: the surfaces that show a step (the booking dialog, the
    /// devis workspace, « Traitements en cours ») all hold the plan already, so a label here would be a second
    /// copy of a string the client can resolve — and one that would need a batched read on every agenda page to
    /// serve a screen that does not display it.
    /// </para>
    /// </summary>
    public Guid? TreatmentPlanItemStepId { get; set; }

    /// <summary>
    /// The price agreed for this act at this visit (a forfait), or null when none was negotiated and the
    /// catalogue tarif stands. This is what the fiche de soins prices the act at, so it has to be on the read
    /// as well as the write: without it the edit dialog would reopen a negotiated visit at its catalogue prices
    /// and re-save them.
    /// </summary>
    public decimal? AgreedCost { get; set; }

    public int SequenceNumber { get; set; }
}

/// <summary>Where a visit sits on the salle d'attente board, and the times it got there.</summary>
/// <summary>One bon de prothèse to be fitted at a visit.</summary>
public class AppointmentLabOrderDto
{
    public Guid Id { get; set; }
    public string WorkDescription { get; set; } = string.Empty;
    public int? ToothNumber { get; set; }

    /// <summary><c>LabOrderStatus</c>'s member name.</summary>
    public string Status { get; set; } = string.Empty;

    /// <summary>Round-tripped by « Marquer posé ».</summary>
    public uint Version { get; set; }
}

public class AppointmentWaitingRoomDto
{
    /// <summary><c>None</c> · <c>Upcoming</c> · <c>Waiting</c> · <c>InChair</c> · <c>Done</c> · <c>Left</c>.</summary>
    public string Lane { get; set; } = string.Empty;
    public DateTime? ArrivedAtUtc { get; set; }
    public DateTime? CalledInAtUtc { get; set; }
    public DateTime? LeftChairAtUtc { get; set; }
    public bool IsWalkIn { get; set; }

    /// <summary>
    /// The booked start while the RDV shows the real chair time (round 2, Q1) — the agenda prints « prévu 10:00 ».
    /// Null when the RDV holds its booking.
    /// </summary>
    public DateTime? PlannedStartUtc { get; set; }
    public int? PlannedDurationMinutes { get; set; }
}
