using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Dictations;
using ClinicManagement.Application.Features.Dictations.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.ValueObjects;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace ClinicManagement.UnitTests.Features.Dictations;

/// <summary>
/// Storing a dictation (<c>features/seance-dictation</c>). Most cases are about what must NOT happen: an installation
/// with no speech worker stores nothing, another clinic's patient reads as not found, a renamed PNG never reaches the
/// store, and a failed save does not leave the audio behind (the store-then-persist rule).
/// </summary>
public class CreateDictationCommandTests
{
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private const string StoredKey = "clinics/aaaaaaaa/dictation";

    /// <summary>The four bytes every WebM file starts with (EBML), then some padding.</summary>
    private static readonly byte[] Webm = { 0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42 };

    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<ISeanceDictationRepository> _dictations = new();
    private readonly Mock<IFileStorage> _storage = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly Mock<ICurrentClinicResolver> _clinic = new();
    private readonly Mock<IDictationAvailability> _availability = new();

    public CreateDictationCommandTests()
    {
        _availability.SetupGet(a => a.IsConfigured).Returns(true);
        _availability.Setup(a => a.IsReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(true);
        _clinic.Setup(c => c.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>())).ReturnsAsync(APatient(ClinicId));
        _storage.Setup(s => s.UploadAsync(It.IsAny<Stream>(), It.IsAny<string>(), ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(StoredKey);
    }

    [Fact]
    public async Task A_Dictation_Is_Stored_Under_The_Clinic_And_Queued()
    {
        SeanceDictation? added = null;
        _dictations.Setup(d => d.AddAsync(It.IsAny<SeanceDictation>(), It.IsAny<CancellationToken>()))
            .Callback<SeanceDictation, CancellationToken>((d, _) => added = d);

        var result = await Handler().Handle(ACommand(), CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal("Queued", result.Value!.Status);
        Assert.NotNull(added);
        Assert.Equal(StoredKey, added!.AudioStorageKey);
        Assert.Equal("audio/webm", added.AudioContentType);
        Assert.Equal(ClinicId, added.ClinicId);
        _storage.Verify(s => s.UploadAsync(It.IsAny<Stream>(), "audio/webm", ClinicId, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task An_Installation_With_No_Worker_Stores_Nothing()
    {
        _availability.SetupGet(a => a.IsConfigured).Returns(false);

        var result = await Handler().Handle(ACommand(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DictationRefusals.UnavailableCode, result.Code);
        AssertNothingStored();
    }

    // Stored while nobody can write it out, a dictation would wait on the patient; the browser keeps it instead.
    [Fact]
    public async Task A_Worker_That_Does_Not_Answer_Stores_Nothing_And_Says_So()
    {
        _availability.Setup(a => a.IsReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(false);

        var result = await Handler().Handle(ACommand(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DictationRefusals.WorkerUnreachableCode, result.Code);
        Assert.Equal(DictationRefusals.WorkerUnreachable, result.Error);
        AssertNothingStored();
    }

    [Fact]
    public async Task Another_Clinics_Patient_Reads_As_Not_Found()
    {
        _patients.Setup(p => p.GetByIdAsync(PatientId, It.IsAny<CancellationToken>())).ReturnsAsync(APatient(OtherClinicId));

        var result = await Handler().Handle(ACommand(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("Patient introuvable.", result.Error);
        AssertNothingStored();
    }

    [Fact]
    public async Task A_Dictation_Longer_Than_Three_Minutes_Is_Refused_Before_Anything_Is_Stored()
    {
        var result = await Handler().Handle(ACommand(durationSeconds: 400), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(DictationRefusals.TooLongCode, result.Code);
        AssertNothingStored();
    }

    [Fact]
    public async Task A_File_That_Is_Not_Audio_Is_Refused_By_Its_Bytes()
    {
        var png = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00 };

        var result = await Handler().Handle(ACommand(bytes: png), CancellationToken.None);

        Assert.True(result.IsFailure);
        AssertNothingStored();
    }

    [Fact]
    public async Task A_Failed_Save_Deletes_The_Audio_It_Just_Stored()
    {
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ThrowsAsync(new InvalidOperationException("db down"));

        var result = await Handler().Handle(ACommand(), CancellationToken.None);

        Assert.True(result.IsFailure);
        _storage.Verify(s => s.DeleteAsync(StoredKey, It.IsAny<CancellationToken>()), Times.Once);
    }

    private void AssertNothingStored()
    {
        _storage.Verify(s => s.UploadAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<Guid>(), It.IsAny<CancellationToken>()), Times.Never);
        _dictations.Verify(d => d.AddAsync(It.IsAny<SeanceDictation>(), It.IsAny<CancellationToken>()), Times.Never);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    private CreateDictationCommandHandler Handler() => new(
        _patients.Object, _dictations.Object, _storage.Object, _uow.Object, _clinic.Object, _availability.Object,
        NullLogger<CreateDictationCommandHandler>.Instance);

    private static CreateDictationCommand ACommand(int durationSeconds = 72, byte[]? bytes = null)
    {
        var content = bytes ?? Webm;
        return new CreateDictationCommand
        {
            PatientId = PatientId,
            FileName = "dictee.webm",
            FileSize = content.Length,
            Audio = new MemoryStream(content),
            DurationSeconds = durationSeconds,
        };
    }

    private static Patient APatient(Guid clinicId) => new(
        PatientId, clinicId, "Sami", "Kefi", new DateTime(1990, 1, 1, 0, 0, 0, DateTimeKind.Utc), "M",
        new Email("sami@example.tn"), new PhoneNumber("+21620000000"));
}
