using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Application.Features.Dictations.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Features.Dictations;

/// <summary>
/// « Ignorer » / « Retirer ». A dictation still waiting for a worker that is down must be removable, or it sits on
/// the patient for good; its audio goes once the removal is saved, never before.
/// </summary>
public class DiscardDictationCommandTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime Now = new(2026, 12, 5, 18, 28, 0, DateTimeKind.Utc);
    private const string AudioKey = "clinics/a/dictation";

    private readonly Mock<ISeanceDictationRepository> _dictations = new();
    private readonly Mock<IFileStorage> _storage = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Mock<ICurrentClinicResolver> _clinic = new();

    public DiscardDictationCommandTests()
    {
        _clinic.Setup(c => c.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
    }

    [Fact]
    public async Task A_Waiting_Dictation_Is_Removed_And_Its_Audio_Deleted_After_The_Save()
    {
        var dictation = Stored(SeanceDictation.Create(ClinicId, PatientId, AudioKey, "audio/webm", 16, Now));
        var order = new List<string>();
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).Callback(() => order.Add("save")).ReturnsAsync(1);
        _storage.Setup(s => s.DeleteAsync(AudioKey, It.IsAny<CancellationToken>())).Callback(() => order.Add("delete")).Returns(Task.CompletedTask);

        var result = await Handler().Handle(new DiscardDictationCommand(dictation.Id), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(DictationStatus.Discarded, dictation.Status);
        Assert.Null(dictation.AudioStorageKey);
        Assert.Equal(new[] { "save", "delete" }, order);
    }

    [Fact]
    public async Task A_Failed_Save_Keeps_The_Audio()
    {
        var dictation = Stored(SeanceDictation.Create(ClinicId, PatientId, AudioKey, "audio/webm", 16, Now));
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ThrowsAsync(new InvalidOperationException("db down"));

        var result = await Handler().Handle(new DiscardDictationCommand(dictation.Id), CancellationToken.None);

        Assert.True(result.IsFailure);
        _storage.Verify(s => s.DeleteAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Dictation_Already_On_A_Saved_Fiche_Is_Refused()
    {
        var dictation = SeanceDictation.Create(ClinicId, PatientId, AudioKey, "audio/webm", 16, Now);
        dictation.StartAttempt(Now);
        dictation.Complete("Détartrage.");
        dictation.MarkUsed();
        Stored(dictation);

        var result = await Handler().Handle(new DiscardDictationCommand(dictation.Id), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DictationRefusals.NotReadyCode, result.Code);
        Assert.Equal(DictationStatus.Used, dictation.Status);
    }

    [Fact]
    public async Task Another_Clinics_Dictation_Reads_As_Not_Found()
    {
        var dictation = Stored(SeanceDictation.Create(OtherClinicId, PatientId, AudioKey, "audio/webm", 16, Now));

        var result = await Handler().Handle(new DiscardDictationCommand(dictation.Id), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DictationRefusals.NotFoundCode, result.Code);
        Assert.Equal(DictationStatus.Queued, dictation.Status);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        _storage.Verify(s => s.DeleteAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    private SeanceDictation Stored(SeanceDictation dictation)
    {
        _dictations.Setup(d => d.GetByIdAsync(dictation.Id, It.IsAny<CancellationToken>())).ReturnsAsync(dictation);
        return dictation;
    }

    private DictationReviewCommandHandler Handler() => new(
        _dictations.Object, _storage.Object, _uow.Object, _clinic.Object, NullLogger<DictationReviewCommandHandler>.Instance);
}
