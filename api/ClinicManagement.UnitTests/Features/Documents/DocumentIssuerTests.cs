using System.Text.Json;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Application.Features.Documents.Commands;
using ClinicManagement.Application.Features.Documents.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Documents;

/// <summary>
/// Cabinet de groupe A1 / A2 / A3 — a document is issued in ONE practitioner's name: the id, the printed name,
/// the spécialité and the cachet all come from the same record. Before this the name was the browser's free text
/// and the cachet was resolved from the id (or the caller), so reopening a colleague's ordonnance printed one
/// dentist's cachet under another's name.
/// </summary>
public class DocumentIssuerTests
{
    private static readonly Guid ClinicId = Guid.NewGuid();
    private const string DrAUser = "local|dr-a";

    private static Doctor Dentist(string first, string last, string specialty, string? cachet = null, string? ordre = null)
    {
        var doctor = new Doctor(Guid.NewGuid(), ClinicId, first, last, specialty);
        if (cachet != null) doctor.SetCachet(cachet, "image/png");
        if (ordre != null) doctor.SetOrdreNumber(ordre);
        return doctor;
    }

    private static readonly Patient Patient = new(
        Guid.NewGuid(), ClinicId, "Jean", "Dupont", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M",
        new Email("jean@example.tn"), new PhoneNumber("+21620123456"));

    private sealed class Harness
    {
        public Mock<IMedicalDocumentRepository> Docs { get; } = new();
        public Mock<IPatientRepository> Patients { get; } = new();
        public Mock<IDoctorRepository> Doctors { get; } = new();
        public Mock<IClinicRepository> Clinics { get; } = new();
        public Mock<IClinicContext> Context { get; } = new();
        public Mock<IUserRepository> Users { get; } = new();
        public Mock<ICurrentClinicResolver> Resolver { get; } = new();
        public Mock<IUnitOfWork> Uow { get; } = new();
        public Mock<IPatientFolderRepository> Folders { get; } = new();
        public MedicalDocument? Added { get; private set; }

        public Harness(params Doctor[] roster)
        {
            foreach (var doctor in roster)
            {
                Doctors.Setup(r => r.GetByIdAsync(doctor.Id, It.IsAny<CancellationToken>())).ReturnsAsync(doctor);
                if (doctor.UserId != null)
                {
                    Doctors.Setup(r => r.GetByUserIdAsync(doctor.UserId, It.IsAny<CancellationToken>())).ReturnsAsync(doctor);
                }
            }
            Doctors.Setup(r => r.GetByClinicIdAsync(ClinicId, It.IsAny<CancellationToken>())).ReturnsAsync(roster);
            Clinics.Setup(r => r.GetByIdAsync(ClinicId, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new Clinic(ClinicId, "Cabinet", city: "Tunis"));
            Patients.Setup(r => r.GetByIdAsync(Patient.Id, It.IsAny<CancellationToken>())).ReturnsAsync(Patient);
            Resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
            Context.Setup(c => c.GetUserId()).Returns(DrAUser);
            Users.Setup(r => r.GetByAuth0SubAsync(DrAUser, It.IsAny<CancellationToken>()))
                .ReturnsAsync(new User(DrAUser, ClinicId, User.RoleDoctor));
            Docs.Setup(r => r.AddAsync(It.IsAny<MedicalDocument>(), It.IsAny<CancellationToken>()))
                .Callback<MedicalDocument, CancellationToken>((d, _) => Added = d);
            Uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
        }

        public CreateMedicalDocumentCommandHandler Create() => new(
            Docs.Object, Patients.Object, Folders.Object, new Mock<IPatientFileRepository>().Object,
            new Mock<IFileStorage>().Object, new Mock<IAppointmentRepository>().Object, Resolver.Object, Context.Object,
            Doctors.Object, Clinics.Object, new Mock<INotificationGenerator>().Object,
            new Mock<IRealtimeNotifier>().Object, Uow.Object, NullLogger<CreateMedicalDocumentCommandHandler>.Instance);

        public UpdateMedicalDocumentCommandHandler Update() => new(
            Docs.Object, Folders.Object, new Mock<IPatientFileRepository>().Object, new Mock<IFileStorage>().Object,
            Context.Object, Users.Object, Doctors.Object, Clinics.Object, Uow.Object,
            NullLogger<UpdateMedicalDocumentCommandHandler>.Instance);

        /// <summary>A stored document issued by <paramref name="issuer"/>, with that issuer's cachet in its content.</summary>
        public MedicalDocument Stored(Doctor? issuer, string printedName, Guid? dentalRecordId = null)
        {
            var content = new PractitionerRenderSnapshot
            {
                DoctorCachetKey = issuer?.CachetStorageKey,
                DoctorCachetContentType = issuer?.CachetContentType,
                DoctorOrdreNumber = issuer?.OrdreNumberCnomdt,
            }.ApplyTo("{\"medications\":[]}");
            var document = new MedicalDocument(
                Guid.NewGuid(), Patient.Id, ClinicId, "prescription", DateTime.UtcNow, "Jean Dupont", null, content,
                "Cabinet", "Adresse", "71", printedName, "Médecin dentiste", dentalRecordId: dentalRecordId);
            if (issuer != null) document.SetIssuingDoctor(issuer.Id, printedName, "Médecin dentiste");
            // The update path tenant-checks through the navigation, which EF loads and a constructor cannot set.
            typeof(MedicalDocument).GetProperty(nameof(MedicalDocument.Patient))!.SetValue(document, Patient);
            Docs.Setup(r => r.GetByIdAsync(document.Id, It.IsAny<CancellationToken>())).ReturnsAsync(document);
            return document;
        }
    }

