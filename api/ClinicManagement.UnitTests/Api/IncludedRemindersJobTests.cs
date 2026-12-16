using System.Text.RegularExpressions;
using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Subscriptions;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.UnitTests.Common;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// The pass that starts the SMS reminders a paid period was sold with: where it is registered, and what it skips.
/// No case here returns an announcement — enqueuing its e-mails reaches Hangfire, which this suite has no storage for.
/// </summary>
public class IncludedRemindersJobTests
{
    private static readonly Guid First = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid Second = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private readonly Mock<IClinicSubscriptionRepository> _subscriptions = new();
    private readonly Mock<IIncludedRemindersStarter> _starter = new();
    private readonly Mock<IClinicWriteFence> _fence = new();

    public IncludedRemindersJobTests()
    {
        _subscriptions
            .Setup(s => s.GetClinicIdsWithPendingRemindersAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { First, Second });
        _starter
            .Setup(s => s.StartDueAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new IncludedRemindersStart(1, false, null));
    }

    private IncludedRemindersJob Job(bool sells = true, bool requiresSubscription = true)
    {
        var availability = new Mock<IVendorMessagingAvailability>();
        availability.SetupGet(a => a.SellsVendorMessaging).Returns(sells);
        var policy = new Mock<ISubscriptionPolicy>();
        policy.SetupGet(p => p.RequiresSubscription).Returns(requiresSubscription);

        return new IncludedRemindersJob(
            _subscriptions.Object, _starter.Object, availability.Object, policy.Object,
            Mock.Of<IAuditActorProvider>(), new TenantScope(NullLogger<TenantScope>.Instance), _fence.Object,
            NullLogger<IncludedRemindersJob>.Instance);
    }

    [Fact]
    public async Task Every_Cabinet_With_A_Pending_Period_Is_Started()
    {
        await Job().StartDueReminders();

        _starter.Verify(s => s.StartDueAsync(First, It.IsAny<CancellationToken>()), Times.Once);
        _starter.Verify(s => s.StartDueAsync(Second, It.IsAny<CancellationToken>()), Times.Once);
    }

    // A reprofiled install can still hold the recurring registration, so the job asks again itself.
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task Where_Reminders_Or_Subscriptions_Are_Not_Sold_The_Pass_Reads_Nothing(bool sells, bool requires)
    {
        await Job(sells, requires).StartDueReminders();

        _subscriptions.VerifyNoOtherCalls();
        _starter.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task A_Cabinet_Whose_Saves_Are_On_Its_PC_De_Secours_Is_Left_For_A_Later_Pass()
    {
        _fence.Setup(f => f.RefusesAsync(First, It.IsAny<CancellationToken>())).ReturnsAsync(true);

        await Job().StartDueReminders();

        _starter.Verify(s => s.StartDueAsync(First, It.IsAny<CancellationToken>()), Times.Never);
        _starter.Verify(s => s.StartDueAsync(Second, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task One_Cabinet_Failing_Does_Not_Stop_The_Others()
    {
        _starter
            .Setup(s => s.StartDueAsync(First, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("boom"));

        await Job().StartDueReminders();

        _starter.Verify(s => s.StartDueAsync(Second, It.IsAny<CancellationToken>()), Times.Once);
    }

    // ---- Program.cs, asserted against its own source (MessagingCapabilityRegistrationTests' precedent) ----

    private static string ProgramSource => File.ReadAllText(
        Path.Combine(SolutionSources.Root().FullName, "ClinicManagement.API", "Program.cs"));

    [Fact]
    public void The_Pass_Is_Registered_Only_Where_Reminders_And_Subscriptions_Are_Both_Sold()
    {
        var program = ProgramSource;
        var registration = Regex.Match(
            program, @"RecurringJob\.AddOrUpdate<[^>]*IncludedRemindersJob>\s*\(\s*""(?<id>[^""]+)""");
        Assert.True(registration.Success, "The included-reminders pass is no longer registered in Program.cs.");

        var guard = program.LastIndexOf("if (", registration.Index, StringComparison.Ordinal);
        var condition = program[guard..program.IndexOf('\n', guard)];
        Assert.Contains("profile.SellsVendorMessaging", condition, StringComparison.Ordinal);
        Assert.Contains("profile.RequiresSubscription", condition, StringComparison.Ordinal);

        Assert.Contains(
            $"RecurringJob.RemoveIfExists(\"{registration.Groups["id"].Value}\")", program, StringComparison.Ordinal);
    }
}
