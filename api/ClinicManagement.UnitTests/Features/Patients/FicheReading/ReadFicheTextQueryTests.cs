using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Documents;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Application.Features.Patients.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Moq;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// « Remplir la fiche » on the server: the cabinet's own patient, the cabinet's own ACTIVE acts and drugs, and the
/// refusals by code. The reading itself is <see cref="FicheTextReaderCorpusTests"/>' business.
/// </summary>
public class ReadFicheTextQueryTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid PatientId = Guid.Parse("11111111-1111-1111-1111-111111111111");

    private static readonly Guid DetartrageId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid ExtractionId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid DolipraneId = Guid.Parse("44444444-4444-4444-4444-444444444444");

    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<IProcedureTypeRepository> _acts = new();
    private readonly Mock<IMedicationCatalogRepository> _drugs = new();
    private readonly Mock<ICurrentClinicResolver> _clinic = new();
    private readonly Mock<IFicheAiAvailability> _ai = new();

    private readonly List<ProcedureType> _actRows = new()
    {
        Act(DetartrageId, ClinicId, "Détartrage"),
        Act(ExtractionId, ClinicId, "Extraction simple"),
    };

    private readonly List<Medication> _drugRows = new()
    {
        new Medication(DolipraneId, ClinicId, "Doliprane", "Comprimé", "1000 mg", new[] { "Paracétamol" }),
    };

    public ReadFicheTextQueryTests()
    {
        _clinic.Setup(c => c.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Success(ClinicId));
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Patient(ClinicId));
        _acts.Setup(a => a.GetFilteredAsync(ClinicId, It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(),
                It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<ProcedureType>.Unpaged(_actRows));
        _drugs.Setup(d => d.GetAllAsync(It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<PageRequest?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<Medication>.Unpaged(_drugRows));
    }

    [Fact]
    public async Task Reads_The_Text_Into_Acts_And_Ordonnance_Lines()
    {
        var result = await Send("Détartrage, Doliprane 1g 3 fois par jour pendant 5 jours");

        Assert.True(result.IsSuccess, result.Error);
        var act = Assert.Single(result.Value!.Acts);
        Assert.Equal(DetartrageId, act.ProcedureTypeId);

        var line = Assert.Single(result.Value.Medications);
        Assert.Equal(PrescriptionLineKinds.Medicament, line.Kind);
        Assert.Equal(DolipraneId, line.MedicationId);
        Assert.Equal("Doliprane Comprimé", line.Name);
        Assert.Equal("1000 mg", line.Dosage);
        Assert.Equal("3", line.TimesPerDay);
        Assert.Equal("5", line.Duration);
        Assert.Equal("jours", line.DurationUnit);
        Assert.Equal(new[] { "Paracétamol" }, line.Dci);
    }

    [Fact]
    public async Task The_Acts_Own_Steps_Name_The_Seance_And_Money_Reaches_The_Wire()
    {
        var implantId = Guid.Parse("55555555-5555-5555-5555-555555555555");
        _actRows.Add(new ProcedureType(implantId, ClinicId, "Implant dentaire", 60, ColorHex.FromString("#2A9D8F"),
            defaultSteps: new[]
            {
                new ProcedureStepTemplate("Bilan pré-implantaire", 45),
                new ProcedureStepTemplate("Pose de l'implant", 90, 7),
            }));

        var result = await Send("Pose de l'implant sur la 36, payé 500");

        Assert.True(result.IsSuccess, result.Error);
        var act = Assert.Single(result.Value!.Acts);
        Assert.Equal(implantId, act.ProcedureTypeId);
        Assert.Equal(2, act.StepRank);
        Assert.Equal("Pose de l'implant", act.StepLabel);
        Assert.NotNull(result.Value.Money);
        Assert.Equal(500m, result.Value.Money!.Paid!.Amount);
        Assert.Equal("Payé 500", result.Value.Money.Paid.Evidence);
        Assert.Null(result.Value.Money.Total);
    }

    [Fact]
    public async Task Unsaid_Posology_Is_Empty_Text_Never_Null()
    {
        var result = await Send("Doliprane");

        var line = Assert.Single(result.Value!.Medications);
        Assert.Equal(string.Empty, line.TimesPerDay);
        Assert.Equal(string.Empty, line.Duration);
    }

    [Fact]
    public async Task Asks_The_Repositories_For_Active_Entries_And_Every_One_Of_Them()
    {
        await Send("Détartrage");

        _acts.Verify(a => a.GetFilteredAsync(ClinicId, false, null, null, null, It.IsAny<CancellationToken>()), Times.Once);
        _drugs.Verify(d => d.GetAllAsync(false, null, null, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Deactivated_Act_Or_Drug_Is_Never_Read()
    {
        _actRows[0].Deactivate();
        _drugRows[0].Deactivate();

        var result = await Send("Détartrage, Doliprane 1g");

        Assert.Empty(result.Value!.Acts);
        Assert.DoesNotContain(result.Value.Medications, m => m.MedicationId is not null);
    }

    [Fact]
    public async Task Another_Cabinets_Act_Or_Drug_Is_Never_Read()
    {
        _actRows.Add(Act(Guid.NewGuid(), OtherClinicId, "Blanchiment dentaire"));
        _drugRows.Add(new Medication(Guid.NewGuid(), OtherClinicId, "Brufen", "Comprimé", "400 mg", new[] { "Ibuprofène" }));

        var result = await Send("Blanchiment, Brufen 400");

        Assert.Empty(result.Value!.Acts);
        Assert.DoesNotContain(result.Value.Medications, m => m.MedicationId is not null);
    }

    [Fact]
    public async Task Another_Cabinets_Patient_Is_Refused()
    {
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Patient(OtherClinicId));

        var result = await Send("Détartrage");

        Assert.True(result.IsFailure);
        _acts.VerifyNoOtherCalls();
        _drugs.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData("", FicheReadingRefusals.EmptyCode)]
    [InlineData("   \n ", FicheReadingRefusals.EmptyCode)]
    public async Task An_Empty_Text_Is_Refused_By_Code(string text, string code)
    {
        var result = await Send(text);

        Assert.Equal(code, result.Code);
        _patients.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task A_Text_Over_The_Cap_Is_Refused_By_Code()
    {
        var result = await Send(new string('a', FicheTextReader.MaxLength + 1));

        Assert.Equal(FicheReadingRefusals.TooLongCode, result.Code);
        _patients.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task A_Text_At_The_Cap_Is_Read()
    {
        var result = await Send("Détartrage " + new string('a', FicheTextReader.MaxLength - 11));

        Assert.True(result.IsSuccess, result.Error);
    }

    [Theory]
    [InlineData("03/12/2026")]
    [InlineData("2026-13-01")]
    [InlineData("demain")]
    public async Task A_Malformed_Day_Is_Refused_Never_Replaced_By_Today(string day)
    {
        var result = await Send("Détartrage", day);

        Assert.Equal(FicheReadingRefusals.DayInvalidCode, result.Code);
    }

    [Fact]
    public async Task The_Seance_Day_Decides_Whether_Dated_Work_Was_Done()
    {
        var done = await Send("Extraction 48 le 10/11", "2026-11-10");
        var planned = await Send("Extraction 48 le 10/11", "2026-12-03");

        Assert.Equal(ExtractionId, Assert.Single(done.Value!.Acts).ProcedureTypeId);
        Assert.Empty(planned.Value!.Acts);
        Assert.Contains("Extraction 48 le 10/11", planned.Value.Notes);
    }

    // « Remplir la fiche » second reading: offered only for unread text, on an installation whose model answers.
    [Fact]
    public async Task No_Worker_Means_No_Suggestions_And_No_Probe()
    {
        var result = await Send("Gencive enflammée");

        Assert.NotEmpty(result.Value!.Unread);
        Assert.False(result.Value.AiAvailable);
        _ai.Verify(a => a.IsReachableAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Unread_Text_On_An_Answering_Worker_Offers_Suggestions()
    {
        WorkerAnswers(true);

        var result = await Send("Gencive enflammée");

        Assert.True(result.Value!.AiAvailable);
    }

    [Fact]
    public async Task Nothing_Unread_Asks_The_Worker_Nothing()
    {
        WorkerAnswers(true);

        var result = await Send("Détartrage");

        Assert.Empty(result.Value!.Unread);
        Assert.False(result.Value.AiAvailable);
        _ai.Verify(a => a.IsReachableAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Silent_Worker_Offers_Nothing_And_The_Reading_Still_Arrives()
    {
        WorkerAnswers(false);

        var result = await Send("Détartrage, gencive enflammée");

        Assert.True(result.IsSuccess, result.Error);
        Assert.Single(result.Value!.Acts);
        Assert.False(result.Value.AiAvailable);
    }

    [Fact]
    public async Task A_Failed_Read_Is_Logged_Without_The_Doctors_Words()
    {
        _acts.Setup(a => a.GetFilteredAsync(ClinicId, It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(),
                It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new FormatException("The input string 'extraction 36' was not in a correct format."));

        var result = await Send("extraction 36");

        Assert.False(result.IsSuccess);
        var diagnostic = Assert.IsType<FicheReadingFailure>(result.Diagnostic);
        Assert.DoesNotContain("extraction", diagnostic.ToString(), StringComparison.OrdinalIgnoreCase);
        Assert.Contains(nameof(FormatException), diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(diagnostic.InnerException);
    }

    private void WorkerAnswers(bool reachable)
    {
        _ai.SetupGet(a => a.IsConfigured).Returns(true);
        _ai.Setup(a => a.IsReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(reachable);
    }

    private Task<Result<Application.DTOs.FicheReadingDto>> Send(string text, string? day = "2026-12-03") =>
        new ReadFicheTextQueryHandler(_patients.Object, _acts.Object, _drugs.Object, _clinic.Object, _ai.Object)
            .Handle(new ReadFicheTextQuery { PatientId = PatientId, Text = text, Day = day }, CancellationToken.None);

    private static ProcedureType Act(Guid id, Guid clinicId, string name) =>
        new(id, clinicId, name, 30, ColorHex.FromString("#2A9D8F"));

    private static Patient Patient(Guid clinicId) =>
        new(PatientId, clinicId, "Jean", "Dupont", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M");
}
