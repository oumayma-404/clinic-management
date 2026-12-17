using System.Reflection;
using ClinicManagement.API.Controllers.Platform;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Application.Features.Platform.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

public class GetPlatformUsageQueryTests
{
    private readonly Mock<IPlatformUsageRepository> _usage = new();
    private readonly Mock<IClinicActivityRepository> _activity = new();

    public GetPlatformUsageQueryTests()
    {
        _activity.Setup(a => a.GetPortfolioAsync(It.IsAny<PlatformPortfolioFilter>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(PagedResult<PlatformClinicRow>.Unpaged([]));
        _usage.Setup(u => u.GetAuditRowsAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetAppointmentsAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetWaitingRoomVisitsAsync(It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetSessionsAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetStaffAsync(It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetTotalsAsync(It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
    }

    private GetPlatformUsageQueryHandler Handler(bool declared = true)
    {
        var scope = new TenantScope(NullLogger<TenantScope>.Instance);
        if (declared)
        {
            PlatformTenantScope.Declare(scope);
        }

        return new GetPlatformUsageQueryHandler(
            _usage.Object, _activity.Object, scope, NullLogger<GetPlatformUsageQueryHandler>.Instance);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("17/12/2026")]
    [InlineData("2026-13-01")]
    public async Task A_Malformed_Day_Is_Refused_With_Its_Code_Before_Any_Read(string day)
    {
        var result = await Handler().Handle(new GetPlatformUsageQuery { Day = day }, default);

        Assert.True(result.IsFailure);
        Assert.Equal(GetPlatformUsageQuery.InvalidDayCode, result.Code);
        Assert.Empty(_usage.Invocations);
    }

    [Fact]
    public async Task A_Future_Day_Is_Refused_With_Its_Code()
    {
        var tomorrow = ClinicClock.ClinicToday().AddDays(1).ToString("yyyy-MM-dd");

        var result = await Handler().Handle(new GetPlatformUsageQuery { Day = tomorrow }, default);

        Assert.Equal(GetPlatformUsageQuery.FutureDayCode, result.Code);
        Assert.Empty(_usage.Invocations);
    }

    [Fact]
    public async Task A_Read_With_No_Declared_Cross_Cabinet_Scope_Throws_Rather_Than_Reading_Nothing()
    {
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Handler(declared: false).Handle(new GetPlatformUsageQuery(), default));
    }

    [Fact]
    public async Task A_Past_Day_Reads_Two_Weeks_Of_Audit_And_That_Day_Alone_For_The_Rest()
    {
        var result = await Handler().Handle(new GetPlatformUsageQuery { Day = "2026-12-14" }, default);

        Assert.True(result.IsSuccess);
        Assert.Equal(new DateOnly(2026, 12, 14), result.Value!.Day);
        var (from, to) = PlatformUsageReport.AuditWindow(new DateTime(2026, 12, 14));
        _usage.Verify(u => u.GetAuditRowsAsync(from, to, It.IsAny<CancellationToken>()), Times.Once);
        var dayFrom = ClinicClock.StartOfLocalDayUtc(new DateTime(2026, 12, 14));
        var dayTo = ClinicClock.LastTickOfLocalDayUtc(new DateTime(2026, 12, 14));
        _usage.Verify(u => u.GetAppointmentsAsync(dayFrom, dayTo, It.IsAny<CancellationToken>()), Times.Once);
        _usage.Verify(u => u.GetSessionsAsync(dayFrom, dayTo, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_Failed_Read_Is_A_Failure_Not_An_Empty_Day()
    {
        _usage.Setup(u => u.GetStaffAsync(It.IsAny<CancellationToken>())).ThrowsAsync(new TimeoutException());

        var result = await Handler().Handle(new GetPlatformUsageQuery(), default);

        Assert.True(result.IsFailure);
        Assert.Null(result.Value);
    }

    [Fact]
    public async Task The_Day_Reaches_The_Query_From_The_Controller()
    {
        var mediator = new Mock<IMediator>();
        mediator.Setup(m => m.Send(It.IsAny<GetPlatformUsageQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<PlatformUsageDto>.Failure("x", GetPlatformUsageQuery.InvalidDayCode));

        await new PlatformUsageController(mediator.Object).GetUsage("2026-12-14");

        var sent = Assert.IsType<GetPlatformUsageQuery>(mediator.Invocations.Single().Arguments[0]);
        Assert.Equal("2026-12-14", sent.Day);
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