    private static string? Cachet(string contentJson)
    {
        using var json = JsonDocument.Parse(contentJson);
        return json.RootElement.TryGetProperty(PractitionerRenderSnapshot.DoctorCachetKeyKey, out var key)
            ? key.GetString()
            : null;
    }

    // ── Create ────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_document_typed_by_one_dentist_for_another_is_issued_entirely_in_the_others_name()
    {
        var drA = Dentist("Amel", "Ben Ali", "Dentist", cachet: "cachet/a");
        drA.LinkToUser(DrAUser);
        var drB = Dentist("Brahim", "Saïdi", "Orthodontist", cachet: "cachet/b");
        var h = new Harness(drA, drB);

        var result = await h.Create().Handle(new CreateMedicalDocumentCommand
        {
            PatientId = Patient.Id,
            DocumentType = "prescription",
            DocumentDate = DateTime.UtcNow,
            ContentJson = "{}",
            // The browser's text says one thing; the id decides.
            DoctorName = "Amel Ben Ali",
            DoctorSpecialty = "Médecin dentiste",
            IssuingDoctorId = drB.Id,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, h.Added!.IssuingDoctorId);
        Assert.Equal("Brahim Saïdi", h.Added.DoctorName);
        Assert.Equal("Orthodontiste", h.Added.DoctorSpecialty);
        Assert.Equal("cachet/b", Cachet(h.Added.ContentJson));
        Assert.Equal(drB.Id, result.Value!.IssuingDoctorId);
    }

    [Fact]
    public async Task A_retired_practitioner_can_still_be_named_on_a_document()
    {
        var retired = Dentist("Rym", "Kefi", "Dentist");
        retired.Retire();
        var h = new Harness(retired);

        var result = await h.Create().Handle(new CreateMedicalDocumentCommand
        {
            PatientId = Patient.Id, DocumentType = "certificat", DocumentDate = DateTime.UtcNow, ContentJson = "{}",
            DoctorName = "x", DoctorSpecialty = "y", IssuingDoctorId = retired.Id,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(retired.Id, h.Added!.IssuingDoctorId);
        Assert.Equal("Rym Kefi", h.Added.DoctorName);
    }

    [Fact]
    public async Task A_foreign_practitioner_is_never_stored_and_the_text_is_kept_as_typed()
    {
        var h = new Harness();
        var foreign = new Doctor(Guid.NewGuid(), Guid.NewGuid(), "Autre", "Cabinet", "Dentist");
        h.Doctors.Setup(r => r.GetByIdAsync(foreign.Id, It.IsAny<CancellationToken>())).ReturnsAsync(foreign);

        var result = await h.Create().Handle(new CreateMedicalDocumentCommand
        {
            PatientId = Patient.Id, DocumentType = "prescription", DocumentDate = DateTime.UtcNow, ContentJson = "{}",
            DoctorName = "Amel Ben Ali", DoctorSpecialty = "Médecin dentiste", IssuingDoctorId = foreign.Id,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(h.Added!.IssuingDoctorId);
        Assert.Equal("Amel Ben Ali", h.Added.DoctorName);
    }

    // ── Update ────────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Reopening_a_colleagues_document_without_naming_anyone_keeps_its_issuer()
    {
        // Dr A (with a cachet of her own) edits Dr B's ordonnance and names nobody: it stays Dr B's — the update
        // used to fall back to the caller, re-stamping it with Dr A's cachet under Dr B's printed name.
        var drA = Dentist("Amel", "Ben Ali", "Dentist", cachet: "cachet/a");
        drA.LinkToUser(DrAUser);
        var drB = Dentist("Brahim", "Saïdi", "Dentist", cachet: "cachet/b");
        var h = new Harness(drA, drB);
        var document = h.Stored(drB, "Brahim Saïdi");

        var result = await h.Update().Handle(new UpdateMedicalDocumentCommand
        {
            Id = document.Id, DocumentDate = document.DocumentDate, ContentJson = "{\"medications\":[1]}",
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, document.IssuingDoctorId);
        Assert.Equal("Brahim Saïdi", document.DoctorName);
        Assert.Equal("cachet/b", Cachet(document.ContentJson));
    }

    [Fact]
    public async Task Naming_another_dentist_on_update_moves_the_id_the_name_the_specialty_and_the_cachet_together()
    {
        var drB = Dentist("Brahim", "Saïdi", "Dentist", cachet: "cachet/b", ordre: "B-1");
        // The new dentist has no cachet on file: the paper must NOT keep Dr B's.
        var drC = Dentist("Chiraz", "Mansour", "Periodontist");
        var h = new Harness(drB, drC);
        var document = h.Stored(drB, "Brahim Saïdi");

        var result = await h.Update().Handle(new UpdateMedicalDocumentCommand
        {
            Id = document.Id, DocumentDate = document.DocumentDate, ContentJson = "{}", IssuingDoctorId = drC.Id,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drC.Id, document.IssuingDoctorId);
        Assert.Equal("Chiraz Mansour", document.DoctorName);
        Assert.Equal("Parodontiste", document.DoctorSpecialty);
        Assert.Null(Cachet(document.ContentJson));
        Assert.DoesNotContain("B-1", document.ContentJson);
    }

    [Fact]
    public async Task A_fiche_owned_document_keeps_the_fiches_printed_convention_when_renamed()
    {
        var drB = Dentist("Brahim", "Saïdi", "Dentist");
        var h = new Harness(drB);
        var document = h.Stored(issuer: null, "Dr. Ancien Nom", dentalRecordId: Guid.NewGuid());

        await h.Update().Handle(new UpdateMedicalDocumentCommand
        {
            Id = document.Id, DocumentDate = document.DocumentDate, ContentJson = "{}", IssuingDoctorId = drB.Id,
        }, CancellationToken.None);

        Assert.Equal("Dr. Brahim Saïdi", document.DoctorName);
    }

    [Fact]
    public async Task The_background_pdf_job_rewrites_nothing_about_the_issuer()
    {
        var drB = Dentist("Brahim", "Saïdi", "Dentist", cachet: "cachet/b");
        var h = new Harness(drB);
        var document = h.Stored(drB, "Brahim Saïdi");
        var stored = document.ContentJson;
        h.Context.Setup(c => c.GetUserId()).Returns((string?)null);

        var result = await h.Update().Handle(new UpdateMedicalDocumentCommand
        {
            Id = document.Id, DocumentDate = document.DocumentDate, ContentJson = stored,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(stored, document.ContentJson);
        Assert.Equal(drB.Id, document.IssuingDoctorId);
        Assert.Equal("Brahim Saïdi", document.DoctorName);
    }

    // ── The fiche's own ordonnance (A1 / A2) ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_fiches_ordonnance_records_the_id_behind_its_printed_name()
    {
        var drB = Dentist("Brahim", "Saïdi", "Dentist");
        var h = new Harness(drB);
        var record = new DentalRecord(Guid.NewGuid(), Patient.Id, ClinicId, DateTime.UtcNow, 0m, true);
        record.SetDoctor(drB.Id);

        var composed = await FicheOrdonnanceEmitter.ComposeAsync(
            DocumentTypes.Prescription,
            new[] { new PrescriptionLineInput { Name = "Amoxicilline" } },
            FicheOrdonnanceContext.From(record), Patient, ClinicId, DrAUser, h.Clinics.Object, h.Doctors.Object,
            NullLogger<DocumentIssuerTests>.Instance, CancellationToken.None);

        Assert.Equal(drB.Id, composed.Document.IssuingDoctorId);
        Assert.Equal("Dr. Brahim Saïdi", composed.Document.DoctorName);
    }

    [Fact]
    public async Task Moving_a_fiche_to_another_dentist_reissues_its_own_ordonnance_in_their_name()
    {
        var drA = Dentist("Amel", "Ben Ali", "Dentist", cachet: "cachet/a");
        var drB = Dentist("Brahim", "Saïdi", "Orthodontist", cachet: "cachet/b");
        var h = new Harness(drA, drB);
        var record = new DentalRecord(Guid.NewGuid(), Patient.Id, ClinicId, DateTime.UtcNow, 0m, true);
        var own = h.Stored(drA, "Dr. Amel Ben Ali", dentalRecordId: record.Id);
        h.Docs.Setup(r => r.GetFicheOrdonnancesForDentalRecordsAsync(
                ClinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<IReadOnlyCollection<Guid>>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { own });
        record.SetDoctor(drB.Id);

        var reissued = await FicheOrdonnanceEmitter.ReissueAsync(
            record, ClinicId, h.Docs.Object, h.Clinics.Object, h.Doctors.Object, CancellationToken.None);

        Assert.Same(own, Assert.Single(reissued));
        Assert.Equal(drB.Id, own.IssuingDoctorId);
        Assert.Equal("Dr. Brahim Saïdi", own.DoctorName);
        Assert.Equal("Orthodontiste", own.DoctorSpecialty);
        Assert.Equal("cachet/b", Cachet(own.ContentJson));
        h.Docs.Verify(r => r.UpdateAsync(own, It.IsAny<CancellationToken>()), Times.Once);
    }

    // ── The aperçu (A3) ──────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task The_apercu_names_the_visits_dentist_not_the_caller_exactly_like_the_save()
    {
        var drA = Dentist("Amel", "Ben Ali", "Dentist");
        drA.LinkToUser(DrAUser);
        var drB = Dentist("Brahim", "Saïdi", "Dentist");
        var h = new Harness(drA, drB);
        var visit = new Appointment(Guid.NewGuid(), ClinicId, Patient.Id, drB.Id, DateTime.UtcNow, TimeSpan.FromMinutes(30));
        var appointments = new Mock<IAppointmentRepository>();
        appointments.Setup(r => r.GetByIdAsync(visit.Id, It.IsAny<CancellationToken>())).ReturnsAsync(visit);
        MedicalDocumentPdfData? rendered = null;
        var pdf = new Mock<IPdfGenerationService>();
        pdf.Setup(p => p.GeneratePdfFromDocumentDataAsync(It.IsAny<MedicalDocumentPdfData>(), It.IsAny<CancellationToken>()))
            .Callback<MedicalDocumentPdfData, CancellationToken>((d, _) => rendered = d)
            .ReturnsAsync(new byte[] { 1 });

        var handler = new PreviewFicheOrdonnanceQueryHandler(
            h.Users.Object, h.Patients.Object, h.Doctors.Object, appointments.Object, h.Clinics.Object,
            h.Context.Object, pdf.Object, NullLogger<PreviewFicheOrdonnanceQueryHandler>.Instance);

        var result = await handler.Handle(new PreviewFicheOrdonnanceQuery
        {
            PatientId = Patient.Id,
            AppointmentId = visit.Id,
            InterventionDate = DateTime.UtcNow,
            Prescription = new PrescriptionInput { Lines = new() { new PrescriptionLineInput { Name = "Amoxicilline" } } },
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Dr. Brahim Saïdi", rendered!.DoctorName);
    }
}
