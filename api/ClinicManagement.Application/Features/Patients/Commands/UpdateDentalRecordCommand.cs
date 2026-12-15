using ClinicManagement.Application.Common;
using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Application.Features.Invoices;
using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using System.Text.Json.Serialization;

namespace ClinicManagement.Application.Features.Patients.Commands;

public class UpdateDentalRecordCommand : IRequest<Result<DentalRecordDto>>
{
    /// <summary>
    /// The <c>Version</c> the client read. Round-tripped so the save is validated against the copy the user
    /// actually edited rather than the one the handler just loaded. Omit (0) to skip the check — the seam
    /// server-internal writers use; see <c>IUnitOfWork.SetExpectedVersion</c>.
    /// </summary>
    public uint Version { get; set; }

    public Guid Id { get; set; }
    public Guid PatientId { get; set; }
    public DateTime InterventionDate { get; set; }

    /// <summary>
    /// Set to go ahead with an edit the note d'honoraires would otherwise refuse: the note is voided, cancelled
    /// and replaced by one describing the corrected séance. Null means the ordinary save, which is still refused.
    ///
    /// <para>Opt-in on purpose — retiring a numbered document is never something a routine re-save should do by
    /// itself. The text ends up on the cancellation and on every voided payment, so it has to say something.</para>
    /// </summary>
    public string? CorrectionReason { get; set; }

    /// <summary>Ties a libre saved with « Aucun » to its visit. Null means unchanged; a linked record keeps its visit.</summary>
    public Guid? AppointmentId { get; set; }
    public decimal AmountPaid { get; set; }

    /// <summary>
    /// How <see cref="AmountPaid"/> was settled — <c>Cash</c>/<c>Cheque</c>/<c>Card</c>/<c>Transfer</c>. Omit for
    /// cash, which is what every fiche written before this field existed recorded. The three cheque parts are
    /// refused on any other method by <c>ChequeDetails.For</c>, the same single guard both payment ledgers use.
    /// </summary>
    public string? PaymentMethod { get; set; }

    /// <inheritdoc cref="PaymentMethod"/>
    public string? ChequeNumber { get; set; }

    /// <inheritdoc cref="PaymentMethod"/>
    public string? ChequeBankName { get; set; }

    /// <inheritdoc cref="PaymentMethod"/>
    public DateTime? ChequeDueDate { get; set; }

    public bool IsAdultTeeth { get; set; }
    public List<DentalActInput> Acts { get; set; } = new();
    public List<string> Notes { get; set; } = new();
    public List<string> ImportantNotes { get; set; } = new();
    /// <summary>
    /// What the patient handed over towards the <b>treatment</b> this séance carries out — the cumulative figure
    /// for this séance, not an increment. Requires <see cref="TreatmentPlanId"/>.
    ///
    /// <para>
    /// ⚠️ <b>A second money field, and it must never be folded into <see cref="AmountPaid"/>.</b> They settle two
    /// different things: « Payé » covers this séance's own acts and produces a note d'honoraires, while this draws
    /// down a multi-séance act priced <i>once</i> on its devis and produces an échéance payment. A devis act sits
    /// on the fiche at 0 by rule, so putting its money through « Payé » would either be refused (the payment may
    /// not exceed the séance's total) or, if the 0 were overtyped, raise a second claim for work the treatment
    /// already prices. See <c>DentalRecordTreatmentCollection</c>.
    /// </para>
    /// <para>
    /// ⚠️ Collecting on a treatment that has no devis number <b>issues one</b> — see
    /// <c>CollectOnTreatmentCommand</c>. That spends a gapless number, so the UI must say so before saving.
    /// </para>
    /// </summary>
    public decimal AmountCollectedOnPlan { get; set; }

    /// <summary>Optional treatment plan whose step this record completes (required when <see cref="TreatmentPlanItemId"/> is set).</summary>
    public Guid? TreatmentPlanId { get; set; }
    /// <summary>Optional plan step this record carries out — marked "réalisé" and linked to this record on save.</summary>
    public Guid? TreatmentPlanItemId { get; set; }

    /// <summary>
    /// Which <b>step</b> of that devis act this fiche carries out — « le scellement ». Null when the act is
    /// done in one séance, which is the ordinary case and every fiche written before steps existed.
    /// <para>
    /// ⚠️ Supplying it is what lets one devis line be evidenced by several fiches:
    /// <c>TreatmentPlanItem.MarkDone</c> refuses a second, different record, so without a step the second
    /// séance of a bridge is refused outright. Omitting it on a stepped act is still safe — the act-level
    /// path advances that act's next pending step.
    /// </para>
    /// </summary>
    public Guid? TreatmentPlanItemStepId { get; set; }

    /// <summary>
    /// The séance's OTHER acts of the same devis, each closed by this fiche too (C4). A visit booked with two
    /// devis acts used to close act 1 only — see <see cref="FicheExtraPlanActs"/>.
    /// </summary>
    public List<FichePlanItemLink> AdditionalTreatmentPlanItems { get; set; } = new();

    /// <summary>
    /// Acts of THIS séance the dentist is putting on the devis — the devis grows by their fee and the acts are
    /// then recorded at 0, in this one transaction. See <see cref="FichePlanActAdditions"/> for why it is here
    /// and not a second call from the browser.
    /// </summary>
    public List<FichePlanActAddition> PlanActAdditions { get; set; } = new();

