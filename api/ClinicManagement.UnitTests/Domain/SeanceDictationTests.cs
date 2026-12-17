using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>
/// « Dictée de séance » (<c>features/seance-dictation</c>): the dictation row's life. The load-bearing properties are
/// that the audio key is dropped the moment the audio's work is done (written out, failed or purged), and that a
/// draft can only reach « Used » from « Ready » — a dictation still being written out has nothing to add to a fiche.
/// </summary>
public class SeanceDictationTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime Now = new(2026, 11, 18, 10, 0, 0, DateTimeKind.Utc);

    private static SeanceDictation AQueued() =>
        SeanceDictation.Create(ClinicId, PatientId, "clinics/a/key", "audio/webm", 72, Now);

    [Fact]
    public void A_New_Dictation_Is_Queued_With_Its_Audio()
    {
        var dictation = AQueued();

        Assert.Equal(DictationStatus.Queued, dictation.Status);
        Assert.Equal("clinics/a/key", dictation.AudioStorageKey);
        Assert.True(dictation.AwaitsTranscription);
        Assert.Equal(0, dictation.AttemptCount);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(SeanceDictation.MaxDurationSeconds + 1)]
    public void A_Duration_Outside_The_Limit_Is_Refused(int seconds)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() =>
            SeanceDictation.Create(ClinicId, PatientId, "k", "audio/webm", seconds, Now));
    }

    [Fact]
    public void Completing_Drops_The_Audio_Key_And_Keeps_The_Text()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);

        dictation.Complete("36 : carie distale.\nCoiffage MTA.");

        Assert.Equal(DictationStatus.Ready, dictation.Status);
        Assert.Null(dictation.AudioStorageKey);
        Assert.Equal("36 : carie distale.\nCoiffage MTA.", dictation.Text);
        Assert.Equal(1, dictation.AttemptCount);
    }

    [Fact]
    public void An_Empty_Text_Is_A_Failure_Not_A_Draft()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);

        Assert.Throws<ArgumentException>(() => dictation.Complete("   "));
    }

    [Fact]
    public void Failing_Drops_The_Audio_Key_And_Records_The_Code()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);

        dictation.Fail("dictation_nothing_heard");

        Assert.Equal(DictationStatus.Failed, dictation.Status);
        Assert.Null(dictation.AudioStorageKey);
        Assert.Equal("dictation_nothing_heard", dictation.FailureCode);
    }

    [Fact]
    public void A_Requeued_Attempt_Can_Be_Taken_Again_And_Counts()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);
        dictation.Requeue();
        dictation.StartAttempt(Now.AddMinutes(3));

        Assert.Equal(DictationStatus.Transcribing, dictation.Status);
        Assert.Equal(2, dictation.AttemptCount);
        Assert.Equal(Now.AddMinutes(3), dictation.AttemptStartedAt);
    }

    [Fact]
    public void Only_A_Ready_Draft_Can_Be_Marked_Used_And_Twice_Changes_Nothing()
    {
        var waiting = AQueued();
        Assert.Throws<InvalidOperationException>(() => waiting.MarkUsed());

        var ready = AQueued();
        ready.StartAttempt(Now);
        ready.Complete("Détartrage.");
        ready.MarkUsed();
        ready.MarkUsed();

        Assert.Equal(DictationStatus.Used, ready.Status);
    }

    // A worker that is down would otherwise leave a waiting dictation on the patient with no way to remove it.
    [Fact]
    public void A_Dictation_Still_Waiting_For_The_Worker_Can_Be_Removed_And_Names_No_Audio_After()
    {
        var queued = AQueued();
        queued.Discard();
        Assert.Equal(DictationStatus.Discarded, queued.Status);
        Assert.Null(queued.AudioStorageKey);
        Assert.False(queued.AwaitsTranscription);

        var transcribing = AQueued();
        transcribing.StartAttempt(Now);
        transcribing.Discard();
        Assert.Equal(DictationStatus.Discarded, transcribing.Status);
        Assert.Null(transcribing.AudioStorageKey);

        var failed = AQueued();
        failed.StartAttempt(Now);
        failed.Fail("dictation_worker_failed");
        failed.Discard();
        failed.Discard();
        Assert.Equal(DictationStatus.Discarded, failed.Status);
    }

    [Fact]
    public void A_Dictation_Already_On_A_Saved_Fiche_Cannot_Be_Discarded()
    {
        var used = AQueued();
        used.StartAttempt(Now);
        used.Complete("Détartrage.");
        used.MarkUsed();

        Assert.Throws<InvalidOperationException>(() => used.Discard());
        Assert.Equal(DictationStatus.Used, used.Status);
    }

    [Fact]
    public void A_Finished_Dictation_Cannot_Be_Transcribed_Again()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);
        dictation.Complete("Extraction 48.");

        Assert.False(dictation.AwaitsTranscription);
        Assert.Throws<InvalidOperationException>(() => dictation.StartAttempt(Now));
    }

    [Fact]
    public void Purging_Keeps_The_Row_But_Drops_Text_And_Audio()
    {
        var dictation = AQueued();
        dictation.StartAttempt(Now);
        dictation.Complete("Radio rétro-alvéolaire.");

        dictation.Purge();

        Assert.Null(dictation.Text);
        Assert.Null(dictation.AudioStorageKey);
        Assert.Equal(DictationStatus.Ready, dictation.Status);
    }
}
