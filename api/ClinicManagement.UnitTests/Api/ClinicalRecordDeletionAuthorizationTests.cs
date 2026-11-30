using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using ClinicManagement.API.Controllers;
using ClinicManagement.Application.Common.Authorization;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// Pins who may delete from the clinical record: every clinic role, the secretary included (owner's call,
/// 2026-11-28 — it was admin, doctor and gestionnaire until then). The deletes inherit the class's
/// <c>AnyClinicRole</c>; a method-level policy here would silently take the action back from reception.
/// </summary>
public class ClinicalRecordDeletionAuthorizationTests
{
    public static TheoryData<Type, string> DeleteActions() => new()
    {
        { typeof(DentalRecordsController), nameof(DentalRecordsController.DeleteDentalRecord) },
        { typeof(MedicalDocumentsController), nameof(MedicalDocumentsController.DeleteDocument) },
        { typeof(PatientMedicalHistoryController), nameof(PatientMedicalHistoryController.DeleteMedicalHistory) },
        { typeof(PatientFamilyHistoryController), nameof(PatientFamilyHistoryController.DeleteFamilyHistory) },
    };

    [Theory]
    [MemberData(nameof(DeleteActions))]
    public void Deleting_From_The_Clinical_Record_Is_Open_To_Every_Clinic_Role(Type controller, string action)
    {
        var method = controller.GetMethod(action)
            ?? throw new InvalidOperationException($"{controller.Name}.{action} no longer exists.");
        var authorize = method.GetCustomAttribute<AuthorizeAttribute>();

        Assert.True(authorize is null || string.IsNullOrEmpty(authorize.Policy));
        Assert.Equal(AuthorizationPolicies.AnyClinicRole, controller.GetCustomAttribute<AuthorizeAttribute>()!.Policy);
    }
}
