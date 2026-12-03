using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Queries;
using ClinicManagement.Domain.Enums;
using Moq;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// <c>patient-replies</c>: what the patient's page shows when the link is opened. It reads the LIVE visit, so a cabinet
/// that cancelled it, a visit already over and a cabinet that switched the link off each say so — with the details and
/// the cabinet's phone, and no button the server would then refuse.
/// </summary>
public class GetPatientReplyPageQueryTests
{
    private static GetPatientReplyPageQuery Open(string? code = PatientReplyHarness.Code) => new() { Code = code };

    [Fact]
    public async Task An_Open_Visit_Offers_Every_Answer_With_The_Details_And_No_Delay_Yet()
    {
        var h = new PatientReplyHarness();

        var result = await h.Page().Handle(Open(), default);

        Assert.True(result.IsSuccess, result.Error);
        var page = result.Value!;
        Assert.Equal("open", page.State);
        Assert.Equal("Sami", page.FirstName);
        Assert.Equal("Dr Sami Trabelsi", page.DentistName);
        Assert.Equal("Cabinet Trabelsi", page.ClinicName);
        Assert.Equal("71 234 567", page.ClinicPhone);
        Assert.True(page.CanConfirm);
        Assert.True(page.CanCancel);
        Assert.False(page.CanBeLate);
        Assert.Empty(page.LateChoices);
        Assert.Equal(PatientReplyLabels.Reasons.Select(r => r.Key), page.CancelReasons.Select(r => r.Key));
        Assert.Null(page.Current);
    }

    [Fact]
    public async Task The_Sms_Name_Of_The_Cabinet_Is_The_One_The_Page_Shows()
    {
        var h = new PatientReplyHarness();
        h.ReminderSettings.SetSmsClinicName("Clinique Les Jasmins");

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("Clinique Les Jasmins", page.ClinicName);
    }

    [Fact]
    public async Task On_The_Day_The_Delays_Are_Offered()
    {
        var h = new PatientReplyHarness(PatientReplyHarness.StartedJustNow(), minutes: 60);

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("open", page.State);
        Assert.True(page.CanBeLate);
        Assert.Equal(new[] { 5, 10, 15, 20, 30 }, page.LateChoices);
    }

    [Fact]
    public async Task A_Visit_The_Cabinet_Cancelled_Says_So_And_Offers_Nothing()
    {
        var h = new PatientReplyHarness();
        h.Appointment.Cancel("Cabinet fermé");

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("cancelledByCabinet", page.State);
        Assert.False(page.CanConfirm || page.CanBeLate || page.CanCancel);
        Assert.Empty(page.CancelReasons);
        Assert.Equal("71 234 567", page.ClinicPhone);
    }

    [Fact]
    public async Task A_Visit_Already_Over_Offers_Nothing()
    {
        var h = new PatientReplyHarness(DateTime.UtcNow.AddDays(-2));

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("over", page.State);
        Assert.False(page.CanConfirm || page.CanBeLate || page.CanCancel);
    }

    [Fact]
    public async Task A_Link_Switched_Off_Shows_The_Visit_And_The_Phone_Only()
    {
        var h = new PatientReplyHarness();
        h.ReminderSettings.SetReplyLinkEnabled(false);

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("off", page.State);
        Assert.False(page.CanConfirm || page.CanBeLate || page.CanCancel);
        Assert.Equal("Sami", page.FirstName);
        Assert.Equal("71 234 567", page.ClinicPhone);
    }

    [Fact]
    public async Task The_Last_Answer_Is_On_The_Page()
    {
        var h = new PatientReplyHarness();
        h.AnswerOnRecord(PatientReplyKind.CancelRequested, reason: PatientCancelReason.AnotherDay);

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Equal("cancelRequested", page.State);
        Assert.Equal("CancelRequested", page.Current?.Kind);
        Assert.Equal("Je veux un autre jour", page.Current?.CancelReasonLabel);
    }

    [Fact]
    public async Task A_Dentist_Of_Another_Cabinet_Is_Never_Named()
    {
        var h = new PatientReplyHarness();
        h.Doctors.Setup(r => r.GetByIdAsync(PatientReplyHarness.DoctorId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ClinicManagement.Domain.Entities.Doctor(
                PatientReplyHarness.DoctorId, PatientReplyHarness.OtherClinicId, "X", "Y", "General"));

        var page = (await h.Page().Handle(Open(), default)).Value!;

        Assert.Null(page.DentistName);
    }

    [Fact]
    public async Task An_Unknown_Code_Is_The_One_Refusal()
    {
        var h = new PatientReplyHarness();

        var result = await h.Page().Handle(Open("Zz9Zz9Zz"), default);

        Assert.Equal(PatientReplyRefusals.LinkUnknownCode, result.Code);
    }
}
