using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Patients.FicheReading;
using ClinicManagement.Application.Features.Patients.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging;
using Moq;

namespace ClinicManagement.UnitTests.Features.Patients.FicheReading;

/// <summary>
/// « Remplir la fiche », second reading, on the server: which unread notes reach the model, what it is told about
/// the cabinet, the refusals by code, and that only what <see cref="FicheSuggestionCheck"/> keeps comes back.
/// The check itself is <see cref="FicheSuggestionCheckTests"/>' business.
/// </summary>
public class SuggestFromFicheTextQueryTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid PatientId = Guid.Parse("11111111-1111-1111-1111-111111111111");

    private static readonly Guid CanalId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid DetartrageId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid AugmentinId = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid DolipraneId = Guid.Parse("55555555-5555-5555-5555-555555555555");

    private const string Canal = "Traitement de canal (dévitalisation)";

    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<IProcedureTypeRepository> _acts = new();
    private readonly Mock<IMedicationCatalogRepository> _drugs = new();
    private readonly Mock<ICurrentClinicResolver> _clinic = new();
    private readonly Mock<IFicheAiAvailability> _ai = new();
    private readonly FakeRewriter _rewriter = new();
    private readonly CapturingLogger _logger = new();

    public SuggestFromFicheTextQueryTests()
    {
        _ai.SetupGet(a => a.IsConfigured).Returns(true);
        _clinic.Setup(c => c.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Success(ClinicId));
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Patient(ClinicId));
        _acts.Setup(a => a.GetFilteredAsync(ClinicId, It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(),
                It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<ProcedureType>.Unpaged(new List<ProcedureType>
            {
                Act(DetartrageId, "Détartrage"),
                Act(CanalId, Canal),
            }));
        _drugs.Setup(d => d.GetAllAsync(It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<PageRequest?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<Medication>.Unpaged(new List<Medication>
            {
                new(AugmentinId, ClinicId, "Augmentin", "Comprimé", "1 g", new[] { "Amoxicilline", "Acide clavulanique" }),
                new(DolipraneId, ClinicId, "Doliprane", "Comprimé", "1000 mg", new[] { "Paracétamol" }),
            }));
    }

    [Fact]
    public async Task An_Installation_Without_A_Model_Refuses_Before_Reading_Anything()
    {
        _ai.SetupGet(a => a.IsConfigured).Returns(false);

        var result = await Send("Traitement 36");

        Assert.Equal(FicheReadingRefusals.AiUnavailableCode, result.Code);
        _patients.VerifyNoOtherCalls();
        Assert.Empty(_rewriter.Calls);
    }

    [Fact]
    public async Task A_Malformed_Day_Is_Refused_By_Code()
    {
        var result = await Send(new[] { "Traitement 36" }, "03/12/2026");

        Assert.Equal(FicheReadingRefusals.DayInvalidCode, result.Code);
        Assert.Empty(_rewriter.Calls);
    }

    [Fact]
    public async Task Another_Cabinets_Patient_Is_Refused_And_Nothing_Is_Sent()
    {
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Patient(OtherClinicId));

        var result = await Send("Traitement 36");

        Assert.True(result.IsFailure);
        Assert.Empty(_rewriter.Calls);
    }

    [Theory]
    [InlineData(FicheRewriteStatus.Busy, FicheReadingRefusals.AiBusyCode)]
    [InlineData(FicheRewriteStatus.Unavailable, FicheReadingRefusals.AiUnavailableCode)]
    [InlineData(FicheRewriteStatus.Failed, FicheReadingRefusals.AiFailedCode)]
    public async Task A_Worker_That_Cannot_Answer_Is_A_Refusal_By_Code(FicheRewriteStatus status, string code)
    {
        _rewriter.Answer = _ => FicheRewrite.Refused(status);

        var result = await Send("Traitement 36");

        Assert.Equal(code, result.Code);
    }

    [Fact]
    public async Task Only_The_Notes_That_Could_Give_Something_Reach_The_Model()
    {
        await Send("", "   ", new string('x', SuggestFromFicheTextQuery.MaxFragmentLength + 1),
            "Traitement 36", "Revoir 36 pour traitement", "Traitement 36", "Gencive enflammée");

        var sent = Assert.Single(_rewriter.Calls).Fragments;
        Assert.Equal(new[] { "Traitement 36", "Gencive enflammée" }, sent);
    }

    [Fact]
    public async Task At_Most_Ten_Notes_Are_Sent()
    {
        await Send(Enumerable.Range(11, 15).Select(t => $"Traitement {t}").ToArray());

        Assert.Equal(SuggestFromFicheTextQuery.MaxFragments, Assert.Single(_rewriter.Calls).Fragments.Count);
    }

    // A long paste costs ten readings: the bound comes before the reader, not after it.
    [Fact]
    public async Task Only_The_First_Ten_Notes_Are_Read_At_All()
    {
        var plans = new[] { 11, 12, 13, 14, 15, 16, 17, 21, 22, 23 }.Select(t => $"Revoir {t} pour traitement");

        await Send(plans.Append("Traitement 36").ToArray());

        Assert.Empty(_rewriter.Calls);
    }

    [Fact]
    public async Task Nothing_Worth_Asking_Answers_No_Suggestion_Without_Calling_The_Model()
    {
        var result = await Send("Revoir 36 pour traitement", "Réglé 80 dt");

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(result.Value!.Suggestions);
        Assert.Empty(_rewriter.Calls);
    }

    [Fact]
    public async Task The_Model_Is_Told_The_Cabinets_Acts_And_Only_The_Drugs_Written_Near()
    {
        await Send("Ogmentin 1g 2 fois par jour");

        var hints = Assert.Single(_rewriter.Calls).Hints;
        Assert.Equal(new[] { "Détartrage", Canal }, hints.ActNames);
        Assert.Contains("Augmentin", hints.DrugNames);
        Assert.DoesNotContain("Doliprane", hints.DrugNames);
    }

    [Fact]
    public async Task A_Rewrite_Comes_Back_As_The_Checked_Suggestion()
    {
        _rewriter.Answer = _ => Done((0, $"{Canal} 36"));

        var result = await Send("Traitement 36");

        var suggestion = Assert.Single(result.Value!.Suggestions);
        Assert.Equal("Traitement 36", suggestion.Source);
        Assert.True(suggestion.ReplacesSource);
        var act = Assert.Single(suggestion.Acts);
        Assert.Equal(CanalId, act.ProcedureTypeId);
        Assert.Equal(new[] { 36 }, act.Teeth);
        Assert.Equal("Traitement 36", act.Evidence);
    }

    [Fact]
    public async Task A_Misspelled_Drug_Comes_Back_As_The_Doctors_Line()
    {
        _rewriter.Answer = _ => Done((0, "Augmentin 1g 2 fois par jour pendant 6 jours"));

        var result = await Send("Ogmentin 1g 2 fois par jour pendant 6 jours");

        var line = Assert.Single(Assert.Single(result.Value!.Suggestions).Medications);
        Assert.Equal(AugmentinId, line.MedicationId);
        Assert.Equal("2", line.TimesPerDay);
        Assert.Equal("6", line.Duration);
        Assert.Equal("Ogmentin 1g 2 fois par jour pendant 6 jours", line.Evidence);
    }

    [Fact]
    public async Task Answers_About_Notes_Never_Sent_Are_Ignored()
    {
        _rewriter.Answer = _ => Done(
            (5, $"{Canal} 36"),
            (-1, $"{Canal} 36"),
            (1, $"{Canal} 37"),
            (1, "Détartrage 37"),
            (0, new string('a', FicheTextReader.MaxLength + 1)));

        var result = await Send("Traitement 36", "Traitement 37");

        var suggestion = Assert.Single(result.Value!.Suggestions);
        Assert.Equal("Traitement 37", suggestion.Source);
        Assert.Equal(CanalId, Assert.Single(suggestion.Acts).ProcedureTypeId);
    }

    [Fact]
    public async Task Suggestions_Come_In_The_Order_Of_The_Notes()
    {
        _rewriter.Answer = _ => Done((1, "Détartrage"), (0, $"{Canal} 36"));

        var result = await Send("Traitement 36", "Tartre");

        Assert.Equal(new[] { "Traitement 36", "Tartre" }, result.Value!.Suggestions.Select(s => s.Source));
    }

    [Fact]
    public async Task A_Rewrite_Nothing_Survives_Of_Gives_No_Suggestion()
    {
        _rewriter.Answer = _ => Done((0, "Gencive enflammée"));

        var result = await Send("Gencive enflammée");

        Assert.True(result.IsSuccess, result.Error);
        Assert.Empty(result.Value!.Suggestions);
    }

    // How often the check overrules the model is counted, and no word of a note reaches the log.
    [Fact]
    public async Task What_The_Check_Drops_Is_Counted_Never_Worded()
    {
        _rewriter.Answer = _ => Done((0, $"{Canal} 36"), (1, "Gencive enflammée"));

        await Send("Traitement 36", "Gencive enflammée");

        var entry = Assert.Single(_logger.Entries);
        Assert.Equal(2, entry.Values["Asked"]);
        Assert.Equal(2, entry.Values["Answered"]);
        Assert.Equal(1, entry.Values["Kept"]);
        Assert.Equal(1, entry.Values["Dropped"]);
        foreach (var word in new[] { "Traitement", "Gencive", "canal", "36" })
        {
            Assert.DoesNotContain(word, entry.Text, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public async Task A_Failure_Inside_Is_The_Generic_Refusal()
    {
        _rewriter.Answer = _ => throw new InvalidOperationException("boom");

        var result = await Send("Traitement 36");

        Assert.True(result.IsFailure);
        Assert.Equal(ErrorMessages.Generic, result.Error);
        Assert.NotNull(result.Diagnostic);
    }

    [Fact]
    public async Task A_Browser_That_Left_Is_Answered_Quietly_And_Logged_As_No_Fault()
    {
        using var left = new CancellationTokenSource();
        _rewriter.Answer = _ =>
        {
            left.Cancel();
            throw new OperationCanceledException(left.Token);
        };

        var result = await new SuggestFromFicheTextQueryHandler(
                _patients.Object, _acts.Object, _drugs.Object, _clinic.Object, _rewriter, _ai.Object,
                _logger)
            .Handle(new SuggestFromFicheTextQuery { PatientId = PatientId, Fragments = new() { "Traitement 36" } },
                left.Token);

        // A diagnostic is what ApiControllerBase logs as an error: a closed fiche is not one.
        Assert.True(result.IsFailure);
        Assert.Equal(FicheReadingRefusals.AiFailedCode, result.Code);
        Assert.Null(result.Diagnostic);
    }

    private Task<Result<FicheSuggestionsDto>> Send(params string[] fragments) => Send(fragments, "2026-12-03");

    private Task<Result<FicheSuggestionsDto>> Send(string[] fragments, string? day) =>
        new SuggestFromFicheTextQueryHandler(
                _patients.Object, _acts.Object, _drugs.Object, _clinic.Object, _rewriter, _ai.Object,
                _logger)
            .Handle(new SuggestFromFicheTextQuery { PatientId = PatientId, Fragments = fragments.ToList(), Day = day },
                CancellationToken.None);

    private static FicheRewrite Done(params (int Index, string Text)[] fragments) =>
        new(FicheRewriteStatus.Done, fragments.Select(f => new RewrittenFragment(f.Index, f.Text)).ToList());

    private static ProcedureType Act(Guid id, string name) =>
        new(id, ClinicId, name, 30, ColorHex.FromString("#2A9D8F"));

    private static Patient Patient(Guid clinicId) =>
        new(PatientId, clinicId, "Jean", "Dupont", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M");

    private sealed class FakeRewriter : IFicheTextRewriter
    {
        public List<(IReadOnlyList<string> Fragments, FicheRewriteHints Hints)> Calls { get; } = new();

        public Func<IReadOnlyList<string>, FicheRewrite> Answer { get; set; } =
            _ => new FicheRewrite(FicheRewriteStatus.Done, Array.Empty<RewrittenFragment>());

        public Task<FicheRewrite> RewriteAsync(
            IReadOnlyList<string> fragments, FicheRewriteHints hints, CancellationToken cancellationToken)
        {
            Calls.Add((fragments.ToList(), hints));
            return Task.FromResult(Answer(fragments));
        }
    }

    private sealed class CapturingLogger : ILogger<SuggestFromFicheTextQueryHandler>
    {
        public List<(string Text, Dictionary<string, object?> Values)> Entries { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            var values = state is IEnumerable<KeyValuePair<string, object?>> pairs
                ? pairs.ToDictionary(p => p.Key, p => p.Value)
                : new Dictionary<string, object?>();
            Entries.Add((formatter(state, exception), values));
        }
    }
}