    /// <summary>
    /// What was prescribed at this séance. Creates the ordonnance, or updates the one this fiche already
    /// issued — <b>inside this save's transaction</b>, and never deleting it. See
    /// <see cref="Documents.FicheOrdonnanceEmitter"/>.
    /// <para>
    /// ⚠️ Tri-state. <b>Absent</b> means « unchanged » — the document is not even looked up, which is what
    /// keeps every caller predating prescriptions clear of it. <b>Present and empty</b> means « nothing
    /// prescribed at this séance », and an ordonnance already issued still survives it. The fiche modal always
    /// sends it, like <c>Acts</c>: a field a routine re-save forgets is how this product has lost data before.
    /// </para>
    /// </summary>
    public PrescriptionInput? Prescription { get; set; }

    /// <summary>
    /// « Terminer la séance » — the visit becomes « Terminé » now. Absent (false), the clock decides; see
    /// <see cref="FicheVisitCompletion"/>. An update used to leave the visit alone entirely, which was right only
    /// while its first save had already completed it.
    /// </summary>
    public bool FinishSeance { get; set; }

    /// <summary>
    /// Which practitioner performed the séance — a correction (cabinet de groupe A2). ⚠️ Tri-state: <b>absent</b>
    /// leaves the attribution as it is (« Terminer la séance », the continuation and every older caller omit
    /// it); <b>present</b> re-resolves it like the create path (this id › the visit's dentist › the caller). A
    /// change re-issues the fiche's own ordonnances and moves its note's attribution.
    /// </summary>
    public Guid? DoctorId
    {
        get => _doctorId;
        set { _doctorId = value; DoctorIdSpecified = true; }
    }

    private Guid? _doctorId;

    /// <summary>Was <see cref="DoctorId"/> in the payload? Not on the wire in either direction.</summary>
    [JsonIgnore] public bool DoctorIdSpecified { get; private set; }

    /// <summary>
    /// « Fiche » or « Libre », and null means unchanged — every older caller omits it. « Fiche » on a saisie libre
    /// is « Compléter en fiche »; « Libre » on a fiche is refused (it would drop the acts).
    /// </summary>
    public string? Kind { get; set; }
}

public class UpdateDentalRecordCommandHandler : IRequestHandler<UpdateDentalRecordCommand, Result<DentalRecordDto>>
{
    private readonly IDentalRecordRepository _dentalRecordRepository;
    private readonly IPatientRepository _patientRepository;
    private readonly IToothStateRepository _toothStateRepository;
    private readonly ITreatmentPlanRepository _treatmentPlanRepository;
    private readonly IProcedureTypeRepository _procedureTypeRepository;
    // Read only to answer « which steps did this séance carry out? » — see DentalRecordLinker.
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IInvoiceRepository _invoiceRepository;
    private readonly ICreditNoteRepository _creditNoteRepository;
    // Read only to compose the séance's ordonnance — see FicheOrdonnanceEmitter.
    private readonly IMedicalDocumentRepository _documentRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IDoctorRepository _doctorRepository;
    private readonly IClinicContext _clinicContext;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IStockConsumptionService _stockConsumption;
    // Closing the visit when the séance is over — see FicheVisitCompletion.
    private readonly INotificationGenerator _notificationGenerator;
    private readonly IRealtimeNotifier _realtimeNotifier;
    private readonly ISender _sender;
    private readonly ILogger<UpdateDentalRecordCommandHandler> _logger;
    private readonly IDocumentPdfQueue? _pdfQueue;

    public UpdateDentalRecordCommandHandler(
        IDentalRecordRepository dentalRecordRepository,
        IPatientRepository patientRepository,
        IToothStateRepository toothStateRepository,
        ITreatmentPlanRepository treatmentPlanRepository,
        IProcedureTypeRepository procedureTypeRepository,
        IAppointmentRepository appointmentRepository,
        IInvoiceRepository invoiceRepository,
        ICreditNoteRepository creditNoteRepository,
        IMedicalDocumentRepository documentRepository,
        IClinicRepository clinicRepository,
        IDoctorRepository doctorRepository,
        IClinicContext clinicContext,
        ICurrentClinicResolver clinicResolver,
        IUnitOfWork unitOfWork,
        IStockConsumptionService stockConsumption,
        INotificationGenerator notificationGenerator,
        IRealtimeNotifier realtimeNotifier,
        ISender sender,
        ILogger<UpdateDentalRecordCommandHandler> logger,
        IDocumentPdfQueue? pdfQueue = null)
    {
        _pdfQueue = pdfQueue;
        _dentalRecordRepository = dentalRecordRepository;
        _patientRepository = patientRepository;
        _toothStateRepository = toothStateRepository;
        _treatmentPlanRepository = treatmentPlanRepository;
        _procedureTypeRepository = procedureTypeRepository;
        _appointmentRepository = appointmentRepository;
        _invoiceRepository = invoiceRepository;
        _creditNoteRepository = creditNoteRepository;
        _documentRepository = documentRepository;
        _clinicRepository = clinicRepository;
        _doctorRepository = doctorRepository;
        _clinicContext = clinicContext;
        _clinicResolver = clinicResolver;
        _unitOfWork = unitOfWork;
        _stockConsumption = stockConsumption;
        _notificationGenerator = notificationGenerator;
        _realtimeNotifier = realtimeNotifier;
        _sender = sender;
        _logger = logger;
    }

    public async Task<Result<DentalRecordDto>> Handle(UpdateDentalRecordCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var requestedKind = SaisieLibreRules.ParseKind(request.Kind);
            if (requestedKind.IsFailure)
            {
                return Result<DentalRecordDto>.Failure(requestedKind.Error!, requestedKind.Code);
            }

            // The kind decides whether acts are required, so the « au moins un acte » rule waits for the stored
            // record — except when the caller said « Fiche », where it can answer at once.
            if (requestedKind.Value == DentalRecordKind.Fiche && request.Acts.Count == 0)
            {
                return Result<DentalRecordDto>.Failure("Au moins un acte est requis.");
            }

            var clinicResult = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinicResult.IsFailure)
            {
                return Result<DentalRecordDto>.Failure(clinicResult.Error ?? "Unable to resolve current clinic");
            }

