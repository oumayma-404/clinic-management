using System.Reflection;
using ClinicManagement.API.Controllers;
using ClinicManagement.Application.Common.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// Guard for the catalogue controllers and the two clinic-wide settings pinned below.
///
/// <para>The catalogues (actes, procedure types, médicaments) used to be admin-only; since the owner's call of
/// 2026-11-28 every clinic role edits them, the secretary included. The rule is stated over the whole controller
/// set rather than per action, so a new catalogue write cannot quietly come back admin-gated either.</para>
/// </summary>
public class AdminSurfaceCoverageTests
{
    /// <summary>Controllers whose write endpoints configure the clinic's shared catalogs.</summary>
    private static readonly Type[] CatalogControllers =
    {
        typeof(ProcedureTypesController),
        typeof(DentalActsController),
        typeof(MedicationsController),
    };

    /// <summary>Individual endpoints outside the catalogs that stay gated. Pinned by name.</summary>
    public static TheoryData<Type, string> GatedActions() => new()
    {
        // Rewriting the practitioner roster — was reachable by a secretary.
        { typeof(ClinicsController), nameof(ClinicsController.UpdateDoctors) },
        // Clinic-wide recall interval — its doc comment claimed "Admin-editable" while enforcing nothing.
        { typeof(RecallController), nameof(RecallController.SetSettings) },
    };

    private static bool IsMutating(MethodInfo method) =>
        method.GetCustomAttribute<HttpPostAttribute>() is not null
        || method.GetCustomAttribute<HttpPutAttribute>() is not null
        || method.GetCustomAttribute<HttpPatchAttribute>() is not null
        || method.GetCustomAttribute<HttpDeleteAttribute>() is not null;

    /// <summary>Public actions declared on the controller itself (not inherited helpers).</summary>
    private static IEnumerable<MethodInfo> Actions(Type controller) =>
        controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => !m.IsSpecialName);

    /// <summary>True when the action requires an admin-or-gestionnaire policy, on the method or the class.</summary>
    private static bool RequiresAdmin(MethodInfo method) =>
        method.GetCustomAttributes<AuthorizeAttribute>()
            .Concat(method.DeclaringType!.GetCustomAttributes<AuthorizeAttribute>())
            .Any(a => a.Policy is AuthorizationPolicies.AdminOnly or AuthorizationPolicies.AdminOrManager);

    [Fact]
    public void Every_catalog_write_is_open_to_every_clinic_role() // owner's call, 2026-11-28
    {
        var writes = CatalogControllers.SelectMany(Actions).Where(IsMutating).ToList();
        Assert.NotEmpty(writes);

        var gated = writes
            .Where(m => m.GetCustomAttribute<AuthorizeAttribute>() is { Policy: { Length: > 0 } })
            .Select(m => $"{m.DeclaringType!.Name}.{m.Name}")
            .OrderBy(n => n)
            .ToList();

        Assert.True(gated.Count == 0,
            "These catalogue writes carry a method-level policy; every clinic role may edit the catalogues:\n  "
            + string.Join("\n  ", gated));
        Assert.All(CatalogControllers, c =>
            Assert.Equal(AuthorizationPolicies.AnyClinicRole, c.GetCustomAttribute<AuthorizeAttribute>()!.Policy));
    }

    [Theory]
    [MemberData(nameof(GatedActions))]
    public void Clinic_wide_configuration_endpoints_are_admin_gated(Type controller, string actionName) // [AC-7.1][AC-7.3]
    {
        var action = Actions(controller).Single(m => m.Name == actionName);

        Assert.True(
            RequiresAdmin(action),
            $"{controller.Name}.{actionName} changes clinic-wide configuration and must stay admin-gated.");
    }

    [Fact]
    public void Catalog_read_endpoints_are_not_admin_gated() // reads stay open to all staff
    {
        var overGated = CatalogControllers
            .SelectMany(Actions)
            .Where(m => m.GetCustomAttribute<HttpGetAttribute>() is not null)
            .Where(RequiresAdmin)
            .Select(m => $"{m.DeclaringType!.Name}.{m.Name}")
            .ToList();

        Assert.True(
            overGated.Count == 0,
            "These catalog READ endpoints are admin-gated, which blocks ordinary clinical work:\n  "
            + string.Join("\n  ", overGated));
    }

    [Fact]
    public void The_pinned_action_names_still_exist() // a rename must not silently empty this guard
    {
        foreach (var row in GatedActions())
        {
            var controller = (Type)row[0];
            var actionName = (string)row[1];

            Assert.Single(Actions(controller).Where(m => m.Name == actionName));
        }
    }
}
