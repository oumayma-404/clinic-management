using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// <c>features/legacy-import-missing-check</c> — « Séparer »'s history half: lines the import put on the wrong one of
/// two namesakes move to the right patient, all or nothing, and a retry after a lost answer moves nothing twice.
/// </summary>
public class MoveLegacyHistoryTests
{
    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<IPatientLegacyHistoryRepository> _history = new();
    private readonly Mock<ICurrentClinicResolver> _clinicResolver = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private readonly List<PatientLegacyHistoryEntry> _stored = new();

    public MoveLegacyHistoryTests()
    {
        _clinicResolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Success(PatientTestData.ClinicId));
        _history.Setup(h => h.GetByPatientAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid patientId, CancellationToken _) => _stored.Where(e => e.PatientId == patientId).ToList());
        _history.Setup(h => h.GetTrackedByIdsAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IReadOnlyCollection<Guid> ids, CancellationToken _) =>
                _stored.Where(e => ids.Contains(e.Id)).OrderBy(e => e.Position).ThenBy(e => e.Id).ToList());
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>())).ReturnsAsync(1);
    }

    private MovePatientLegacyHistoryCommandHandler Handler() =>
        new(_patients.Object, _history.Object, _clinicResolver.Object, _uow.Object);

    private Patient Patient(Guid? clinicId = null)
    {
        var patient = PatientTestData.Patient(clinicId ?? PatientTestData.ClinicId);
        _patients.Setup(r => r.GetByIdAsync(patient.Id, It.IsAny<CancellationToken>())).ReturnsAsync(patient);
        return patient;
    }

    private PatientLegacyHistoryEntry Line(Patient owner, string title, int position, Guid? clinicId = null)
    {
        var entry = new PatientLegacyHistoryEntry(
            Guid.NewGuid(), owner.Id, clinicId ?? owner.ClinicId, new DateOnly(2023, 4, 12),
            "Consultation", title, null, position);
        _stored.Add(entry);
        return entry;
    }

    private Task<Result<int>> Move(Patient from, Patient to, params PatientLegacyHistoryEntry[] lines) =>
        Handler().Handle(new MovePatientLegacyHistoryCommand
        {
            PatientId = from.Id,
            ToPatientId = to.Id,
            EntryIds = lines.Select(l => l.Id).ToList(),
        }, CancellationToken.None);

    [Fact]
    public async Task Lines_Move_After_The_Targets_Own_In_Their_Original_Order()
    {
        var a = Patient();
        var b = Patient();
        Line(a, "A — détartrage", 0);
        var b1 = Line(a, "B — extraction 36", 1);
        var b2 = Line(a, "B — contrôle", 2);
        Line(b, "B — déjà là", 0);

        var result = await Move(a, b, b2, b1);

        Assert.True(result.IsSuccess);
        Assert.Equal(2, result.Value);
        Assert.Equal(b.Id, b1.PatientId);
        Assert.Equal(b.Id, b2.PatientId);
        Assert.Equal(1, b1.Position);
        Assert.Equal(2, b2.Position);
        Assert.Single(_stored, e => e.PatientId == a.Id);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Retry_After_A_Lost_Answer_Moves_Nothing_Twice()
    {
        var a = Patient();
        var b = Patient();
        var line = Line(a, "B — extraction 36", 0);

        await Move(a, b, line);
        var again = await Move(a, b, line);

        Assert.True(again.IsSuccess);
        Assert.Equal(0, again.Value);
        Assert.Equal(b.Id, line.PatientId);
        Assert.Equal(0, line.Position);
    }

    [Fact]
    public async Task A_Line_Of_A_Third_Patient_Refuses_The_Whole_Move()
    {
        var a = Patient();
        var b = Patient();
        var c = Patient();
        var ours = Line(a, "B — extraction 36", 0);
        var theirs = Line(c, "C — couronne", 0);

        var result = await Move(a, b, ours, theirs);

        Assert.True(result.IsFailure);
        Assert.Equal(LegacyHistoryMoveRefusals.ForeignLinesCode, result.Code);
        Assert.Equal(a.Id, ours.PatientId);
        Assert.Equal(c.Id, theirs.PatientId);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task An_Unknown_Line_Refuses_The_Whole_Move()
    {
        var a = Patient();
        var b = Patient();
        var ours = Line(a, "B — extraction 36", 0);

        var result = await Handler().Handle(new MovePatientLegacyHistoryCommand
        {
            PatientId = a.Id, ToPatientId = b.Id, EntryIds = { ours.Id, Guid.NewGuid() },
        }, CancellationToken.None);

        Assert.Equal(LegacyHistoryMoveRefusals.ForeignLinesCode, result.Code);
        Assert.Equal(a.Id, ours.PatientId);
    }

    [Fact]
    public async Task Another_Clinics_Target_Reads_As_Not_Found_And_Nothing_Moves()
    {
        var a = Patient();
        var elsewhere = Patient(PatientTestData.OtherClinicId);
        var line = Line(a, "B — extraction 36", 0);

        var result = await Move(a, elsewhere, line);

        Assert.True(result.IsFailure);
        Assert.Equal("Patient introuvable.", result.Error);
        Assert.Equal(a.Id, line.PatientId);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task An_Archived_Target_Is_Refused_By_Name()
    {
        var a = Patient();
        var b = Patient();
        b.Archive("doublon");
        var line = Line(a, "B — extraction 36", 0);

        var result = await Move(a, b, line);

        Assert.Equal(LegacyHistoryMoveRefusals.TargetArchivedCode, result.Code);
        Assert.Equal(a.Id, line.PatientId);
    }

    [Fact]
    public async Task The_Same_Patient_Or_No_Line_Is_Refused()
    {
        var a = Patient();
        var line = Line(a, "B — extraction 36", 0);

        var same = await Move(a, a, line);
        var empty = await Move(a, Patient());

        Assert.Equal(LegacyHistoryMoveRefusals.SamePatientCode, same.Code);
        Assert.True(empty.IsFailure);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Neither_Patient_Row_Is_Written()
    {
        var a = Patient();
        var b = Patient();
        var line = Line(a, "B — extraction 36", 0);

        await Move(a, b, line);

        _patients.Verify(r => r.UpdateAsync(It.IsAny<Patient>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