            var dentalRecord = await _dentalRecordRepository.GetByIdAsync(request.Id, cancellationToken);
            if (dentalRecord == null || dentalRecord.PatientId != request.PatientId)
            {
                return Result<DentalRecordDto>.Failure("Acte dentaire introuvable.");
            }

            var patient = await _patientRepository.GetByIdAsync(dentalRecord.PatientId, cancellationToken);
            if (patient == null || patient.ClinicId != clinicResult.Value)
            {
                return Result<DentalRecordDto>.Failure("Acte dentaire introuvable.");
            }

            // A colleague's save since this form was opened answers « Recharger » before any refusal it caused.
            if (request.Version != 0 && request.Version != dentalRecord.Version)
            {
                throw new ConflictException(ErrorMessages.Conflict);
            }

            var storedKind = dentalRecord.Kind;
            var targetKind = requestedKind.Value ?? storedKind;
            if (storedKind == DentalRecordKind.Fiche && targetKind == DentalRecordKind.Libre)
            {
                return Result<DentalRecordDto>.Failure(
                    "Une fiche de soins ne peut pas redevenir une saisie libre : ses actes seraient perdus.",
                    SaisieLibreRules.FicheCannotBecomeLibreCode);
            }

            if (targetKind == DentalRecordKind.Libre)
            {
                var libre = SaisieLibreRules.Check(
                    request.Acts.Count,
                    carriesPrescription: request.Prescription is not null,
                    carriesPlanAct: request.TreatmentPlanItemId is not null
                        || request.TreatmentPlanItemStepId is not null
                        || request.AdditionalTreatmentPlanItems.Count > 0
                        || request.PlanActAdditions.Count > 0,
                    request.AmountPaid,
                    request.AmountCollectedOnPlan,
                    request.TreatmentPlanId);
                if (libre.IsFailure)
                {
                    return Result<DentalRecordDto>.FailureFrom(libre);
                }
            }
            else if (request.Acts.Count == 0)
            {
                return Result<DentalRecordDto>.Failure("Au moins un acte est requis.");
            }

            Guid? attachVisit = null;
            if (request.AppointmentId is { } askedVisit && askedVisit != dentalRecord.AppointmentId)
            {
                if (dentalRecord.AppointmentId is not null)
                {
                    return Result<DentalRecordDto>.Failure(
                        "Cette séance est déjà liée à un autre rendez-vous.", SaisieLibreRules.VisitAlreadyLinkedCode);
                }

                var visit = SaisieLibreRules.CheckVisit(
                    await _appointmentRepository.GetByIdAsync(askedVisit, cancellationToken),
                    dentalRecord.PatientId, clinicResult.Value);
                if (visit.IsFailure)
                {
                    return Result<DentalRecordDto>.FailureFrom(visit);
                }
                attachVisit = askedVisit;
            }

            var parsed = DentalRecordActParser.Parse(request.Acts);
            if (parsed.IsFailure)
            {
                return Result<DentalRecordDto>.Failure(parsed.Error!);
            }

            // « Un acte porté par un devis est à 0 », imposed here rather than trusted from the client — the same
            // rule `PriceForPlanLinkedAct` already imposes when the séance is booked. Overtyping that 0 on the
            // fiche is what raised a note d'honoraires for work the treatment already prices.
            // The continuation's first séance: its own note represents the devis and bills this act.
            var ownNoteRepresentsThePlan = request.TreatmentPlanId is { } namedPlan
                && (await _invoiceRepository.GetByDentalRecordAsync(clinicResult.Value, dentalRecord.Id, cancellationToken))
                    .Any(n => n.TreatmentPlanId == namedPlan && PlanBillingRules.RepresentsItsPlan(n.Status));
            var imposed = await PlanCarriedActPricing.ImposeAsync(
                _treatmentPlanRepository, parsed.Value!, request.TreatmentPlanId, request.TreatmentPlanItemId,
                clinicResult.Value, _logger, cancellationToken, ownNoteRepresentsThePlan,
                _invoiceRepository, dentalRecord.Id);
            // ⚠️ The refusal is read, not just the acts: a fiche claiming a devis act it does not hold makes the
            // devis mark the WRONG act done. See `PlanCarriedAct.NamesAnActTheFicheDoesNotHold`.
            if (imposed.Refusal is not null)
            {
                return Result<DentalRecordDto>.Failure(
                    imposed.Refusal, PlanCarriedActPricing.ActNotOnTheFicheCode);
            }
            var extraActs = await FicheExtraPlanActs.ResolveAsync(
                _treatmentPlanRepository, imposed.Acts, request.TreatmentPlanId, request.TreatmentPlanItemId,
                request.AdditionalTreatmentPlanItems, dentalRecord.Id, clinicResult.Value, cancellationToken);

            /*
             * « Ajouter au devis » — an act of THIS séance joining the treatment it is being carried out for.
             *
             * ⚠️ AFTER `ResolveAsync`, and that order is what makes a re-save a no-op: an addition is applied
             * only to an act index nothing has claimed, and the line a previous save created is linked to this
             * fiche, so `ResolveAsync` claims it. See `FichePlanActAdditions`.
             */
            var additions = await FichePlanActAdditions.ApplyAsync(
                _treatmentPlanRepository, _invoiceRepository, _procedureTypeRepository, extraActs.Acts,
                request.TreatmentPlanId, request.TreatmentPlanItemId, request.PlanActAdditions,
                extraActs.Extras, clinicResult.Value, _logger, cancellationToken);
            if (additions.Refusal is not null)
            {
                return Result<DentalRecordDto>.Failure(
                    additions.Refusal, FichePlanActAdditions.RefusalCode);
            }
            var acts = additions.Acts;
            // The devis acts this fiche closes: the ones it was already carrying out, plus the ones it just put
            // on the devis. One list from here on, so a later reader cannot consult only half of them.
            var planExtras = extraActs.Extras.Concat(additions.Added).ToList();

