using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Application.Features.Patients.Import;
using ClinicManagement.Domain.Entities;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// « N° patient » is given by the database and never typed: no write door accepts one, and the read hands back what the
/// database gave.
/// </summary>
public class PatientNumberInputTests
{
    [Fact]
    public void No_Create_Update_Or_Import_Input_Carries_A_Number()
    {
        Assert.Null(typeof(CreatePatientCommand).GetProperty(nameof(Patient.Number)));
        Assert.Null(typeof(UpdatePatientCommand).GetProperty(nameof(Patient.Number)));
        Assert.DoesNotContain(nameof(Patient.Number), Enum.GetNames<PatientImportField>());
    }

    [Fact]
    public void The_Dto_Carries_The_Number_The_Database_Gave()
    {
        var patient = new Patient(Guid.NewGuid(), Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"), "Amine", "Ben Salah",
            dateOfBirth: null, gender: "Male");
        typeof(Patient).GetProperty(nameof(Patient.Number))!.SetValue(patient, 247);

        Assert.Equal(247, patient.ToDto().Number);
    }
}
