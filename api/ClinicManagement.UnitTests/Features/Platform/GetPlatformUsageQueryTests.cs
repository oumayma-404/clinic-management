using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Application.Features.Platform.Queries;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

public class GetPlatformUsageQueryTests
{
    private static readonly Guid A = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");

    private readonly Mock<IPlatformUsageRepository> _usage = new();
    private readonly Mock<IClinicActivityRepository> _activity = new();

    public GetPlatformUsageQueryTests()
    {
        var clinic = new PlatformClinicRow(A, "Cabinet A", "Tunis", new DateTime(2026, 11, 1), true, null, null, false,
            SubscriptionPeriodKind.Paid, 0, 0, 0, 0, 0, 0, null, null, null);
        _activity.Setup(a => a.GetPortfolioAsync(It.IsAny<PlatformPortfolioFilter>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(PagedResult<PlatformClinicRow>.Unpaged([clinic]));
        _usage.Setup(u => u.GetAuditRowsAsync(It.IsAny<PlatformUsageAuditCriteria>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetAppointmentsAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetWaitingRoomAsync(It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetSessionsAsync(It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetStaffAsync(It.IsAny<CancellationToken>())).ReturnsAsync([]);
        _usage.Setup(u => u.GetTotalsAsync(It.IsAny<PlatformUsageTotalsCriteria>(), It.IsAny<CancellationToken>())).ReturnsAsync([]);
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
    [InlineData("0001-01-01")]
    [InlineData("2019-12-31")]
    public async Task A_Malformed_Or_Too_Old_Day_Is_Refused_With_Its_Code_Before_Any_Read(string day)
    {
        var result = await Handler().Handle(new GetPlatformUsageQuery { Day = day }, default);

        Assert.True(result.IsFailure);
        Assert.Equal(GetPlatformUsageQuery.InvalidDayCode, result.Code);
        Assert.Empty(_usage.Invocations);
        Assert.Empty(_activity.Invocations);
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
    public async Task A_Past_Day_Reads_The_Listed_Cabinets_Audit_For_Two_Weeks_And_That_Day_Alone_For_The_Rest()
    {
        var result = await Handler().Handle(new GetPlatformUsageQuery { Day = "2026-12-14" }, default);

        Assert.True(result.IsSuccess);
        Assert.Equal(new DateOnly(2026, 12, 14), result.Value!.UsageDay);
        var (from, to) = PlatformUsageReport.AuditWindow(new DateTime(2026, 12, 14));
        _usage.Verify(u => u.GetAuditRowsAsync(
            It.Is<PlatformUsageAuditCriteria>(c =>
                c.FromUtc == from && c.ToUtc == to && c.ClinicIds.SequenceEqual(new[] { A })
                && c.ExcludedEntityTypes.Contains("FileUploadSession") && c.ExcludedActorPrefixes.Contains("job|")),
            It.IsAny<CancellationToken>()), Times.Once);
        var (dayFrom, dayTo) = ClinicClock.LocalDayRangeUtc(new DateTime(2026, 12, 14));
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
    public async Task A_Cancelled_Request_Is_Not_Reported_As_A_Read_Failure()
    {
        _usage.Setup(u => u.GetStaffAsync(It.IsAny<CancellationToken>())).ThrowsAsync(new OperationCanceledException());

        await Assert.ThrowsAsync<OperationCanceledException>(() => Handler().Handle(new GetPlatformUsageQuery(), default));
    }
}