            // AC-P4.10 on the EDIT path: consume only what this edit ADDS. A fiche is re-saved routinely (a
            // corrected note, one more tooth), and consuming the whole list again each time would draw stock for
            // materials already used — strictly worse than the under-consumption it replaces. Acts are counted
            // per procedure because SetActs regenerates act ids, so a before/after diff by id is impossible;
            // counting occurrences also keeps "two composites" meaning two capsules.
            var consumedBefore = CountByProcedure(dentalRecord.Acts.Select(a => a.ProcedureTypeId));

            // What the fiche's acts bill AS STORED, read before the edit is applied. Compared with the same
            // thing afterwards by `DentalRecordBillingGuard.Check`, which is how « les actes d'une fiche
            // facturée ne changent pas » stops being a statement only about the total. Cheap and unconditional:
            // the guard below runs only for a billed fiche, but this has to be taken before `SetActs`.
            var actsBefore = DentalRecordInvoiceLines.For(dentalRecord);

            if (!Enum.TryParse<PaymentMethod>(request.PaymentMethod ?? nameof(PaymentMethod.Cash), ignoreCase: true, out var method))
            {
                return Result<DentalRecordDto>.Failure("Mode de paiement invalide.");
            }

            // Read BEFORE the update overwrites it: moving a séance's date has to carry its money along, and
            // afterwards there is nothing left to compare against.
            var previousDate = dentalRecord.InterventionDate;
            var amountPaidBefore = dentalRecord.AmountPaid;

            dentalRecord.Update(request.InterventionDate, request.AmountPaid, request.Notes, request.ImportantNotes);
            if (attachVisit is { } visitId)
            {
                dentalRecord.AttachToVisit(visitId);
            }
            if (targetKind == DentalRecordKind.Libre)
            {
                // Nothing to set: a libre has no act, and `Update` already moved its total with the amount.
            }
            else if (storedKind == DentalRecordKind.Libre)
            {
                // « Compléter en fiche » — same row, same links, now with acts.
                dentalRecord.CompleteAsFiche(acts);
            }
            else
            {
                dentalRecord.SetActs(acts);
            }
            // Null stays null — « non renseigné », which every read takes as cash. Storing an explicit `Cash` for a
            // request that named no method would make a historical row and a deliberately-cash one indistinguishable.
            dentalRecord.SetPayment(
                request.PaymentMethod is null ? null : method,
                request.ChequeNumber, request.ChequeBankName, request.ChequeDueDate);

            // Cabinet de groupe A2 — the dentist is corrected only when the save names one (tri-state).
            var doctorBefore = dentalRecord.DoctorId;
            if (request.DoctorIdSpecified)
            {
                // A correction never un-attributes: a stale or foreign id that resolves to nobody keeps the dentist.
                dentalRecord.SetDoctor(await FichePractitioner.ResolveAsync(
                    request.DoctorId, dentalRecord.AppointmentId, clinicResult.Value, _clinicContext.GetUserId(),
                    _doctorRepository, _appointmentRepository, cancellationToken) ?? doctorBefore);
            }
            var doctorChanged = dentalRecord.DoctorId != doctorBefore;

            // The séance's own arithmetic, checked whether or not a note bills it — the guard below runs only when
            // one does, so on an unbilled fiche this was the gap that let « payé » exceed the acts.
            var withinCost = DentalRecordBillingGuard.CheckPaymentWithinCost(dentalRecord.Cost, request.AmountPaid);
            if (withinCost.IsFailure)
            {
                return Result<DentalRecordDto>.FailureFrom(withinCost);
            }

            // ── The AC-2 / AC-3b refusal, and it has to be HERE ────────────────────────────────────────────────
            //
            // The auto-billing below runs post-commit by design, so a refusal raised from there arrives *after* the
            // lowered « Montant payé » or the changed act list has been saved: the user reads a French refusal and
            // the edit sticks anyway, leaving the fiche permanently disagreeing with its own note d'honoraires.
            // « Refusé » has to mean the save did not happen — so the check runs before SaveChangesAsync, against
            // the aggregate as the user would have left it, and returns without writing anything.
            //
            // One extra read on the update path, and only for a fiche that is actually billed. The identical check
            // is repeated inside BillDentalRecordCommand (the manual « Facturer cette intervention » door never
            // passes through here), and both call the same guard so the two cannot drift.
            var billedBy = await DentalRecordBillingGuard.LoadAsync(
                _invoiceRepository, _creditNoteRepository, clinicResult.Value, dentalRecord.Id, cancellationToken);

            // The note this save retires, if the dentist asked to correct. Handed to the billing below so the
            // replacement can point back at it.
            Guid? supersedes = null;
            // What the replacement re-records from the retired note — the desk's rows keep their identity.
            IReadOnlyList<CarriedPayment> carried = Array.Empty<CarriedPayment>();

