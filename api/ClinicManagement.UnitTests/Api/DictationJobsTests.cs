using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Hangfire;
using Hangfire.Common;
using Hangfire.States;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// The two jobs behind « Dictée de séance ». The transcription job: declares its actor and ONE clinic before reading,
/// writes the dictation and never the fiche, deletes the audio only after the save, retries through the row's own
/// attempt count, and tells open fiches through the realtime key. The sweep: resends, gives up, purges.
/// </summary>
public class DictationJobsTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime Now = new(2026, 11, 18, 10, 0, 0, DateTimeKind.Utc);
    private const string AudioKey = "clinics/a/audio";

    private readonly Mock<ISeanceDictationRepository> _dictations = new();
    private readonly Mock<IFileStorage> _storage = new();
    private readonly Mock<ISpeechTranscriber> _transcriber = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Mock<IRealtimeNotifier> _realtime = new();
    private readonly Mock<IAuditActorProvider> _actor = new();
    private readonly Mock<ITenantScope> _scope = new();
    private readonly Mock<IBackgroundJobClient> _jobs = new();
    private readonly Mock<IProcedureTypeRepository> _acts = new();
    private readonly Mock<IMedicationCatalogRepository> _drugs = new();
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private readonly List<ProcedureType> _actRows = new()
    {
        new(Guid.NewGuid(), ClinicId, "Détartrage", 30, ColorHex.FromString("#2A9D8F")),
        new(Guid.NewGuid(), ClinicId, "Inlay-core", 30, ColorHex.FromString("#2A9D8F")),
        new(Guid.NewGuid(), OtherClinicId, "Blanchiment au laser", 30, ColorHex.FromString("#2A9D8F")),
    };

    private readonly List<Medication> _drugRows = new()
    {
        new(Guid.NewGuid(), ClinicId, "Augmentin", "Comprimé", "1 g", new[] { "Amoxicilline" }),
        new(Guid.NewGuid(), OtherClinicId, "Brufen", "Comprimé", "400 mg", new[] { "Ibuprofène" }),
    };

    public DictationJobsTests()
    {
        _acts.Setup(a => a.GetFilteredAsync(ClinicId, It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(),
                It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<ProcedureType>.Unpaged(_actRows));
        _drugs.Setup(d => d.GetAllAsync(It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<PageRequest?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => PagedResult<Medication>.Unpaged(_drugRows));
    }

    private SeanceDictation Stored(SeanceDictation dictation)
    {
        _dictations.Setup(d => d.GetOwningClinicIdAsync(dictation.Id, It.IsAny<CancellationToken>())).ReturnsAsync(ClinicId);
        _dictations.Setup(d => d.GetByIdAsync(dictation.Id, It.IsAny<CancellationToken>())).ReturnsAsync(dictation);
        _storage.Setup(s => s.DownloadAsync(AudioKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(() => new MemoryStream(new byte[] { 0x1A, 0x45, 0xDF, 0xA3 }));
        return dictation;
    }

    private static SeanceDictation AQueued() =>
        SeanceDictation.Create(ClinicId, PatientId, AudioKey, "audio/webm", 60, Now);

    private DictationTranscriptionJob Job() => new(
        _dictations.Object, _storage.Object, _transcriber.Object, _uow.Object, _realtime.Object,
        _actor.Object, _scope.Object, _acts.Object, _drugs.Object, NullLogger<DictationTranscriptionJob>.Instance);

    [Fact]
    public async Task A_Dictation_Is_Written_Out_And_The_Audio_Deleted_After_The_Save()
    {
        var dictation = Stored(AQueued());
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), "dictee.webm", "audio/webm", It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(" Dent 36, carie distale. Coiffage MTA. ");
        var order = new List<string>();
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).Callback(() => order.Add("save")).ReturnsAsync(1);
        _storage.Setup(s => s.DeleteAsync(AudioKey, It.IsAny<CancellationToken>())).Callback(() => order.Add("delete")).Returns(Task.CompletedTask);

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal(DictationStatus.Ready, dictation.Status);
        Assert.Equal("Dent 36, carie distale.\nCoiffage MTA.", dictation.Text);
        Assert.Equal("delete", order.Last());
        Assert.True(order.IndexOf("delete") > order.LastIndexOf("save"));
        _actor.Verify(a => a.RunAs(nameof(DictationTranscriptionJob)), Times.Once);
        _scope.Verify(s => s.UseClinic(ClinicId), Times.Once);
        _realtime.Verify(r => r.NotifyEntityChangedAsync(ClinicId, "dictations", It.IsAny<CancellationToken>()), Times.Once);
    }

    // fiche-from-text Part 3: the model is primed with the cabinet's own words, never another cabinet's.
    [Fact]
    public async Task The_Speech_Worker_Is_Primed_With_This_Cabinets_Acts_And_Drugs()
    {
        var dictation = Stored(AQueued());
        string? sent = null;
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string, string?, CancellationToken>((_, _, _, vocabulary, _) => sent = vocabulary)
            .ReturnsAsync("Détartrage.");

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal("Séance dentaire. Détartrage, Inlay-core, Augmentin.", sent);
        Assert.Equal(DictationStatus.Ready, dictation.Status);
    }

    [Fact]
    public async Task A_Catalogue_That_Cannot_Be_Read_Costs_The_Priming_Never_The_Dictation()
    {
        var dictation = Stored(AQueued());
        _acts.Setup(a => a.GetFilteredAsync(It.IsAny<Guid>(), It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(),
                It.IsAny<PageRequest?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("database down"));
        string? sent = "unset";
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .Callback<Stream, string, string, string?, CancellationToken>((_, _, _, vocabulary, _) => sent = vocabulary)
            .ReturnsAsync("Détartrage.");

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Null(sent);
        Assert.Equal(DictationStatus.Ready, dictation.Status);
    }

    [Fact]
    public async Task Silence_Is_A_Failure_Named_For_What_Happened()
    {
        var dictation = Stored(AQueued());
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("[BLANK_AUDIO]");

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal(DictationStatus.Failed, dictation.Status);
        Assert.Equal(DictationRefusals.NothingHeardCode, dictation.FailureCode);
    }

    [Fact]
    public async Task A_Worker_That_Fails_Puts_It_Back_In_The_Queue_Until_The_Last_Attempt()
    {
        var dictation = Stored(AQueued());
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new SpeechWorkerException("down"));

        for (var attempt = 1; attempt < SeanceDictation.MaxAttempts; attempt++)
        {
            await Job().TranscribeAsync(dictation.Id, CancellationToken.None);
            Assert.Equal(DictationStatus.Queued, dictation.Status);
            Assert.NotNull(dictation.AudioStorageKey);
        }

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal(DictationStatus.Failed, dictation.Status);
        Assert.Equal(DictationRefusals.WorkerFailedCode, dictation.FailureCode);
        _storage.Verify(s => s.DeleteAsync(AudioKey, It.IsAny<CancellationToken>()), Times.Once);
    }

    // « Retirer » while the worker has it: the removal wins, nothing is written back and nobody is told of a draft.
    [Fact]
    public async Task A_Dictation_Removed_While_Being_Written_Out_Stops_The_Job_Quietly()
    {
        var dictation = Stored(AQueued());
        _transcriber.Setup(t => t.TranscribeAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("Détartrage.");
        var saves = 0;
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Returns(() => ++saves == 1 ? Task.FromResult(1) : Task.FromException<int>(new ConflictException("changed")));

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal(2, saves);
        _storage.Verify(s => s.DeleteAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
        _realtime.Verify(r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Dictation_Removed_Before_The_Job_Takes_It_Is_Never_Sent_To_The_Worker()
    {
        var dictation = Stored(AQueued());
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ThrowsAsync(new ConflictException("changed"));

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        _transcriber.VerifyNoOtherCalls();
        _storage.Verify(s => s.DownloadAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Dictation_Already_Written_Out_Is_Left_Alone()
    {
        var dictation = Stored(AQueued());
        dictation.StartAttempt(Now);
        dictation.Complete("Détartrage.");

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        _transcriber.VerifyNoOtherCalls();
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task The_Sweep_Resends_What_Stalled_Gives_Up_After_The_Last_Attempt_And_Purges_The_Old()
    {
        var stalled = AQueued();
        var exhausted = AQueued();
        for (var i = 0; i < SeanceDictation.MaxAttempts; i++)
        {
            exhausted.StartAttempt(Now);
            if (i < SeanceDictation.MaxAttempts - 1) exhausted.Requeue();
        }

        var old = AQueued();
        old.StartAttempt(Now);
        old.Complete("Couronne céramique.");

        _dictations.Setup(d => d.GetStalledAsync(It.IsAny<DateTime?>(), It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { stalled, exhausted });
        _dictations.Setup(d => d.GetPurgeableAsync(It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { old });

        await Sweep().SweepAsync(Now.AddDays(8), CancellationToken.None);

        _scope.Verify(s => s.UseSystemWide(It.IsAny<string>()), Times.Once);
        _jobs.Verify(j => j.Create(
            It.Is<Job>(job => job.Method.Name == nameof(DictationTranscriptionJob.TranscribeAsync) && (Guid)job.Args[0] == stalled.Id),
            It.IsAny<IState>()), Times.Once);
        Assert.Equal(DictationStatus.Failed, exhausted.Status);
        Assert.Null(old.Text);
        _storage.Verify(s => s.DeleteAsync(AudioKey, It.IsAny<CancellationToken>()), Times.Once); // the given-up one's audio
    }
    private DictationSweepJob Sweep(int? timeoutSeconds = null) => new(
        _dictations.Object, _storage.Object, _uow.Object, _jobs.Object, _actor.Object, _scope.Object,
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Dictation:TimeoutSeconds"] = timeoutSeconds?.ToString(),
        }).Build(),
        NullLogger<DictationSweepJob>.Instance);

    // A store (MinIO/S3) failure is not a speech-worker failure, and it must not strand the row « Transcribing ».
    [Fact]
    public async Task An_Object_Store_Failure_Counts_The_Attempt_And_Puts_It_Back_In_The_Queue()
    {
        var dictation = Stored(AQueued());
        _storage.Setup(s => s.DownloadAsync(AudioKey, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("bucket unreachable"));

        await Job().TranscribeAsync(dictation.Id, CancellationToken.None);

        Assert.Equal(DictationStatus.Queued, dictation.Status);
        Assert.Equal(1, dictation.AttemptCount);
        _transcriber.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task A_Shutdown_Leaves_The_Attempt_To_The_Sweep()
    {
        var dictation = Stored(AQueued());
        using var shutdown = new CancellationTokenSource();
        _storage.Setup(s => s.DownloadAsync(AudioKey, It.IsAny<CancellationToken>()))
            .Returns(() => { shutdown.Cancel(); return Task.FromException<Stream>(new OperationCanceledException(shutdown.Token)); });

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Job().TranscribeAsync(dictation.Id, shutdown.Token));

        Assert.Equal(DictationStatus.Transcribing, dictation.Status);
    }

    // While the one worker is busy, the queued rows are a backlog behind it: resending them would only pile duplicates.
    [Fact]
    public async Task The_Sweep_Leaves_The_Queued_Backlog_Alone_While_The_Worker_Is_Busy()
    {
        _dictations.Setup(d => d.IsAnyBeingTranscribedAsync(It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync(true);
        DateTime? queuedBefore = Now;
        _dictations.Setup(d => d.GetStalledAsync(It.IsAny<DateTime?>(), It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .Callback<DateTime?, DateTime, int, CancellationToken>((queued, _, _, _) => queuedBefore = queued)
            .ReturnsAsync(Array.Empty<SeanceDictation>());
        _dictations.Setup(d => d.GetPurgeableAsync(It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<SeanceDictation>());

        await Sweep().SweepAsync(Now, CancellationToken.None);

        Assert.Null(queuedBefore);
    }

    [Fact]
    public async Task The_Sweep_Resends_The_Queued_Ones_Once_The_Worker_Is_Idle()
    {
        DateTime? queuedBefore = null;
        _dictations.Setup(d => d.GetStalledAsync(It.IsAny<DateTime?>(), It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .Callback<DateTime?, DateTime, int, CancellationToken>((queued, _, _, _) => queuedBefore = queued)
            .ReturnsAsync(Array.Empty<SeanceDictation>());
        _dictations.Setup(d => d.GetPurgeableAsync(It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<SeanceDictation>());

        await Sweep().SweepAsync(Now, CancellationToken.None);

        Assert.Equal(Now - DictationSweepJob.QueuedResendAfter, queuedBefore);
    }

    // An attempt is « lost » only past the worker's own timeout: a slower configured worker is not resent mid-job.
    [Theory]
    [InlineData(null, 15)]   // default 10 min + 5
    [InlineData(1800, 35)]   // 30 min + 5
    public async Task The_Sweep_Waits_For_The_Configured_Worker_Timeout_Before_Resending_A_Taken_One(
        int? timeoutSeconds, int expectedMinutes)
    {
        DateTime? takenBefore = null;
        DateTime? busySince = null;
        _dictations.Setup(d => d.IsAnyBeingTranscribedAsync(It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .Callback<DateTime, CancellationToken>((since, _) => busySince = since)
            .ReturnsAsync(false);
        _dictations.Setup(d => d.GetStalledAsync(It.IsAny<DateTime?>(), It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .Callback<DateTime?, DateTime, int, CancellationToken>((_, taken, _, _) => takenBefore = taken)
            .ReturnsAsync(Array.Empty<SeanceDictation>());
        _dictations.Setup(d => d.GetPurgeableAsync(It.IsAny<DateTime>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<SeanceDictation>());

        await Sweep(timeoutSeconds).SweepAsync(Now, CancellationToken.None);

        Assert.Equal(Now.AddMinutes(-expectedMinutes), takenBefore);
        Assert.Equal(takenBefore, busySince);
    }
}
