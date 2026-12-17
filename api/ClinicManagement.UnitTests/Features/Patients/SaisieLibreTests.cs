using System.Text.RegularExpressions;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Invoices;
using ClinicManagement.Application.Features.Invoices.Commands;
using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Application.Features.TreatmentPlans.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.UnitTests.Common;
using MediatR;
using Moq;
using Harness = ClinicManagement.UnitTests.Features.Patients.DentalRecordActHandlerTests.Harness;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// « Saisie libre » (<c>features/saisie-libre</c>): a séance recorded as a date, notes and an amount, with no act.
/// It is a <see cref="DentalRecord"/> of <see cref="DentalRecordKind.Libre"/>, so every reader of « a fiche on
/// this RDV » (« À clôturer », the money reads, the history) works unchanged — what these tests hold is the
/// handful of rules that make that true: its total is what was collected, it never carries an act, an
/// ordonnance or a devis line, and it can become a full fiche but never the reverse.
/// </summary>
public class SaisieLibreTests
{
    private static readonly DateTime Intervention = DentalRecordActHandlerTests.Intervention;

    private static DentalRecord Libre(Harness h, decimal paid)
    {
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, paid, true,
            notes: new List<string> { "Acompte couronne" });
        record.MarkAsLibre();
        return record;
    }

    private static CreateDentalRecordCommand LibreCreate(Harness h, decimal paid) => new()
    {
        PatientId = h.Patient.Id,
        InterventionDate = Intervention,
        AmountPaid = paid,
        IsAdultTeeth = true,
        Kind = "Libre",
        NoVisit = true,
        Notes = new List<string> { "Acompte couronne" },
    };

    private static UpdateDentalRecordCommand LibreUpdate(Harness h, Guid id, decimal paid, string? kind = null,
        params DentalActInput[] acts) => new()
    {
        Id = id,
        PatientId = h.Patient.Id,
        InterventionDate = Intervention,
        AmountPaid = paid,
        IsAdultTeeth = true,
        Kind = kind,
        Acts = acts.ToList(),
    };

    private static void StubNoToothStates(Harness h, Guid recordId) =>
        h.ToothStates.Setup(r => r.GetByDentalRecordIdAsync(recordId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<ToothState>());

    // ── the aggregate ──────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void A_Libre_Costs_What_Was_Collected_And_Prints_As_Soins_Dentaires()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 120.5m, true);

        record.MarkAsLibre();

        Assert.Equal(DentalRecordKind.Libre, record.Kind);
        Assert.Equal(120.5m, record.Cost);
        Assert.Equal(DentalRecord.LibreDesignation, record.ProcedureType);
        Assert.Empty(record.Acts);
    }

    [Fact]
    public void A_Record_Is_A_Fiche_Unless_Told_Otherwise()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 0m, true);

        Assert.Equal(DentalRecordKind.Fiche, record.Kind);
    }

    [Fact]
    public void Changing_A_Libres_Amount_Moves_Its_Total()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 100m, true);
        record.MarkAsLibre();

        record.Update(Intervention, 150m);

        Assert.Equal(150m, record.Cost);
    }

    [Fact]
    public void A_Record_With_Acts_Cannot_Become_A_Libre()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 0m, true);
        record.SetActs(new[] { Act(90m) });

        Assert.Throws<InvalidOperationException>(record.MarkAsLibre);
    }

    // ⚠️ The guard that stops an ordinary re-save zeroing a libre's total: `SetActs([])` would sum to 0.
    [Fact]
    public void SetActs_On_A_Libre_Is_Refused()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 100m, true);
        record.MarkAsLibre();

        Assert.Throws<InvalidOperationException>(() => record.SetActs(new[] { Act(90m) }));
        Assert.Equal(100m, record.Cost);
    }

    [Fact]
    public void Completing_A_Libre_Makes_A_Fiche_Priced_By_Its_Acts()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 100m, true);
        record.MarkAsLibre();

        record.CompleteAsFiche(new[] { Act(90m) });

        Assert.Equal(DentalRecordKind.Fiche, record.Kind);
        Assert.Equal(90m, record.Cost);
        Assert.Equal("Soin de carie / obturation", record.ProcedureType);
        Assert.Single(record.Acts);
    }

    [Fact]
    public void Only_A_Libre_Can_Be_Completed_And_Only_With_Acts()
    {
        var fiche = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 0m, true);
        Assert.Throws<InvalidOperationException>(() => fiche.CompleteAsFiche(new[] { Act(90m) }));

        var libre = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 100m, true);
        libre.MarkAsLibre();
        Assert.Throws<InvalidOperationException>(() => libre.CompleteAsFiche(Array.Empty<DentalRecordActInput>()));
        Assert.Equal(DentalRecordKind.Libre, libre.Kind);
    }

    // The note a libre raises: one generic line for the amount. The notes typed on it are clinical free text
    // and must never reach a fiscal document.
    [Fact]
    public void A_Libre_Bills_One_Soins_Dentaires_Line_And_Never_Its_Notes()
    {
        var record = new DentalRecord(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Intervention, 80m, true,
            notes: new List<string> { "Abcès 36, sous antibiotique" });
        record.MarkAsLibre();

        var line = Assert.Single(DentalRecordInvoiceLines.For(record));

        Assert.Equal(DentalRecord.LibreDesignation, line.Designation);
        Assert.Equal(1, line.Quantity);
        Assert.Equal(80m, line.UnitPriceHt);
        Assert.DoesNotContain("Abcès", line.Designation);
    }

    // ── create ─────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_Libre_Saves_With_No_Act_And_Bills_What_Was_Collected()
    {
        var h = new Harness();
        var bills = new List<BillDentalRecordCommand>();
        h.Sender.Setup(s => s.Send(It.IsAny<BillDentalRecordCommand>(), It.IsAny<CancellationToken>()))
            .Callback((IRequest<Result<DentalRecordBillingResult>> c, CancellationToken _) =>
                bills.Add((BillDentalRecordCommand)c))
            .ReturnsAsync(Result<DentalRecordBillingResult>.Success(new DentalRecordBillingResult
            {
                Outcome = DentalRecordBillingOutcome.Billed,
                Invoice = new InvoiceDto { Number = "2026-0080" },
                AmountCollected = 100m,
            }));

        var result = await h.CreateHandler().Handle(LibreCreate(h, 100m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Libre", result.Value!.Kind);
        Assert.Equal(100m, result.Value.Cost);
        Assert.Equal(DentalRecord.LibreDesignation, result.Value.ProcedureType);
        Assert.Empty(result.Value.Acts);
        var bill = Assert.Single(bills);
        Assert.Equal(100m, bill.PaidNow!.Amount);
        Assert.Empty(h.AddedStates);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // « Pour devis » — the money goes onto the treatment, never onto a note d'honoraires.
    [Fact]
    public async Task A_Libre_For_A_Treatment_Collects_On_It_And_Raises_No_Note()
    {
        var h = new Harness();
        var planId = Guid.NewGuid();
        var collections = new List<CollectOnTreatmentCommand>();
        h.Sender.Setup(s => s.Send(It.IsAny<CollectOnTreatmentCommand>(), It.IsAny<CancellationToken>()))
            .Callback((IRequest<Result<TreatmentCollectionResult>> c, CancellationToken _) =>
                collections.Add((CollectOnTreatmentCommand)c))
            .ReturnsAsync(Result<TreatmentCollectionResult>.Failure("not under test"));
        var command = LibreCreate(h, 0m);
        command.TreatmentPlanId = planId;
        command.AmountCollectedOnPlan = 300m;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(0m, result.Value!.Cost);
        var collection = Assert.Single(collections);
        Assert.Equal(planId, collection.TreatmentPlanId);
        Assert.Equal(300m, collection.Amount);
        h.Sender.Verify(s => s.Send(It.IsAny<BillDentalRecordCommand>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // « Aucun » — the libre documents no visit, so the day's single RDV must not be guessed for it.
    [Fact]
    public async Task No_Visit_Means_No_Visit_Is_Guessed()
    {
        var h = new Harness();

        var result = await h.CreateHandler().Handle(LibreCreate(h, 50m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(result.Value!.AppointmentId);
        h.Appointments.Verify(r => r.GetForPatientOnDayAsync(
            It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Visit_And_No_Visit_At_Once_Is_Refused()
    {
        var h = new Harness();
        var command = LibreCreate(h, 50m);
        command.AppointmentId = Guid.NewGuid();

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(SaisieLibreRules.VisitChoiceConflictCode, result.Code);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Libre_Carrying_An_Act_Is_Refused()
    {
        var h = new Harness();
        var command = LibreCreate(h, 50m);
        command.Acts = new List<DentalActInput> { DentalRecordActHandlerTests.Input() };

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.HasActsCode, result.Code);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Libre_Carrying_A_Devis_Act_Is_Refused()
    {
        var h = new Harness();
        var command = LibreCreate(h, 50m);
        command.TreatmentPlanId = Guid.NewGuid();
        command.TreatmentPlanItemId = Guid.NewGuid();

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.FieldNotAllowedCode, result.Code);
    }

    [Fact]
    public async Task A_Libre_Cannot_Collect_For_The_Seance_And_The_Treatment_At_Once()
    {
        var h = new Harness();
        var command = LibreCreate(h, 50m);
        command.TreatmentPlanId = Guid.NewGuid();
        command.AmountCollectedOnPlan = 100m;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.OneDestinationCode, result.Code);
    }

    [Fact]
    public async Task Collecting_For_A_Treatment_Needs_The_Treatment()
    {
        var h = new Harness();
        var command = LibreCreate(h, 0m);
        command.AmountCollectedOnPlan = 100m;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.PlanRequiredCode, result.Code);
    }

    [Fact]
    public async Task An_Unknown_Kind_Is_Refused()
    {
        var h = new Harness();
        var command = LibreCreate(h, 50m);
        command.Kind = "Brouillon";

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.UnknownKindCode, result.Code);
    }

    // Every existing caller omits `kind`, and for them nothing changed: a fiche still needs an act.
    [Theory]
    [InlineData(null)]
    [InlineData("Fiche")]
    public async Task A_Fiche_Still_Needs_An_Act(string? kind)
    {
        var h = new Harness();
        var command = h.CreateCommand();
        command.Kind = kind;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Au moins un acte est requis.", result.Error);
    }

    // ── update ─────────────────────────────────────────────────────────────────────────────────────────

    // Tri-state: an ordinary re-save of a libre omits `kind`, and that must keep it a libre.
    [Fact]
    public async Task Resaving_A_Libre_Without_A_Kind_Keeps_It_A_Libre()
    {
        var h = new Harness();
        var record = Libre(h, 100m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        StubNoToothStates(h, record.Id);

        var result = await h.UpdateHandler().Handle(LibreUpdate(h, record.Id, 120m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Libre", result.Value!.Kind);
        Assert.Equal(120m, result.Value.Cost);
    }

    [Fact]
    public async Task Completing_A_Libre_Keeps_The_Row_And_Prices_It_From_Its_Acts()
    {
        var h = new Harness();
        var record = Libre(h, 0m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        StubNoToothStates(h, record.Id);

        var result = await h.UpdateHandler().Handle(
            LibreUpdate(h, record.Id, 0m, "Fiche", DentalRecordActHandlerTests.Input(cost: 90m, unitCost: 90m)),
            CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(record.Id, result.Value!.Id);
        Assert.Equal("Fiche", result.Value.Kind);
        Assert.Equal(90m, result.Value.Cost);
        Assert.Single(h.AddedStates);
    }

    [Fact]
    public async Task A_Fiche_Cannot_Become_A_Libre()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        record.SetActs(new[] { Act(90m) });
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);

        var result = await h.UpdateHandler().Handle(LibreUpdate(h, record.Id, 0m, "Libre"), CancellationToken.None);

        Assert.Equal(SaisieLibreRules.FicheCannotBecomeLibreCode, result.Code);
        Assert.Single(record.Acts);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // Acts sent without « Fiche » is not a completion: the libre would have to guess which one was meant.
    [Fact]
    public async Task Acts_On_A_Libre_Without_Asking_For_A_Fiche_Are_Refused()
    {
        var h = new Harness();
        var record = Libre(h, 100m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);

        var result = await h.UpdateHandler().Handle(
            LibreUpdate(h, record.Id, 100m, null, DentalRecordActHandlerTests.Input()), CancellationToken.None);

        Assert.Equal(SaisieLibreRules.HasActsCode, result.Code);
        Assert.Equal(DentalRecordKind.Libre, record.Kind);
    }

    // A billed libre: changing its amount changes the note's total, so it is refused with the libre's own
    // words — and the same code, so « Corriger la note » is offered exactly as for a fiche.
    [Fact]
    public async Task A_Billed_Libre_Whose_Amount_Changes_Points_At_Corriger_La_Note()
    {
        var h = new Harness();
        var record = Libre(h, 100m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        var invoice = new Invoice(Guid.NewGuid(), h.Patient.ClinicId, h.Patient.Id, dentalRecordId: record.Id);
        invoice.SetLines(new[] { (DentalRecord.LibreDesignation, 1, 100m, (Guid?)record.Id) });
        invoice.Issue("2026-0081");
        invoice.RecordPayment(100m, PaymentMethod.Cash, Intervention);
        h.Invoices.Setup(r => r.GetDentalRecordLinksAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { (record.Id, invoice.Id, (string?)"2026-0081", invoice.Status) });
        h.Invoices.Setup(r => r.GetByIdAsync(invoice.Id, It.IsAny<CancellationToken>())).ReturnsAsync(invoice);
        h.CreditNotes.Setup(r => r.GetTotalForInvoiceAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(0m);

        var result = await h.UpdateHandler().Handle(LibreUpdate(h, record.Id, 150m), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DentalRecordBillingRefusals.ActsChangedCode, result.Code);
        Assert.Equal(DentalRecordBillingRefusals.LibreChanged("2026-0081"), result.Error);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    private static Invoice BilledLibre(Harness h, DentalRecord record, decimal total, decimal collected)
    {
        var invoice = new Invoice(Guid.NewGuid(), h.Patient.ClinicId, h.Patient.Id, dentalRecordId: record.Id);
        invoice.SetLines(new[] { (DentalRecord.LibreDesignation, 1, total, (Guid?)record.Id) });
        invoice.Issue("2026-0090");
        if (collected > 0m)
        {
            invoice.RecordPayment(collected, PaymentMethod.Cash, Intervention);
        }
        h.Invoices.Setup(r => r.GetDentalRecordLinksAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { (record.Id, invoice.Id, (string?)"2026-0090", invoice.Status) });
        h.Invoices.Setup(r => r.GetByIdAsync(invoice.Id, It.IsAny<CancellationToken>())).ReturnsAsync(invoice);
        h.CreditNotes.Setup(r => r.GetTotalForInvoiceAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(0m);
        return invoice;
    }

    private static Appointment Visit(Harness h, Guid? planItemId = null) =>
        new(Guid.NewGuid(), h.Patient.ClinicId, h.Patient.Id, null, Intervention, TimeSpan.FromMinutes(30),
            treatmentPlanItemId: planItemId);

    // A bounced cheque leaves the note at 100 and nothing collected: the libre still owes 100, it is not erased.
    [Fact]
    public async Task A_Billed_Libre_Whose_Payment_Was_Voided_Keeps_What_It_Owes()
    {
        var h = new Harness();
        var record = Libre(h, 100m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        StubNoToothStates(h, record.Id);
        BilledLibre(h, record, total: 100m, collected: 0m);

        var result = await h.UpdateHandler().Handle(LibreUpdate(h, record.Id, 0m), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(100m, result.Value!.Cost);
        Assert.Equal(0m, result.Value.AmountPaid);
    }

    // Lowering a billed libre's amount is still « Corriger la note », never a quiet edit of the total.
    [Fact]
    public async Task Lowering_A_Billed_Libre_Still_Asks_For_The_Correction()
    {
        var h = new Harness();
        var record = Libre(h, 50m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        BilledLibre(h, record, total: 50m, collected: 50m);

        var result = await h.UpdateHandler().Handle(LibreUpdate(h, record.Id, 45m), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Contains(result.Code, new[] { DentalRecordBillingRefusals.PaymentLoweredCode, DentalRecordBillingRefusals.ActsChangedCode });
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // A colleague completed the libre into a fiche meanwhile: the stale save is a 409, not « Au moins un acte ».
    [Fact]
    public async Task A_Stale_Save_Is_A_Conflict_Before_Any_Kind_Refusal()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true);
        record.SetActs(new[] { Act(90m) });
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        var stale = LibreUpdate(h, record.Id, 0m);
        stale.Version = 7;

        await Assert.ThrowsAsync<ClinicManagement.Application.Common.Exceptions.ConflictException>(
            () => h.UpdateHandler().Handle(stale, CancellationToken.None));
    }

    // Only a fiche may say a devis step was done, so a libre may not close a visit booked for one.
    [Fact]
    public async Task A_Libre_On_A_Visit_Booked_For_A_Devis_Step_Is_Refused()
    {
        var h = new Harness();
        var visit = Visit(h, planItemId: Guid.NewGuid());
        h.Appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        var command = LibreCreate(h, 0m);
        command.NoVisit = false;
        command.AppointmentId = visit.Id;

        var result = await h.CreateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.VisitOnTreatmentStepCode, result.Code);
        h.Uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // A libre saved with « Aucun » can be tied to its visit later, which is what closes that visit.
    [Fact]
    public async Task A_Libre_Saved_With_Aucun_Can_Be_Tied_To_Its_Visit()
    {
        var h = new Harness();
        var record = Libre(h, 0m);
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        StubNoToothStates(h, record.Id);
        var visit = Visit(h);
        h.Appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        var command = LibreUpdate(h, record.Id, 0m);
        command.AppointmentId = visit.Id;

        var result = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(visit.Id, record.AppointmentId);
    }

    [Fact]
    public async Task A_Linked_Libre_Keeps_Its_Visit()
    {
        var h = new Harness();
        var record = new DentalRecord(Guid.NewGuid(), h.Patient.Id, h.Patient.ClinicId, Intervention, 0m, true,
            appointmentId: Guid.NewGuid());
        record.MarkAsLibre();
        h.Records.Setup(r => r.GetByIdAsync(record.Id, It.IsAny<CancellationToken>())).ReturnsAsync(record);
        var command = LibreUpdate(h, record.Id, 0m);
        command.AppointmentId = Guid.NewGuid();

        var result = await h.UpdateHandler().Handle(command, CancellationToken.None);

        Assert.Equal(SaisieLibreRules.VisitAlreadyLinkedCode, result.Code);
    }

    // ── mirrors ────────────────────────────────────────────────────────────────────────────────────────

    // A new kind must be labelled for the CSV export and priced by `RecomputeDerived`, or it throws there.
    [Fact]
    public void Every_Kind_Has_A_Label_And_A_Derivation()
    {
        foreach (var kind in Enum.GetValues<DentalRecordKind>())
        {
            Assert.False(string.IsNullOrWhiteSpace(PatientDossierPackager.KindLabel(kind)));
        }

        // Each member is reached through its own mutator; a member with neither would be unconstructible.
        Assert.Equal(new[] { DentalRecordKind.Fiche, DentalRecordKind.Libre }, Enum.GetValues<DentalRecordKind>());
    }

    // The browser branches on `kind` — the pair is held in both directions so a third kind cannot reach a
    // screen that renders it as neither.
    [Fact]
    public void The_Web_Kind_Type_Mirrors_The_Enum()
    {
        var typesFile = Path.Combine(SolutionSources.Root().Parent!.FullName, "web", "lib", "api", "types.ts");
        if (!File.Exists(typesFile))
        {
            throw new FileNotFoundException($"{typesFile} is missing; this mirror guard must not pass silently.");
        }

        var match = Regex.Match(File.ReadAllText(typesFile), @"export type DentalRecordKind\s*=\s*([^;]+);");
        Assert.True(match.Success, "export type DentalRecordKind not found in web/lib/api/types.ts");

        var web = Regex.Matches(match.Groups[1].Value, "\"([A-Za-z]+)\"").Select(m => m.Groups[1].Value).ToHashSet();
        var server = Enum.GetNames<DentalRecordKind>().ToHashSet();

        Assert.NotEmpty(web);
        Assert.True(server.SetEquals(web), $"server: {string.Join(", ", server)} · web: {string.Join(", ", web)}");
    }

    private static DentalRecordActInput Act(decimal cost) => new(
        ProcedureTypeId: null,
        ProcedureName: "Soin de carie / obturation",
        Cost: cost,
        UnitCost: cost,
        IsPerTooth: true,
        ToothNumbers: new[] { 16 },
        ResultingCondition: ToothCondition.Obturation,
        Surfaces: null,
        Note: null);
}