            if (billedBy is { } note)
            {
                // A billed libre's total stays its note's: only « Corriger la note » lowers it.
                if (targetKind == DentalRecordKind.Libre && string.IsNullOrWhiteSpace(request.CorrectionReason)
                    && !note.IsSpent)
                {
                    dentalRecord.HoldLibreTotal(note.BilledTotalHt);
                }

                // ⚠️ Both sides of the edit, not merely its total — at equal money the acts could be swapped
                // in silence and the numbered document went on billing work the séance no longer records.
                // `DentalRecordInvoiceLines.For` is the one authority on how a fiche becomes lines, so what is
                // compared is exactly what a re-billing would print, before and after.
                var allowed = DentalRecordBillingGuard.Check(
                    note, dentalRecord.Cost, request.AmountPaid,
                    actsBefore, DentalRecordInvoiceLines.For(dentalRecord),
                    storedAmountPaid: amountPaidBefore);
                if (allowed.IsFailure)
                {
                    if (string.IsNullOrWhiteSpace(request.CorrectionReason))
                    {
                        // A billed libre has no « actes » to speak of: same code (still correctable), its own words.
                        return storedKind == DentalRecordKind.Libre
                               && allowed.Code == DentalRecordBillingRefusals.ActsChangedCode
                            ? Result<DentalRecordDto>.Failure(
                                DentalRecordBillingRefusals.LibreChanged(note.Number),
                                DentalRecordBillingRefusals.ActsChangedCode)
                            : Result<DentalRecordDto>.FailureFrom(allowed);
                    }

                    // Every clinic role may correct here, the secretary included (owner's call, 2026-11-28).

                    // ── The correction ──────────────────────────────────────────────────────────────────────
                    //
                    // Correcting is NOT an avoir, and that distinction is the whole of this branch. An avoir
                    // records money going back to the patient; a mis-keyed amount gave nothing back, so an avoir
                    // there states a refund that never happened. What actually occurred is that the wrong note
                    // should never have existed — so its payments are marked never-received, it is cancelled, and
                    // the corrected séance raises a fresh one. The number is spent and marked cancelled, so the
                    // sequence stays gapless and the trail stays readable.
                    //
                    // Pre-commit, like the refusal it replaces: the fiche and its note must move together or not
                    // at all.
                    var retired = await RetireForCorrectionAsync(
                        note.InvoiceId, clinicResult.Value, dentalRecord.Id, request.AmountPaid,
                        request.CorrectionReason!, cancellationToken);
                    if (retired.IsFailure)
                    {
                        return Result<DentalRecordDto>.FailureFrom(retired);
                    }
                    supersedes = note.InvoiceId;
                    carried = retired.Value!;
                }
                else if (previousDate.Date != request.InterventionDate.Date)
                {
                    // ── L4: the séance's date carries its money ─────────────────────────────────────────────
                    //
                    // Every money read attributes a payment by `PaidOn` — la caisse and the revenue query alike.
                    // Backdating a fiche used to move the séance and leave its payment behind, so a visit
                    // corrected to the 31st still counted in the new month and « encaissé ce mois » reported a
                    // figure nobody could explain. No avoir is needed and no document is touched: the note keeps
                    // the day it was written, and only the record of when cash changed hands is corrected.
                    var moved = await MovePaymentsAsync(
                        note.InvoiceId, clinicResult.Value, request.InterventionDate, cancellationToken);
                    if (moved.IsFailure)
                    {
                        return Result<DentalRecordDto>.FailureFrom(moved);
                    }
                }
            }

            // G5 — the devis side of L4: money collected on the treatment at this fiche, and the séances it
            // evidences, take the fiche's new date too. Refused (not skipped) on a banked cheque, like the note.
            if (previousDate.Date != request.InterventionDate.Date)
            {
                var collectedOn = await _treatmentPlanRepository.GetByCollectedDentalRecordAsync(
                    clinicResult.Value, dentalRecord.Id, cancellationToken) ?? Array.Empty<TreatmentPlan>();
                var evidencedBy = await _treatmentPlanRepository.GetByLinkedDentalRecordAsync(
                    clinicResult.Value, dentalRecord.Id, cancellationToken) ?? Array.Empty<TreatmentPlan>();
                foreach (var datedPlan in collectedOn.Concat(evidencedBy).DistinctBy(p => p.Id))
                {
                    try
                    {
                        if (datedPlan.FollowDentalRecordDate(dentalRecord.Id, request.InterventionDate))
                        {
                            await _treatmentPlanRepository.UpdateAsync(datedPlan, cancellationToken);
                        }
                    }
                    catch (InvalidOperationException ex)
                    {
                        return Result<DentalRecordDto>.Failure(ex.Message, DentalRecordBillingRefusals.PaymentBankedCode);
                    }
                }
            }

            var addedProcedureIds = PositiveDelta(
                consumedBefore, CountByProcedure(dentalRecord.Acts.Select(a => a.ProcedureTypeId)));

            // Validate the save against the version the USER was editing, not the one this
            // handler just loaded — that one always matches and would detect nothing.
            _unitOfWork.SetExpectedVersion(dentalRecord, request.Version);
            await _dentalRecordRepository.UpdateAsync(dentalRecord, cancellationToken);

            // Replace this record's odontogram entries (delete old, re-add from the new acts).
            var existingStates = await _toothStateRepository.GetByDentalRecordIdAsync(dentalRecord.Id, cancellationToken);
            foreach (var state in existingStates)
            {
                await _toothStateRepository.DeleteAsync(state.Id, cancellationToken);
            }

