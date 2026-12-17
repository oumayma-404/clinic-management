using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Microsoft.EntityFrameworkCore;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// A patient brought over from the practice's previous software keeps his dossier number as his « N° »
/// (<c>features/opendental-migration</c>). The door is <see cref="CreatePatientCommand.ImportedNumber"/>: only the
/// cabinet's admin or gestionnaire, a number in range, never one already held. Without it, nothing changes.
/// </summary>
public class PatientImportedNumberTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private const string Auth0Sub = "local|importer";

    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<IClinicContext> _clinicContext = new();
    private readonly Mock<IUserRepository> _users = new();
    private readonly Mock<IUnitOfWork> _uow = new();
    private Patient? _added;

    public PatientImportedNumberTests()
    {
        _clinicContext.Setup(c => c.GetUserId()).Returns(Auth0Sub);
        Caller(User.RoleAdmin);
        _patients.Setup(r => r.GetIdentitiesAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<PatientIdentity>());
        _patients.Setup(r => r.NumberTakenAsync(It.IsAny<Guid>(), It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        _patients.Setup(r => r.AddAsync(It.IsAny<Patient>(), It.IsAny<CancellationToken>()))
            .Callback<Patient, CancellationToken>((p, _) => _added = p)
            .ReturnsAsync((Patient p, CancellationToken _) => p);
    }

    [Theory]
    [InlineData(User.RoleAdmin)]
    [InlineData(User.RoleManager)]
    public async Task The_Old_Number_Becomes_The_Patients_Number(string role)
    {
        Caller(role);

        var result = await CreateAsync(12388);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(12388, _added!.Number);
        Assert.Equal(12388, result.Value!.Number);
        _patients.Verify(r => r.NumberTakenAsync(ClinicId, 12388, It.IsAny<CancellationToken>()), Times.Once);
    }

    // The ordinary path is untouched: no number sent, none asked about, the database gives the next one.
    [Fact]
    public async Task Without_An_Imported_Number_Nothing_Changes()
    {
        Caller(User.RoleSecretary);

        var result = await CreateAsync(importedNumber: null);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(0, _added!.Number);
        _patients.Verify(r => r.NumberTakenAsync(It.IsAny<Guid>(), It.IsAny<int>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Theory]
    [InlineData(User.RoleSecretary)]
    [InlineData(User.RoleDoctor)]
    public async Task Only_Whoever_Runs_The_Clinic_May_Send_One(string role)
    {
        Caller(role);

        var result = await CreateAsync(12388);

        Assert.True(result.IsFailure);
        AssertNothingWritten();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-5)]
    [InlineData(Patient.MaxImportedNumber + 1)]
    public async Task A_Number_Out_Of_Range_Is_Refused(int number)
    {
        var result = await CreateAsync(number);

        Assert.True(result.IsFailure);
        AssertNothingWritten();
    }

    // The importer reads this code as « already created » — the old number is unique in the old software too.
    [Fact]
    public async Task A_Number_Already_Held_Is_Refused_With_Its_Code()
    {
        _patients.Setup(r => r.NumberTakenAsync(ClinicId, 42, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        var result = await CreateAsync(42);

        Assert.True(result.IsFailure);
        Assert.Equal(CreatePatientCommand.NumberTakenCode, result.Code);
        Assert.Contains("42", result.Error!);
        AssertNothingWritten();
    }

    // Taken between the check and the save: the unique constraint decides, and the answer is the same code rather
    // than « une erreur est survenue ».
    [Fact]
    public async Task A_Race_On_The_Number_Answers_The_Same_Code()
    {
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateException("duplicate key",
                new Npgsql.PostgresException("duplicate key", "ERROR", "ERROR", "23505")));

        var result = await CreateAsync(42);

        Assert.True(result.IsFailure);
        Assert.Equal(CreatePatientCommand.NumberTakenCode, result.Code);
    }

    // A unique violation on an ordinary create is not a number problem, and must not be reported as one.
    [Fact]
    public async Task A_Unique_Violation_Without_An_Imported_Number_Stays_Generic()
    {
        _uow.Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new DbUpdateException("duplicate key",
                new Npgsql.PostgresException("duplicate key", "ERROR", "ERROR", "23505")));

        var result = await CreateAsync(importedNumber: null);

        Assert.True(result.IsFailure);
        Assert.NotEqual(CreatePatientCommand.NumberTakenCode, result.Code);
    }

    [Fact]
    public void The_Entity_Takes_A_Number_Once()
    {
        var patient = new Patient(Guid.NewGuid(), ClinicId, "Amine", "Ben Salah", dateOfBirth: null, gender: "Male");

        patient.AdoptImportedNumber(7);

        Assert.Equal(7, patient.Number);
        Assert.Throws<InvalidOperationException>(() => patient.AdoptImportedNumber(8));
    }

    // ---------------------------------------------------------------- helpers

    private void Caller(string role) =>
        _users.Setup(r => r.GetByAuth0SubAsync(Auth0Sub, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new User(Auth0Sub, ClinicId, role, "import@clinic.tn", "Import"));

    private void AssertNothingWritten()
    {
        _patients.Verify(r => r.AddAsync(It.IsAny<Patient>(), It.IsAny<CancellationToken>()), Times.Never);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    private async Task<Result<PatientDto>> CreateAsync(int? importedNumber)
    {
        var command = new CreatePatientCommand
        {
            FirstName = "Sonia",
            LastName = "Bel Hadj",
            Gender = "F",
            ImportedNumber = importedNumber,
        };
        var handler = new CreatePatientCommandHandler(
            _patients.Object, _users.Object, _clinicContext.Object, _uow.Object);
        return await handler.Handle(command, CancellationToken.None);
    }
}
