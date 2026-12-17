using System.Reflection;
using System.Text.RegularExpressions;
using ClinicManagement.API.Controllers;
using ClinicManagement.UnitTests.Common;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing.Template;
using Xunit;

namespace ClinicManagement.UnitTests.Features.LabOrders;

/// <summary>
/// <c>lab-order-fitting-booking</c> — the derived guards for the two places this feature could be wired to one call site
/// out of several (`fixes-dont-propagate`), plus the one route that shares a segment with <c>{id}</c>.
/// </summary>
public class LabOrderFittingCoverageTests
{
    private static DirectoryInfo ApplicationSources => new(Path.Combine(SolutionSources.Root().FullName, "ClinicManagement.Application"));

    /// <summary>Production sources with comments blanked, so a doc comment naming the projection is not a call.</summary>
    private static IEnumerable<(string file, string source)> SourceFiles(DirectoryInfo root) =>
        SolutionSources.CsFiles(root).Select(f => (f, SolutionSources.WithoutComments(File.ReadAllText(f))));

    // ── every bon read-back carries its pose ──────────────────────────────────────────────────────────────────

    /// <summary>A request whose answer is (or holds) a <c>LabWorkOrderDto</c>.</summary>
    private static readonly Regex ReturnsALabWorkOrderDto = new(@"IRequest<[^;{]*LabWorkOrderDto", RegexOptions.Compiled);

    /// <summary>
    /// Every handler answering with a bon goes through <c>LabOrderFittingProjection</c>. One that does not serves
    /// « À planifier » for a booked bon — and the lab page repaints the row from that very response, so a status
    /// change would wipe the pose off the screen with no error anywhere.
    /// </summary>
    [Fact]
    public void Every_Producer_Of_A_Lab_Work_Order_Dto_Applies_The_Fitting_Projection()
    {
        var producers = SourceFiles(ApplicationSources)
            .Where(f => ReturnsALabWorkOrderDto.IsMatch(f.source))
            .ToList();

        // Non-vacuity: create · update · status · « Rattacher au RDV » · the list.
        Assert.True(producers.Count >= 5, $"Expected at least 5 LabWorkOrderDto producers, found {producers.Count}.");

        var missing = producers
            .Where(p => !p.source.Contains("LabOrderFittingProjection.ApplyAsync", StringComparison.Ordinal))
            .Select(p => Path.GetFileName(p.file))
            .ToList();
        Assert.True(missing.Count == 0, "LabWorkOrderDto served without its pose in: " + string.Join(", ", missing));
    }

    [Fact]
    public void The_Producer_Scan_Sees_A_Request_Returning_A_Page_Of_Bons() =>
        Assert.Matches(ReturnsALabWorkOrderDto, "public class X : IRequest<Result<PagedResult<LabWorkOrderDto>>>");

    // ── every visit read-back carries its bons ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Every site that builds an <c>AppointmentDto</c> fills <c>LabOrders</c>. Four sites build one by hand and the
    /// compiler checks none: a fifth that forgets would open the visit with no « Prothèse : … » line and no
    /// « Marquer posé » — a pose nobody is reminded to record.
    /// </summary>
    [Fact]
    public void Every_AppointmentDto_Built_In_The_Application_Carries_Its_Lab_Orders()
    {
        var sites = SourceFiles(ApplicationSources)
            .SelectMany(f => Initializers(f.source).Select(body => (f.file, body)))
            .ToList();

        Assert.True(sites.Count >= 4, $"Expected at least 4 « new AppointmentDto » sites, found {sites.Count}.");

        var missing = sites
            .Where(s => !s.body.Contains("LabOrders =", StringComparison.Ordinal))
            .Select(s => Path.GetFileName(s.file))
            .ToList();
        Assert.True(missing.Count == 0, "AppointmentDto built without LabOrders in: " + string.Join(", ", missing));
    }

    [Fact]
    public void The_Guard_Sees_An_Initializer_That_Forgets_The_Field()
    {
        const string offender = "var dto = new AppointmentDto\n{\n    Id = a.Id,\n    WaitingRoom = a.ToWaitingRoomDto(),\n};";
        var body = Assert.Single(Initializers(offender));
        Assert.DoesNotContain("LabOrders =", body);
    }

    private static IEnumerable<string> Initializers(string source)
    {
        foreach (Match match in Regex.Matches(source, @"new\s+AppointmentDto\s*(\(\s*\))?\s*\{"))
        {
            var depth = 0;
            for (var i = match.Index + match.Length - 1; i < source.Length; i++)
            {
                if (source[i] == '{') depth++;
                else if (source[i] == '}' && --depth == 0)
                {
                    yield return source[(match.Index + match.Length)..i];
                    break;
                }
            }
        }
    }

    // ── routes ────────────────────────────────────────────────────────────────────────────────────────────────

    private static string Template(Type controller, string action)
    {
        var classRoute = controller.GetCustomAttribute<RouteAttribute>()!.Template
            .Replace("[controller]", controller.Name[..^"Controller".Length].ToLowerInvariant());
        var method = controller.GetMethod(action) ?? throw new InvalidOperationException($"{controller.Name}.{action} not found.");
        var verb = method.GetCustomAttributes<HttpMethodAttribute>().Single();
        return $"{classRoute}/{verb.Template}";
    }

    /// <summary>
    /// <c>GET appointments/free-slots</c> sits beside <c>GET appointments/{id}</c>, whose parameter is unconstrained.
    /// The literal must outrank it, or the strip's every request is answered « Rendez-vous introuvable ».
    /// </summary>
    [Fact]
    public void The_Booking_Strip_Route_Outranks_The_Single_Visit_Read()
    {
        var strip = Template(typeof(AppointmentsController), nameof(AppointmentsController.GetBookingFreeSlots));
        var single = Template(typeof(AppointmentsController), nameof(AppointmentsController.GetAppointment));

        Assert.Equal("api/appointments/free-slots", strip);
        Assert.True(
            RoutePrecedence.ComputeInbound(TemplateParser.Parse(strip)) < RoutePrecedence.ComputeInbound(TemplateParser.Parse(single)),
            "The literal « free-slots » must be matched before « {id} ».");
    }

    [Fact]
    public void Rattacher_Is_A_Put_On_The_Bon()
    {
        var method = typeof(LabOrdersController).GetMethod(nameof(LabOrdersController.LinkLabWorkOrderFitting))!;
        var verb = Assert.Single(method.GetCustomAttributes<HttpMethodAttribute>());

        Assert.Equal(new[] { "PUT" }, verb.HttpMethods);
        Assert.Equal("{id:guid}/fitting", verb.Template);
    }
}