            // Completing a scheduled plan step: mark it "réalisé" and link it to this record (AC-4).
            //
            // ⚠️ **Hoisted above the odontogram write, matching `CreateDentalRecordCommand`** — charting an act's
            // end state is legitimate only once the act is finished, and only the aggregate can say whether the
            // step just marked was the last one. See `ToothChartingRules`. The two commands must keep the same
            // order: a re-save that charted early would put back exactly what the create path now withholds.
            /*
             * ⚠️ **« Aucun », or another devis act, must really let go of the one this fiche evidenced.** The save
             * only ever ADDED links, so choosing « Aucun » (or switching act A → B) left A « réalisé » against this
             * fiche: the devis claimed work nobody did, and the next reopen picked A again. Released here, before
             * the new link is made, through the aggregate's own un-mark.
             *
             * An act is released when the fiche no longer names it AND either names no devis act at all (the
             * dentist said « Aucun ») or no longer carries that act's procedure — so a séance that genuinely did
             * two devis acts keeps the first while the second is being attached.
             */
            var ficheProcedures = dentalRecord.Acts
                .Where(a => a.ProcedureTypeId.HasValue)
                .Select(a => a.ProcedureTypeId!.Value)
                .ToHashSet();
            var holding = await _treatmentPlanRepository.GetByLinkedDentalRecordAsync(
                clinicResult.Value, dentalRecord.Id, cancellationToken) ?? Array.Empty<TreatmentPlan>();
            var releasedItemIds = new List<Guid>();
            foreach (var heldPlan in holding)
            {
                var releasedAny = false;
                foreach (var heldItem in heldPlan.Items
                             .Where(i => i.Id != request.TreatmentPlanItemId
                                         && planExtras.All(e => e.Item.Id != i.Id)
                                         && (i.LinkedDentalRecordId == dentalRecord.Id
                                             || i.Steps.Any(st => st.LinkedDentalRecordId == dentalRecord.Id)))
                             .ToList())
                {
                    var stillOnTheFiche = heldItem.ProcedureTypeId.HasValue
                                          && ficheProcedures.Contains(heldItem.ProcedureTypeId.Value);
                    if (request.TreatmentPlanItemId.HasValue && stillOnTheFiche)
                    {
                        continue;
                    }
                    if (heldPlan.ReleaseDentalRecordFor(heldItem.Id, dentalRecord.Id) > 0)
                    {
                        releasedAny = true;
                        releasedItemIds.Add(heldItem.Id);
                    }
                }
                if (releasedAny)
                {
                    await _treatmentPlanRepository.UpdateAsync(heldPlan, cancellationToken);
                }
            }
            await TreatmentPlans.PlanBookingRelease.DetachVisitAsync(
                dentalRecord.AppointmentId, releasedItemIds, clinicResult.Value, _appointmentRepository,
                cancellationToken);

            DentalRecordLinker.PlanActLink? planLink = null;
            if (request.TreatmentPlanItemId.HasValue)
            {
                var link = await DentalRecordLinker.LinkPlanItemAsync(
                    _treatmentPlanRepository, _appointmentRepository,
                    request.TreatmentPlanId, request.TreatmentPlanItemId.Value,
                    dentalRecord.PatientId, clinicResult.Value, dentalRecord.Id, request.InterventionDate,
                    // The record's OWN appointment, not the request's: a re-save must resolve the same séance
                    // it was recorded against, and this command's payload does not carry the visit.
                    cancellationToken, request.TreatmentPlanItemStepId, dentalRecord.AppointmentId);
                if (link.IsFailure)
                {
                    return Result<DentalRecordDto>.Failure(link.Error!);
                }
                planLink = link.Value;
            }

            // The séance's other devis acts, closed by this same fiche (C4).
            var extraLinks = new List<(int ActIndex, bool ItemIsComplete)>();
            foreach (var extra in planExtras)
            {
                var extraLink = await DentalRecordLinker.LinkPlanItemAsync(
                    _treatmentPlanRepository, _appointmentRepository,
                    request.TreatmentPlanId, extra.Item.Id,
                    dentalRecord.PatientId, clinicResult.Value, dentalRecord.Id, request.InterventionDate, cancellationToken,
                    extra.StepId, dentalRecord.AppointmentId);
                if (extraLink.IsFailure)
                {
                    return Result<DentalRecordDto>.Failure(extraLink.Error!);
                }
                extraLinks.Add((extra.ActIndex, extraLink.Value!.ItemIsComplete));
            }

            /*
             * ⚠️ `ChartableActs`, never `acts` — see `ToothChartingRules`. It matters twice as much on this path:
             * the block above has just DELETED this fiche's existing tooth states, so re-saving an unfinished
             * treatment's fiche is also the moment an early-charted row would be rewritten rather than corrected.
             * Withholding here is what lets a re-save clean up rows the old behaviour left behind.
             */
            var chartable = FicheExtraPlanActs.Chartable(
                ToothChartingRules.ChartableActs(acts, planLink?.Item, planLink?.ItemIsComplete ?? true),
                extraLinks);

            var toothStates = DentalRecordActParser
                .BuildToothStates(
                    chartable, dentalRecord.PatientId, dentalRecord.ClinicId, request.InterventionDate,
                    dentalRecord.Id)
                .ToList();

            // Treating a tooth closes any open diagnosis charted on it (AC-5) — withheld with the states above.
            await DentalRecordLinker.ClearDiagnosesForTreatedTeethAsync(
                _toothStateRepository, dentalRecord.PatientId, toothStates, cancellationToken);

            foreach (var toothState in toothStates)
            {
                await _toothStateRepository.AddAsync(toothState, cancellationToken);
            }

