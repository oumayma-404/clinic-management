using System.Reflection;
using ClinicManagement.API.Controllers.Platform;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Platform.Queries;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

public class PlatformUsageControllerTests
{
    private readonly Mock<IMediator> _mediator = new();
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    private static PlatformUsageDto Page() =>
        PlatformUsageReport.Build(new PlatformUsageInputs(
            new DateTime(2026, 12, 14), new DateTime(2026, 12, 17, 9, 0, 0, DateTimeKind.Utc), [], [], [], [], [], [], []));

    private PlatformUsageController Controller() => new(_mediator.Object, _cache);

    private void Answer(Result<PlatformUsageDto> result) =>
        _mediator.Setup(m => m.Send(It.IsAny<GetPlatformUsageQuery>(), It.IsAny<CancellationToken>())).ReturnsAsync(result);

    private int Computations => _mediator.Invocations.Count;

    [Fact]
    public async Task The_Day_Reaches_The_Query_From_The_Controller()
    {
        Answer(Result<PlatformUsageDto>.Success(Page()));

        await Controller().GetUsage("2026-12-14");

        var sent = Assert.IsType<GetPlatformUsageQuery>(_mediator.Invocations.Single().Arguments[0]);
        Assert.Equal("2026-12-14", sent.Day);
    }

    [Fact]
    public async Task A_Second_Open_Of_The_Same_Day_Reuses_The_Page_Just_Computed()
    {
        Answer(Result<PlatformUsageDto>.Success(Page()));

        var first = await Controller().GetUsage("2026-12-14");
        var second = await Controller().GetUsage(" 2026-12-14 ");

        Assert.Equal(1, Computations);
        Assert.Same(((OkObjectResult)first.Result!).Value, ((OkObjectResult)second.Result!).Value);
    }

    [Fact]
    public async Task Recalculer_Always_Recomputes_And_Another_Day_Is_Its_Own_Page()
    {
        Answer(Result<PlatformUsageDto>.Success(Page()));

        await Controller().GetUsage("2026-12-14");
        await Controller().GetUsage("2026-12-14", fresh: true);
        await Controller().GetUsage("2026-12-15");

        Assert.Equal(3, Computations);
    }

    [Fact]
    public async Task A_Refusal_Is_Never_Reused()
    {
        Answer(Result<PlatformUsageDto>.Failure("x", GetPlatformUsageQuery.InvalidDayCode));

        var first = await Controller().GetUsage("abc");
        await Controller().GetUsage("abc");

        Assert.Equal(2, Computations);
        Assert.IsNotType<OkObjectResult>(first.Result);
    }

    [Fact]
    public void Every_Property_Of_The_Query_Has_A_Parameter_To_Arrive_On()
    {
        var declared = typeof(GetPlatformUsageQuery)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.CanWrite)
            .Select(p => p.Name)
            .ToList();
        Assert.NotEmpty(declared);

        var parameters = typeof(PlatformUsageController)
            .GetMethod(nameof(PlatformUsageController.GetUsage))!
            .GetParameters()
            .Select(p => p.Name!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        Assert.Empty(declared.Where(name => !parameters.Contains(name)));
    }
}
