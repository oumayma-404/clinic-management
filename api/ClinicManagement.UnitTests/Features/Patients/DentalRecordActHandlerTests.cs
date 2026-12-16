using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging.Abstractions;
using MediatR;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// Dental-record Create/Update orchestration for the tooth-first flow (feature
/// <c>tooth-first-record-entry</c>): AC-6 (a mixed-dentition session saves and writes both tooth states),
/// AC-2 (two acts on one tooth write two odontogram entries), AC-5 (a mouth-level act writes none),
/// AC-12 (a bad amount fails before any commit) and AC-16 (an update replaces only this record's own tooth
/// states and closes diagnoses on the teeth it treats). Mirrors the Moq harness shape used by the other
/// handler tests.
/// </summary>
public class DentalRecordActHandlerTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    internal static readonly DateTime Intervention = new(2026, 7, 26, 9, 0, 0, DateTimeKind.Utc);

    private static Patient PatientIn(Guid clinicId) => new(
        Guid.NewGuid(), clinicId, "Jean", "Dupont",
        new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M",
        new Email("jean.dupont@example.com"), new PhoneNumber("+21620123456"));

    internal static DentalActInput Input(
        string name = "Soin de carie / obturation",
        decimal cost = 90m,
        decimal? unitCost = 90m,
        bool isPerTooth = true,
        int[]? teeth = null,
        string? condition = "Obturation") => new()
        {
            ProcedureName = name,
            Cost = cost,
            UnitCost = unitCost,
            IsPerTooth = isPerTooth,
            ToothNumbers = (teeth ?? new[] { 16 }).ToList(),
            ResultingCondition = condition,
        };

    internal sealed class Harness
    {
        public Mock<IPatientRepository> Patients { get; } = new();
        public Mock<IDentalRecordRepository> Records { get; } = new();
        public Mock<IToothStateRepository> ToothStates { get; } = new();
        public Mock<ITreatmentPlanRepository> Plans { get; } = new();

        // The update handler asks these two, pre-commit, whether a note d'honoraires already bills this fiche
        // (AC-2 / AC-3b). Stubbed to « rien ne la facture », which is every fixture in this class — and stubbed
        // rather than left bare because Moq's default for a collection-returning task is **null**, which the guard
        // would dereference into this project's catch → French-Result convention (see UnitTests/CLAUDE.md).
        public Mock<IInvoiceRepository> Invoices { get; } = new();
        public Mock<ICreditNoteRepository> CreditNotes { get; } = new();
        public Mock<IAppointmentRepository> Appointments { get; } = new();
        public Mock<ICurrentClinicResolver> Resolver { get; } = new();
        public Mock<IUnitOfWork> Uow { get; } = new();
        public Mock<INotificationGenerator> Generator { get; } = new();
        public Mock<IRealtimeNotifier> Realtime { get; } = new();

        /// <summary>Tooth states the handler staged, in order.</summary>
        public List<ToothState> AddedStates { get; } = new();
        /// <summary>Tooth-state ids the handler removed (replaced entries + closed diagnoses).</summary>
        public List<Guid> DeletedStateIds { get; } = new();

        public Patient Patient { get; }

        public Harness(Guid? patientClinicId = null, IEnumerable<ToothState>? existingForPatient = null)
        {
            Patient = PatientIn(patientClinicId ?? ClinicId);
            Patients.Setup(r => r.GetByIdAsync(Patient.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Patient);
            Resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>()))
                .ReturnsAsync(Result<Guid>.Success(ClinicId));
            Uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
            Invoices.Setup(r => r.GetDentalRecordLinksAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<(Guid, Guid, string?, InvoiceStatus)>());

            // « Quelle séance cette fiche documente-t-elle ? » — the create path now asks this on every save, so
            // the fiche charted from the patient's page gets its link too (DentalRecordVisitLink). These fixtures
            // record no appointment, so the honest default is « no candidate », which leaves the link null exactly
            // as it was before the resolver existed.
            Appointments.Setup(r => r.GetForPatientOnDayAsync(
                    It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<Appointment>());

            ToothStates.Setup(r => r.GetByPatientIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(existingForPatient ?? Array.Empty<ToothState>());
            ToothStates.Setup(r => r.AddAsync(It.IsAny<ToothState>(), It.IsAny<CancellationToken>()))
                .Callback<ToothState, CancellationToken>((s, _) => AddedStates.Add(s))
                .ReturnsAsync((ToothState s, CancellationToken _) => s);
            ToothStates.Setup(r => r.DeleteAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .Callback<Guid, CancellationToken>((id, _) => DeletedStateIds.Add(id))
                .Returns(Task.CompletedTask);
        }

        /// <summary>
        /// Stock consumption is a post-commit best-effort side effect (AC-P4.13); a bare mock is enough for
        /// these act/odontogram tests, and `StockConsumptionTests` covers the behaviour itself.
        /// </summary>
        public Mock<IStockConsumptionService> StockConsumption { get; } = new();

        /// <summary>
        /// Auto-billing is a post-commit best-effort side effect like stock consumption, so a bare sender is
        /// enough here — `DentalRecordAutoBillingTests` covers the behaviour itself. A bare `Mock&lt;ISender&gt;`
        /// returns a null `Result`, which the seam treats as a failure and reports rather than throwing; these
        /// act/odontogram tests only care that the record itself still saves.
        /// </summary>
        public Mock<ISender> Sender { get; } = new();

        // L9 — arranged to reproduce this harness's ORIGINAL behaviour: an empty roster and no caller doctor means
        // `PractitionerAttribution.Resolve` finds no candidate, so the fiche stays unattributed exactly as before.
        public Mock<IDoctorRepository> Doctors { get; } = new();
        public Mock<IClinicContext> Context { get; } = new();

        /// <summary>
        /// The séance's ordonnance (<c>FicheOrdonnanceEmitter</c>). Unstubbed on purpose: every command in this
        /// fixture leaves <c>Prescription</c> null, and an absent payload is never even read — so these two
        /// reproduce this harness's original behaviour exactly.
        /// </summary>
        public Mock<IClinicRepository> Clinics { get; } = new();

        /// <inheritdoc cref="Clinics"/>
        public Mock<IMedicalDocumentRepository> MedicalDocuments { get; } = new();
        public Mock<IDocumentPdfQueue> PdfQueue { get; } = new();

        /// <summary>Consulted by `TreatmentPlanStepProtocol` for an act added to the devis from the fiche.</summary>
        public Mock<IProcedureTypeRepository> ProcedureTypes { get; } = new();

        public CreateDentalRecordCommandHandler CreateHandler()
        {
            Doctors.Setup(r => r.GetByClinicIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Array.Empty<Doctor>());
            Context.Setup(c => c.GetUserId()).Returns((string?)null);
            return CreateHandlerCore();
        }

        /// <summary>The create handler over whatever roster the test arranged (cabinet de groupe A2).</summary>
        public CreateDentalRecordCommandHandler CreateHandlerWithRoster()
        {
            Context.Setup(c => c.GetUserId()).Returns((string?)null);
            return CreateHandlerCore();
        }

        private CreateDentalRecordCommandHandler CreateHandlerCore() => new(
            Patients.Object, Records.Object, ToothStates.Object, Plans.Object, ProcedureTypes.Object,
            Invoices.Object, Doctors.Object,
            Clinics.Object, MedicalDocuments.Object, Context.Object,
            Appointments.Object, Resolver.Object, Uow.Object, Generator.Object, StockConsumption.Object,
            Realtime.Object, Sender.Object, NullLogger<CreateDentalRecordCommandHandler>.Instance);

        public UpdateDentalRecordCommandHandler UpdateHandler() => new(
            Records.Object, Patients.Object, ToothStates.Object, Plans.Object, ProcedureTypes.Object,
            Appointments.Object, Invoices.Object,
            CreditNotes.Object, MedicalDocuments.Object, Clinics.Object, Doctors.Object, Context.Object,
            Resolver.Object, Uow.Object, StockConsumption.Object, Generator.Object, Realtime.Object, Sender.Object,
            NullLogger<UpdateDentalRecordCommandHandler>.Instance, PdfQueue.Object);

        public CreateDentalRecordCommand CreateCommand(params DentalActInput[] acts) => new()
        {
            PatientId = Patient.Id,
            InterventionDate = Intervention,
            AmountPaid = 0m,
            IsAdultTeeth = true,
            Acts = acts.ToList(),
        };

        public UpdateDentalRecordCommand UpdateCommand(Guid recordId, params DentalActInput[] acts) => new()
        {
            Id = recordId,
            PatientId = Patient.Id,
            InterventionDate = Intervention,
            AmountPaid = 0m,
            IsAdultTeeth = true,
            Acts = acts.ToList(),
        };
    }

    // [AC-6] A permanent 36 and a deciduous 75 in one session: the record saves and BOTH teeth reach the
    // odontogram. This combination was rejected outright before the dentition check was relaxed.
    [Fact]
    public async Task Create_Accepts_A_Mixed_Dentition_Session_And_Writes_Both_Tooth_States()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(
                Input(teeth: new[] { 36 }),
                Input(name: "Soin dentaire enfant (dent de lait)", cost: 60m, unitCost: 60m, teeth: new[] { 75 })),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { 36, 75 }, h.AddedStates.Select(s => s.ToothNumber));
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // [AC-6] The persisted record keeps both teeth and reports the derived total.
    [Fact]
    public async Task Create_Returns_A_Dto_Carrying_Both_Dentitions()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(
                Input(cost: 90m, teeth: new[] { 36 }),
                Input(name: "Soin dentaire enfant (dent de lait)", cost: 60m, unitCost: 60m, teeth: new[] { 75 })),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { 36, 75 }, result.Value!.ToothNumbers);
        Assert.Equal(150m, result.Value.Cost);
    }

    // [AC-2] Two procedures on tooth 16 in one session → two acts and two odontogram entries.
    [Fact]
    public async Task Create_With_Two_Acts_On_One_Tooth_Writes_Two_Tooth_States()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(
                Input(name: "Traitement de canal (dévitalisation)", cost: 150m, unitCost: 150m,
                    teeth: new[] { 16 }, condition: "TraitementDeCanal"),
                Input(name: "Couronne / bridge (par élément)", cost: 500m, unitCost: 500m,
                    teeth: new[] { 16 }, condition: "Couronne")),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(2, h.AddedStates.Count);
        Assert.All(h.AddedStates, s => Assert.Equal(16, s.ToothNumber));
        Assert.Equal(2, result.Value!.Acts.Count);
        Assert.Single(result.Value.ToothNumbers);
    }

    // [AC-3] The per-tooth pricing provenance survives the round-trip to the DTO, so reopening the record
    // shows "unit × teeth" rather than a flat total.
    [Fact]
    public async Task Create_Echoes_The_PerTooth_Pricing_Provenance()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input(cost: 180m, unitCost: 90m, isPerTooth: true, teeth: new[] { 16, 26 })),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        var act = Assert.Single(result.Value!.Acts);
        Assert.Equal(180m, act.Cost);
        Assert.Equal(90m, act.UnitCost);
        Assert.True(act.IsPerTooth);
    }

    // [AC-5] A mouth-level act (no tooth) saves and touches no odontogram entry.
    [Fact]
    public async Task Create_With_A_Mouth_Level_Act_Writes_No_Tooth_State()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input(name: "Détartrage", cost: 60m, unitCost: 60m,
                teeth: Array.Empty<int>(), condition: null)),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Empty(h.AddedStates);
        Assert.Empty(result.Value!.ToothNumbers);
        h.ToothStates.Verify(r => r.AddAsync(It.IsAny<ToothState>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // Treating a tooth closes any diagnosis charted on it, and leaves other teeth' diagnoses alone.
    [Fact]
    public async Task Create_Closes_Only_The_Diagnoses_On_The_Teeth_It_Treats()
    {
        var patientId = Guid.NewGuid();
        var treatedDiagnosis = new ToothState(
            Guid.NewGuid(), patientId, ClinicId, 16, ToothCondition.Carie, Intervention,
            source: ToothStateSource.Diagnosis);
        var untouchedDiagnosis = new ToothState(
            Guid.NewGuid(), patientId, ClinicId, 27, ToothCondition.Carie, Intervention,
            source: ToothStateSource.Diagnosis);
        var h = new Harness(existingForPatient: new[] { treatedDiagnosis, untouchedDiagnosis });

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input(teeth: new[] { 16 })), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { treatedDiagnosis.Id }, h.DeletedStateIds);
    }

    // [AC-12] A negative amount fails before anything is written — the Result path, not an exception.
    [Fact]
    public async Task Create_Rejects_A_Negative_Cost_Without_Committing()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input(cost: -1m)), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Le coût de l'acte ne peut pas être négatif.", result.Error);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        h.Records.Verify(r => r.AddAsync(It.IsAny<DentalRecord>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // An invalid FDI number still fails, so relaxing the dentition rule did not open the door to junk.
    [Fact]
    public async Task Create_Rejects_An_Invalid_Tooth_Number_Without_Committing()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input(teeth: new[] { 19 })), CancellationToken.None);

        Assert.True(result.IsFailure);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Create_Requires_At_Least_One_Act()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(h.CreateCommand(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Au moins un acte est requis.", result.Error);
    }

    // Tenant isolation: a patient in another clinic reads as "not found" and nothing is written.
    [Fact]
    public async Task Create_Rejects_A_Patient_From_Another_Clinic()
    {
        var h = new Harness(patientClinicId: OtherClinicId);

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(Input()), CancellationToken.None);

        Assert.True(result.IsFailure);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // [AC-16] An update replaces this record's own odontogram entries — the old ones are removed and the new
    // act's entry is written, so editing a session never leaves stale teeth behind.
    [Fact]
    public async Task Update_Replaces_Only_This_Records_Tooth_States()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        var stale = new ToothState(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, 16, ToothCondition.Obturation, Intervention,
            dentalRecordId: record.Id);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { stale });

        var result = await h.UpdateHandler().Handle(
            h.UpdateCommand(record.Id, Input(name: "Extraction simple", cost: 60m, unitCost: 60m,
                teeth: new[] { 26 }, condition: "ExtraitAbsent")),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { stale.Id }, h.DeletedStateIds);
        Assert.Equal(new[] { 26 }, h.AddedStates.Select(s => s.ToothNumber));
        Assert.Equal(ToothCondition.ExtraitAbsent, h.AddedStates.Single().Condition);
    }

    // [AC-6] The same relaxation applies on the edit path.
    [Fact]
    public async Task Update_Accepts_A_Mixed_Dentition_Session()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());

        var result = await h.UpdateHandler().Handle(
            h.UpdateCommand(record.Id,
                Input(teeth: new[] { 36 }),
                Input(name: "Soin dentaire enfant (dent de lait)", cost: 60m, unitCost: 60m, teeth: new[] { 75 })),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(new[] { 36, 75 }, h.AddedStates.Select(s => s.ToothNumber));
    }

    // [AC-8] Re-saving an unchanged record leaves every act cost exactly as it was.
    [Fact]
    public async Task Update_Preserves_Act_Costs_On_A_No_Op_Save()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());

        var result = await h.UpdateHandler().Handle(
            h.UpdateCommand(record.Id, Input(cost: 180m, unitCost: 90m, isPerTooth: true, teeth: new[] { 16, 26 })),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        var act = Assert.Single(result.Value!.Acts);
        Assert.Equal(180m, act.Cost);
        Assert.Equal(90m, act.UnitCost);
        Assert.True(act.IsPerTooth);
        Assert.Equal(180m, result.Value.Cost);
    }

    private static DentalActInput CanalTreatment(int tooth, decimal workingLength, params string[] states)
    {
        var input = Input(name: "Traitement de canal (dévitalisation)", cost: 150m, unitCost: 150m,
            teeth: new[] { tooth }, condition: "TraitementDeCanal");
        input.Endo = new EndoRecordDto
        {
            Teeth = new()
            {
                new EndoToothDto
                {
                    Tooth = tooth,
                    Pulp = "Necrose",
                    Canals = states.Select((s, i) => new EndoCanalDto
                    {
                        Name = $"C{i + 1}", WorkingLengthMm = workingLength, State = s,
                    }).ToList(),
                },
            },
        };
        return input;
    }

    private static ToothState LesionOn(Guid patientId, int tooth) => new(
        Guid.NewGuid(), patientId, ClinicId, tooth, ToothCondition.LesionPeriapicale, Intervention,
        source: ToothStateSource.Diagnosis);

    [Fact]
    public async Task Create_Refuses_An_Out_Of_Range_Working_Length_Without_Committing()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(CanalTreatment(36, 45m, "Bouche")), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Longueur de travail du canal C1 (dent 36) : entre 5 et 40 mm.", result.Error);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        h.Records.Verify(r => r.AddAsync(It.IsAny<DentalRecord>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Update_Refuses_An_Unknown_Endo_Value_Without_Committing()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);

        var result = await h.UpdateHandler().Handle(
            h.UpdateCommand(record.Id, CanalTreatment(36, 20m, "Ferme")), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Valeur inconnue pour l'état du canal C1 (dent 36) : « Ferme ».", result.Error);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Create_Keeps_The_Periapical_Lesion_While_A_Canal_Is_Still_Open()
    {
        var patientId = Guid.NewGuid();
        var lesion = LesionOn(patientId, 36);
        var h = new Harness(existingForPatient: new[] { lesion });

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(CanalTreatment(36, 21m, "Bouche", "EnCours")), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(h.AddedStates);
        Assert.Empty(h.DeletedStateIds);
    }

    [Fact]
    public async Task Create_Charts_The_Canal_Treatment_And_Closes_The_Lesion_Once_Every_Canal_Is_Closed()
    {
        var patientId = Guid.NewGuid();
        var lesion = LesionOn(patientId, 36);
        var h = new Harness(existingForPatient: new[] { lesion });

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(CanalTreatment(36, 21m, "Bouche", "NonAccessible")), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(ToothCondition.TraitementDeCanal, Assert.Single(h.AddedStates).Condition);
        Assert.Equal(new[] { lesion.Id }, h.DeletedStateIds);
    }

    [Fact]
    public async Task Create_Returns_The_Endo_Record_It_Saved()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(
            h.CreateCommand(CanalTreatment(36, 20.54m, "Bouche")), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var endo = Assert.Single(result.Value!.Acts).Endo!;
        Assert.Equal("Necrose", endo.Teeth.Single().Pulp);
        Assert.Equal(20.5m, endo.Teeth.Single().Canals.Single().WorkingLengthMm);
    }
    // ── seance-au-fauteuil: a fiche saved during the séance does not close its visit ─────────────────────────────
    //
    // The handlers read the real clock (`FicheVisitCompletion` takes « now » from them), so the séance is placed
    // decades away: « still running » and « long over » hold whenever the suite runs.

    private static readonly DateTime FarFutureSlot = new(2099, 1, 1, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime LongPastSlot = new(2020, 1, 1, 10, 0, 0, DateTimeKind.Utc);

    private static Appointment RunningVisitFor(Harness h, DateTime slotStart)
    {
        var visit = new Appointment(Guid.NewGuid(), ClinicId, h.Patient.Id, null, slotStart, TimeSpan.FromHours(1));
        visit.Start();
        h.Appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        return visit;
    }

    [Fact]
    public async Task A_Fiche_Created_While_Its_Seance_Runs_Leaves_The_Visit_En_Cours()
    {
        var h = new Harness();
        var visit = RunningVisitFor(h, FarFutureSlot);
        var command = h.CreateCommand(Input(teeth: new[] { 36 }));
        command.AppointmentId = visit.Id;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AppointmentStatus.InProgress, visit.Status);
        // The « remplir la fiche ? » prompt is withdrawn all the same: the fiche exists.
        h.Generator.Verify(
            g => g.CancelPostVisitReviewAsync(ClinicId, visit.Id, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Terminer_La_Seance_On_The_First_Save_Completes_The_Visit()
    {
        var h = new Harness();
        var visit = RunningVisitFor(h, FarFutureSlot);
        var command = h.CreateCommand(Input(teeth: new[] { 36 }));
        command.AppointmentId = visit.Id;
        command.FinishSeance = true;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AppointmentStatus.Completed, visit.Status);
    }

    // Today's habit — the fiche written after the patient has left — is unchanged.
    [Fact]
    public async Task A_Fiche_Created_After_Its_Seance_Completes_The_Visit_As_Before()
    {
        var h = new Harness();
        var visit = RunningVisitFor(h, LongPastSlot);
        var command = h.CreateCommand(Input(teeth: new[] { 36 }));
        command.AppointmentId = visit.Id;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AppointmentStatus.Completed, visit.Status);
    }

    // « Terminer la séance » pressed after a few in-place saves arrives as an UPDATE, which used to leave the visit
    // alone entirely.
    [Fact]
    public async Task Terminer_La_Seance_On_A_Re_Save_Completes_The_Visit()
    {
        var h = new Harness();
        var visit = RunningVisitFor(h, FarFutureSlot);
        var record = new DentalRecord(
            Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true, appointmentId: visit.Id);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());
        var command = h.UpdateCommand(record.Id, Input(teeth: new[] { 36 }));

        var stillRunning = await h.UpdateHandler().Handle(command, CancellationToken.None);
        Assert.True(stillRunning.IsSuccess, stillRunning.Error);
        Assert.Equal(AppointmentStatus.InProgress, visit.Status);

        command.FinishSeance = true;
        var finished = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.True(finished.IsSuccess, finished.Error);
        Assert.Equal(AppointmentStatus.Completed, visit.Status);
    }

    // ── Cabinet de groupe A2 — the fiche's dentist is correctable, and its paper and note follow ─────────────────

    private static (Doctor A, Doctor B) TwoDentists(Harness h)
    {
        var drA = new Doctor(Guid.NewGuid(), ClinicId, "Amel", "Ben Ali", "Dentist");
        var drB = new Doctor(Guid.NewGuid(), ClinicId, "Brahim", "Saïdi", "Orthodontist");
        drB.SetCachet("cachet/b", "image/png");
        h.Doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(new[] { drA, drB });
        h.Doctors.Setup(r => r.GetByIdAsync(drA.Id, It.IsAny<CancellationToken>())).ReturnsAsync(drA);
        h.Doctors.Setup(r => r.GetByIdAsync(drB.Id, It.IsAny<CancellationToken>())).ReturnsAsync(drB);
        return (drA, drB);
    }

    private static DentalRecord RecordOf(Harness h, Guid doctorId)
    {
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        record.SetDoctor(doctorId);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());
        return record;
    }

    [Fact]
    public async Task An_Update_That_Names_No_Dentist_Leaves_The_Attribution_Alone()
    {
        var h = new Harness();
        var (drA, _) = TwoDentists(h);
        var record = RecordOf(h, drA.Id);

        // « Terminer la séance », the continuation and every older caller send no doctorId.
        var result = await h.UpdateHandler().Handle(h.UpdateCommand(record.Id, Input()), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drA.Id, record.DoctorId);
        h.MedicalDocuments.Verify(r => r.UpdateAsync(It.IsAny<MedicalDocument>(), It.IsAny<CancellationToken>()), Times.Never);
        h.Invoices.Verify(r => r.UpdateAsync(It.IsAny<Invoice>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Correcting_The_Dentist_Reissues_The_Fiches_Ordonnance_And_Moves_Its_Note()
    {
        var h = new Harness();
        var (drA, drB) = TwoDentists(h);
        var record = RecordOf(h, drA.Id);
        var ordonnance = new MedicalDocument(
            Guid.NewGuid(), h.Patient.Id, ClinicId, "prescription", Intervention, "Jean Dupont", null,
            "{\"medications\":[]}", "Cabinet", "Adresse", "71", "Dr. Amel Ben Ali", "Médecin dentiste",
            dentalRecordId: record.Id);
        ordonnance.SetIssuingDoctor(drA.Id, "Dr. Amel Ben Ali", "Médecin dentiste");
        h.MedicalDocuments.Setup(r => r.GetFicheOrdonnancesForDentalRecordsAsync(
                ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { ordonnance });
        var note = new Invoice(Guid.NewGuid(), ClinicId, h.Patient.Id, dentalRecordId: record.Id);
        note.SetDoctor(drA.Id);
        h.Invoices.Setup(r => r.GetByDentalRecordAsync(ClinicId, record.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { note });

        var command = h.UpdateCommand(record.Id, Input());
        command.DoctorId = drB.Id;
        // No prescription sent: the paper already issued still has to follow the séance.
        var result = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, record.DoctorId);
        Assert.Equal(drB.Id, ordonnance.IssuingDoctorId);
        Assert.Equal("Dr. Brahim Saïdi", ordonnance.DoctorName);
        Assert.Equal("Orthodontiste", ordonnance.DoctorSpecialty);
        Assert.Contains("cachet/b", ordonnance.ContentJson);
        Assert.Equal(drB.Id, note.DoctorId);
        h.Invoices.Verify(r => r.UpdateAsync(note, It.IsAny<CancellationToken>()), Times.Once);
        // Never printed into the patient's files: nothing to re-draw.
        h.PdfQueue.Verify(q => q.QueueRegeneration(It.IsAny<Guid>()), Times.Never);
    }

    [Fact]
    public async Task A_Reissued_Ordonnance_Already_Filed_As_A_Pdf_Gets_Its_Pdf_Redrawn()
    {
        var h = new Harness();
        var (drA, drB) = TwoDentists(h);
        var record = RecordOf(h, drA.Id);
        var ordonnance = new MedicalDocument(
            Guid.NewGuid(), h.Patient.Id, ClinicId, "prescription", Intervention, "Jean Dupont", null,
            "{\"medications\":[]}", "Cabinet", "Adresse", "71", "Dr. Amel Ben Ali", "Médecin dentiste",
            dentalRecordId: record.Id);
        ordonnance.SetIssuingDoctor(drA.Id, "Dr. Amel Ben Ali", "Médecin dentiste");
        ordonnance.Update(ordonnance.DocumentDate, ordonnance.ContentJson, fileId: Guid.NewGuid());
        h.MedicalDocuments.Setup(r => r.GetFicheOrdonnancesForDentalRecordsAsync(
                ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { ordonnance });

        var command = h.UpdateCommand(record.Id, Input());
        command.DoctorId = drB.Id;
        var result = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, ordonnance.IssuingDoctorId);
        h.PdfQueue.Verify(q => q.QueueRegeneration(ordonnance.Id), Times.Once);
    }

    [Fact]
    public async Task A_Foreign_Dentist_Never_Unattributes_The_Fiche()
    {
        var h = new Harness();
        var (drA, _) = TwoDentists(h);
        var record = RecordOf(h, drA.Id);

        var command = h.UpdateCommand(record.Id, Input());
        command.DoctorId = Guid.NewGuid();
        var result = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drA.Id, record.DoctorId);
        h.Invoices.Verify(r => r.UpdateAsync(It.IsAny<Invoice>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_New_Fiche_Names_The_Dentist_It_Was_Sent()
    {
        var h = new Harness();
        var (_, drB) = TwoDentists(h);
        DentalRecord? saved = null;
        h.Records.Setup(r => r.AddAsync(It.IsAny<DentalRecord>(), It.IsAny<CancellationToken>()))
            .Callback<DentalRecord, CancellationToken>((r, _) => saved = r)
            .ReturnsAsync((DentalRecord r, CancellationToken _) => r);

        var command = h.CreateCommand(Input());
        command.DoctorId = drB.Id;
        var result = await h.CreateHandlerWithRoster().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, saved!.DoctorId);
    }
}
