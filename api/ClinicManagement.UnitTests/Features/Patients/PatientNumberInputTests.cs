using ClinicManagement.Application.Features.Patients;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Application.Features.Patients.Import;
using ClinicManagement.Domain.Entities;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Patients;

/// <summary>
/// « N° patient » is given by the database and never typed. One door takes a number, and only one: the
/// <see cref="CreatePatientCommand.ImportedNumber"/> an import sends to keep the old software's dossier number
/// (<c>features/opendental-migration</c>). Update and the CSV import never carry one.
/// </summary>
public class PatientNumberInputTests
{
    [Fact]
    public void No_Update_Or_Csv_Import_Input_Carries_A_Number()
    {
        Assert.Null(typeof(UpdatePatientCommand).GetProperty(nameof(Patient.Number)));
        Assert.Null(typeof(UpdatePatientCommand).GetProperty(nameof(CreatePatientCommand.ImportedNumber)));
        Assert.DoesNotContain(nameof(Patient.Number), Enum.GetNames<PatientImportField>());
        Assert.DoesNotContain(nameof(CreatePatientCommand.ImportedNumber), Enum.GetNames<PatientImportField>());
    }

    // Create carries exactly one number-shaped input, under a name that says where it comes from. A `Number` beside it
    // would be a second door that skips the gate in the handler.
    [Fact]
    public void Create_Carries_Only_The_Gated_Imported_Number()
    {
        Assert.Null(typeof(CreatePatientCommand).GetProperty(nameof(Patient.Number)));

        var numberish = typeof(CreatePatientCommand).GetProperties()
            .Where(p => p.Name.Contains("Number", StringComparison.Ordinal)
                        && (p.PropertyType == typeof(int) || p.PropertyType == typeof(int?)))
            .Select(p => p.Name)
            .ToList();

        Assert.Equal(new[] { nameof(CreatePatientCommand.ImportedNumber) }, numberish);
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