            /*
             * The séance's ordonnance — created, or updated in place. Pre-commit for the same reason as on the
             * create path: a prescription is entered clinical data, not a derived side effect.
             *
             * ⚠️ The document carries its own xmin, so an ordonnance edited meanwhile through
             * /documents/prescription surfaces here as a 409 — which is exactly right, and is what the modal's
             * `useConflict` turns into a « Recharger » rather than a dead form.
             */
            // Another dentist did this séance: the paper it issued and the note it raised follow, in this same
            // transaction. Attribution only — the note's printed content does not change.
            IReadOnlyList<MedicalDocument> reissued = Array.Empty<MedicalDocument>();
            if (doctorChanged)
            {
                reissued = await FicheOrdonnanceEmitter.ReissueAsync(
                    dentalRecord, clinicResult.Value, _documentRepository, _clinicRepository, _doctorRepository,
                    cancellationToken);
                foreach (var fichesNote in await _invoiceRepository.GetByDentalRecordAsync(
                             clinicResult.Value, dentalRecord.Id, cancellationToken) ?? Array.Empty<Invoice>())
                {
                    if (fichesNote.DoctorId == dentalRecord.DoctorId)
                    {
                        continue;
                    }
                    fichesNote.SetDoctor(dentalRecord.DoctorId);
                    await _invoiceRepository.UpdateAsync(fichesNote, cancellationToken);
                }
            }

            // Absent → skipped entirely; empty → a statement. See FicheOrdonnanceResult.None.
            var ordonnance = request.Prescription is null
                ? FicheOrdonnanceResult.None
                : await FicheOrdonnanceEmitter.EmitAsync(
                    request.Prescription, dentalRecord, patient, clinicResult.Value, _clinicContext.GetUserId(),
                    _documentRepository, _clinicRepository, _doctorRepository, _unitOfWork, _logger, cancellationToken);

            await _unitOfWork.SaveChangesAsync(cancellationToken);

            // A re-issued paper that already has its PDF in the patient's files gets that PDF re-drawn too.
            foreach (var paper in reissued.Where(d => d.FileId.HasValue))
            {
                _pdfQueue?.QueueRegeneration(paper.Id);
            }

            // « Terminer la séance », or a re-save once the séance is over: the visit becomes « Terminé ». A save in
            // the middle of a running séance leaves it alone. Best-effort, after the commit, like on create.
            if (dentalRecord.AppointmentId is { } recordAppointmentId)
            {
                await FicheVisitCompletion.ApplyAsync(
                    recordAppointmentId, clinicResult.Value, request.FinishSeance, isCreate: false, DateTime.UtcNow,
                    _appointmentRepository, _unitOfWork, _notificationGenerator, _realtimeNotifier, _logger,
                    cancellationToken);
            }

            // Post-commit and best-effort, exactly as on create (AC-P4.13). Removing an act deliberately
            // consumes nothing and returns nothing: the material was physically used, so an automatic
            // put-back would invent stock that is not on the shelf. That correction is a manual Adjustment.
            await _stockConsumption.ConsumeForDentalRecordAsync(
                clinicResult.Value, dentalRecord.Id, addedProcedureIds, cancellationToken);

            dentalRecord = await _dentalRecordRepository.GetByIdAsync(request.Id, cancellationToken);

            // Same auto-billing as on create — and this is the path where the already-billed guard earns its
            // keep: a fiche is re-saved routinely (a corrected note, one more tooth), and each re-save must not
            // raise a second note d'honoraires. The guard lives in
            // BillDentalRecordCommand, which is why this delegates rather than re-deciding.
            var dto = dentalRecord!.ToDto();
            dto.PrescriptionDocumentId = ordonnance.DocumentId;
            dto.PrescriptionSummary = ordonnance.Summary.ToList();
            // The second sheet. Independent of the first: a seance may prescribe medicaments, examens,
            // both or neither, and the two are separate papers with separate ids.
            dto.ExamensDocumentId = ordonnance.ExamensDocumentId;
            dto.ExamensSummary = ordonnance.ExamensSummary.ToList();
            // Read after the commit: a fiche kept open after « Enregistrer » sends these back on its next save.
            dto.PrescriptionDocumentVersion = ordonnance.Document?.Version ?? 0;
            dto.ExamensDocumentVersion = ordonnance.ExamensDocument?.Version ?? 0;
            // ⚠️ `isAutomatic: false` when correcting. The automatic path deliberately refuses to raise a note for
            // a fiche whose note is spent (A-1) — that refusal is what stops a routine re-save from quietly
            // producing a second document — but here the cancellation was asked for, so raising the replacement
            // is the point.
            dto.Billing = await DentalRecordAutoBilling.BillIfPaidAsync(
                _sender, dentalRecord!, request.AmountPaid, _logger, cancellationToken,
                supersedesInvoiceId: supersedes, carriedPayments: carried);

            // The séance's OTHER money — see the create path for why it is a second call and not a branch. The
            // re-save case is the one that matters here: the command derives the increment from what THIS fiche
            // has already put on the treatment, so pressing « Enregistrer » again adds the difference or nothing.
            dto.TreatmentCollection = await DentalRecordTreatmentCollection.CollectIfPaidAsync(
                _sender, dentalRecord, request.TreatmentPlanId, request.AmountCollectedOnPlan,
                _logger, cancellationToken);

