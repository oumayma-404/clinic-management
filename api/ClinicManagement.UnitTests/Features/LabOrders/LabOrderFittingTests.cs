using ClinicManagement.Application.Features.LabOrders;
using ClinicManagement.Application.Features.TreatmentPlans;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using Xunit;

namespace ClinicManagement.UnitTests.Features.LabOrders;

/// <summary>
/// <c>lab-order-fitting-booking</c> — the one rule for « where does this bon's pose stand? » (<see cref="LabOrderFitting"/>)
/// and the aggregate's two writers of the link. Fixed instants only: « passed » is a comparison with now.
/// </summary>
public class LabOrderFittingTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid PatientId = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly DateTime Now = new(2026, 12, 15, 10, 0, 0, DateTimeKind.Utc);

    private static LinkedVisit Visit(AppointmentStatus status, DateTime start, int minutes = 30, Guid? patientId = null, Guid? id = null) =>
        new(id ?? Guid.NewGuid(), patientId ?? PatientId, status, start, start.AddMinutes(minutes));

    private static LabWorkOrder Order(LabOrderStatus status = LabOrderStatus.Received)
    {
        var order = new LabWorkOrder(Guid.NewGuid(), ClinicId, PatientId, "Labo Sfax", "Couronne céramique 16");
        foreach (var step in new[] { LabOrderStatus.InProgress, LabOrderStatus.Received, LabOrderStatus.Fitted })
        {
            if (order.Status == status) break;
            order.SetStatus(step);
        }

        return order;
    }

    // ── StateOf: the truth table ──────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData(LabOrderStatus.Sent)]
    [InlineData(LabOrderStatus.InProgress)]
    [InlineData(LabOrderStatus.Received)]
    public void A_Bon_With_No_Visit_Is_To_Schedule_At_Every_Stage_Before_The_Pose(LabOrderStatus status) =>
        Assert.Equal(LabFittingState.ToSchedule, LabOrderFitting.StateOf(status, null, Now));

    [Fact]
    public void A_Fitted_Bon_Is_Fitted_Whatever_Its_Visit_Says()
    {
        Assert.Equal(LabFittingState.Fitted, LabOrderFitting.StateOf(LabOrderStatus.Fitted, null, Now));
        Assert.Equal(LabFittingState.Fitted,
            LabOrderFitting.StateOf(LabOrderStatus.Fitted, Visit(AppointmentStatus.Scheduled, Now.AddDays(3)), Now));
    }

    [Theory]
    [InlineData(AppointmentStatus.Cancelled)]
    [InlineData(AppointmentStatus.NoShow)]
    public void A_Cancelled_Or_Missed_Visit_Hands_The_Bon_Back_To_To_Schedule(AppointmentStatus status) =>
        Assert.Equal(LabFittingState.ToSchedule,
            LabOrderFitting.StateOf(LabOrderStatus.Received, Visit(status, Now.AddDays(2)), Now));

    [Theory]
    [InlineData(AppointmentStatus.Scheduled)]
    [InlineData(AppointmentStatus.Confirmed)]
    public void A_Live_Visit_Still_To_Come_Is_Booked(AppointmentStatus status) =>
        Assert.Equal(LabFittingState.Booked,
            LabOrderFitting.StateOf(LabOrderStatus.Received, Visit(status, Now.AddDays(2)), Now));

    [Fact]
    public void A_Visit_In_The_Chair_Right_Now_Is_Still_Booked()
    {
        var started = Visit(AppointmentStatus.InProgress, Now.AddMinutes(-10), minutes: 30);
        Assert.Equal(LabFittingState.Booked, LabOrderFitting.StateOf(LabOrderStatus.Received, started, Now));
    }

    [Theory]
    [InlineData(AppointmentStatus.AwaitingClosure)]
    [InlineData(AppointmentStatus.Completed)]
    public void A_Visit_That_Happened_Is_Passed_Even_Before_Its_Slot_Ends(AppointmentStatus status) =>
        Assert.Equal(LabFittingState.Passed,
            LabOrderFitting.StateOf(LabOrderStatus.Received, Visit(status, Now.AddMinutes(-5), minutes: 60), Now));

    [Fact]
    public void A_Scheduled_Visit_Whose_Slot_Is_Over_Is_Passed_Before_The_Job_Reaches_It()
    {
        var over = Visit(AppointmentStatus.Scheduled, Now.AddMinutes(-30), minutes: 30);
        Assert.Equal(LabFittingState.Passed, LabOrderFitting.StateOf(LabOrderStatus.Received, over, Now));
    }

    [Fact]
    public void The_Live_Set_Is_The_Treatment_Plans_Own()
    {
        // One definition of « a visit that still speaks for the work »: drift here reads a cancelled pose as booked.
        foreach (var status in Enum.GetValues<AppointmentStatus>())
        {
            Assert.Equal(TreatmentPlanWorkflowProjection.IsLive(status), LabOrderFitting.LiveAppointmentStatuses.Contains(status));
        }
    }

    // ── CanSchedule ───────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void A_Received_Bon_May_Be_Pointed_At_A_Live_Visit_Of_Its_Patient() =>
        Assert.True(LabOrderFitting.CanSchedule(Order(), Visit(AppointmentStatus.Scheduled, Now.AddDays(2)), null, Now).IsSuccess);

    [Fact]
    public void A_Bon_Still_At_The_Lab_May_Already_Be_Booked()
    {
        // D2: the cabinet often books the pose before the piece comes back.
        var result = LabOrderFitting.CanSchedule(Order(LabOrderStatus.Sent), Visit(AppointmentStatus.Scheduled, Now.AddDays(9)), null, Now);
        Assert.True(result.IsSuccess, result.Error);
    }

    [Fact]
    public void A_Fitted_Bon_Is_Refused_With_Its_Code()
    {
        var result = LabOrderFitting.CanSchedule(Order(LabOrderStatus.Fitted), Visit(AppointmentStatus.Scheduled, Now.AddDays(2)), null, Now);
        Assert.Equal(LabOrderFitting.FittedCode, result.Code);
    }

    [Fact]
    public void A_Slot_With_No_Patient_Is_Refused()
    {
        var blocked = new LinkedVisit(Guid.NewGuid(), null, AppointmentStatus.Scheduled, Now.AddDays(1), Now.AddDays(1).AddMinutes(30));
        Assert.Equal(LabOrderFitting.NoPatientCode, LabOrderFitting.CanSchedule(Order(), blocked, null, Now).Code);
    }

    [Theory]
    [InlineData(AppointmentStatus.Cancelled)]
    [InlineData(AppointmentStatus.NoShow)]
    public void A_Dead_Visit_Is_Refused(AppointmentStatus status) =>
        Assert.Equal(LabOrderFitting.VisitNotLiveCode,
            LabOrderFitting.CanSchedule(Order(), Visit(status, Now.AddDays(1)), null, Now).Code);

    [Fact]
    public void A_Second_Upcoming_Pose_Is_Refused_And_Names_The_One_Already_Booked()
    {
        // 18/12 at 09:00 UTC is 10:00 in Tunis.
        var booked = Visit(AppointmentStatus.Confirmed, new DateTime(2026, 12, 18, 9, 0, 0, DateTimeKind.Utc));
        var result = LabOrderFitting.CanSchedule(Order(), Visit(AppointmentStatus.Scheduled, Now.AddDays(5)), booked, Now);

        Assert.Equal(LabOrderFitting.AlreadyBookedCode, result.Code);
        Assert.Contains("le 18/12/2026 à 10:00", result.Error);
    }

    [Fact]
    public void A_Past_Pose_Is_Replaced_Freely()
    {
        // An essai done, the piece back to the lab: the next visit becomes the pose.
        var done = Visit(AppointmentStatus.Completed, Now.AddDays(-7));
        Assert.True(LabOrderFitting.CanSchedule(Order(), Visit(AppointmentStatus.Scheduled, Now.AddDays(5)), done, Now).IsSuccess);
    }

    [Fact]
    public void A_Cancelled_Pose_Is_Replaced_Freely()
    {
        var cancelled = Visit(AppointmentStatus.Cancelled, Now.AddDays(2));
        Assert.True(LabOrderFitting.CanSchedule(Order(), Visit(AppointmentStatus.Scheduled, Now.AddDays(5)), cancelled, Now).IsSuccess);
    }

    [Fact]
    public void Re_Pointing_At_The_Visit_Already_Linked_Is_Not_A_Second_Pose()
    {
        var id = Guid.NewGuid();
        var same = Visit(AppointmentStatus.Scheduled, Now.AddDays(2), id: id);
        Assert.True(LabOrderFitting.CanSchedule(Order(), same, same, Now).IsSuccess);
    }

    // ── the aggregate ─────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Scheduling_Points_The_Bon_At_The_Visit_And_Clearing_Lets_It_Go()
    {
        var order = Order();
        var visitId = Guid.NewGuid();

        order.ScheduleFitting(visitId);
        Assert.Equal(visitId, order.AppointmentId);

        order.ClearFitting();
        Assert.Null(order.AppointmentId);
    }

    [Fact]
    public void Clearing_A_Bon_With_No_Visit_Changes_Nothing()
    {
        var order = Order();
        var before = order.UpdatedAt;

        order.ClearFitting();

        Assert.Null(order.AppointmentId);
        Assert.Equal(before, order.UpdatedAt);
    }

    [Fact]
    public void The_Aggregate_Refuses_A_Pose_For_A_Fitted_Bon_And_An_Empty_Id()
    {
        Assert.Throws<InvalidOperationException>(() => Order(LabOrderStatus.Fitted).ScheduleFitting(Guid.NewGuid()));
        Assert.Throws<ArgumentException>(() => Order().ScheduleFitting(Guid.Empty));
    }
}