            return Result<DentalRecordDto>.Success(dto);
        }
        catch (ArgumentException ex)
        {
            return Result<DentalRecordDto>.Failure(ex.Message);
        }
        catch (InvalidOperationException ex)
        {
            return Result<DentalRecordDto>.Failure(ex.Message);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<DentalRecordDto>.Failure(ErrorMessages.Generic, ex);
        }
    }

    /// <summary>Occurrences of each catalogued procedure among a record's acts (free-text acts have no id).</summary>
    /// <summary>
    /// Void every live payment on the note billing this séance, then cancel it — the correction's destructive
    /// half, run pre-commit so it lands with the fiche or not at all. Returns which rows the replacement re-records
    /// (<see cref="NoteCorrectionCarry"/>): voided here, carried there, so la caisse nets to zero.
    ///
    /// <para>The order is imposed by the aggregate: <c>Invoice.VoidPayment</c> refuses to touch the payments of a
    /// cancelled note, and <c>Invoice.Cancel</c> refuses while any live payment remains. Voiding first satisfies
    /// both — and it is what makes the cancellation legitimate rather than a way to erase cash from la caisse,
    /// which is exactly the distinction <c>Cancel</c>'s own guard draws.</para>
    /// </summary>
    private async Task<Result<IReadOnlyList<CarriedPayment>>> RetireForCorrectionAsync(
        Guid invoiceId,
        Guid clinicId,
        Guid dentalRecordId,
        decimal amountPaid,
        string reason,
        CancellationToken cancellationToken)
    {
        var invoice = await _invoiceRepository.GetByIdAsync(invoiceId, cancellationToken);
        if (invoice == null || invoice.ClinicId != clinicId)
        {
            return Result<IReadOnlyList<CarriedPayment>>.Failure("La note d'honoraires de cette fiche est introuvable.");
        }

        if (!invoice.CanBeCorrected)
        {
            return Result<IReadOnlyList<CarriedPayment>>.Failure(
                invoice.SupersededByInvoiceId is not null
                    ? "Cette note a déjà été corrigée : repartez de la note qui l'a remplacée."
                    : "Cette note est annulée : elle ne peut plus être corrigée.");
        }

        var live = invoice.Payments.Where(p => !p.IsVoided).ToList();

        // ⚠️ A note that also carries a treatment is not this fiche's alone (`seance-au-fauteuil`): attached to a
        // devis, or holding money later séances collected on it. The replacement raised after the commit would be
        // attached to neither, so the devis would come back into every balance and those séances' money would be
        // orphaned — refused, and the note's own « Corriger » is the way.
        if (invoice.TreatmentPlanId is not null
            || live.Any(p => p.DentalRecordId is { } other && other != dentalRecordId))
        {
            return Result<IReadOnlyList<CarriedPayment>>.Failure(
                DentalRecordBillingRefusals.NoteCarriesTreatment(invoice.Number),
                DentalRecordBillingRefusals.NoteCarriesTreatmentCode);
        }

        var carry = NoteCorrectionCarry.Plan(live, amountPaid);
        if (NoteCorrectionCarry.StrandedBankedCheque(live, carry) is { } banked)
        {
            return Result<IReadOnlyList<CarriedPayment>>.Failure(
                DentalRecordBillingRefusals.CorrectionStrandsBankedCheque(invoice.Number, banked.Amount),
                DentalRecordBillingRefusals.PaymentBankedCode);
        }

        foreach (var payment in live)
        {
            invoice.VoidPayment(payment.Id, reason, creditedTotal: 0m);
        }

        invoice.Cancel(reason);
        await _invoiceRepository.UpdateAsync(invoice, cancellationToken);

        _logger.LogInformation(
            "Invoice {Number} retired for correction of dental record (reason: {Reason}); {Count} payment(s) to carry",
            invoice.Number, reason, carry.Count);

        return Result<IReadOnlyList<CarriedPayment>>.Success(carry);
    }

    /// <summary>
    /// Move the live payments of a séance's note onto its new date (L4). Refused, not skipped, when a cheque has
    /// been banked: that row is reconciled against a bank statement, and silently leaving it behind is the very
    /// shape of failure this fixes.
    /// </summary>
    private async Task<Result> MovePaymentsAsync(
        Guid invoiceId,
        Guid clinicId,
        DateTime interventionDate,
        CancellationToken cancellationToken)
    {
        var invoice = await _invoiceRepository.GetByIdAsync(invoiceId, cancellationToken);
        if (invoice == null || invoice.ClinicId != clinicId)
        {
            return Result.Success();
        }

        var live = invoice.Payments.Where(p => !p.IsVoided).ToList();
        if (live.Count == 0)
        {
            return Result.Success();
        }

        if (live.Any(p => p.ChequeBankedOn is not null))
        {
            return Result.Failure(
                $"Un chèque de la note {invoice.Number} est déjà déposé : sa date est rapprochée avec la banque et "
                + "la séance ne peut plus être redatée. Retirez la marque de dépôt d'abord.",
                DentalRecordBillingRefusals.PaymentBankedCode);
        }

        foreach (var payment in live)
        {
            invoice.AmendPaymentDate(payment.Id, interventionDate);
        }

        await _invoiceRepository.UpdateAsync(invoice, cancellationToken);

        _logger.LogInformation(
            "Moved {Count} payment(s) on invoice {Number} to {Date:yyyy-MM-dd} with its fiche",
            live.Count, invoice.Number, interventionDate);

        return Result.Success();
    }

    private static Dictionary<Guid, int> CountByProcedure(IEnumerable<Guid?> procedureTypeIds)
    {
        var counts = new Dictionary<Guid, int>();
        foreach (var id in procedureTypeIds)
        {
            if (id.HasValue)
            {
                counts[id.Value] = counts.GetValueOrDefault(id.Value) + 1;
            }
        }

        return counts;
    }

    /// <summary>
    /// The procedure ids this edit ADDED, one entry per added performance. A procedure that stayed the same or
    /// was removed contributes nothing.
    /// </summary>
    private static List<Guid> PositiveDelta(Dictionary<Guid, int> before, Dictionary<Guid, int> after)
    {
        var added = new List<Guid>();
        foreach (var (procedureTypeId, count) in after)
        {
            var delta = count - before.GetValueOrDefault(procedureTypeId);
            for (var i = 0; i < delta; i++)
            {
                added.Add(procedureTypeId);
            }
        }

        return added;
    }
}
