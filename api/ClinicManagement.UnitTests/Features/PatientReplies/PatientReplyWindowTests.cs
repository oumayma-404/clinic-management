using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// <c>patient-replies</c>: the one owner of « what may this patient do now ». The page and the answer command both
/// ask it, so every case here is a button a patient sees and an answer the server accepts. Fixed instants only —
/// « the visit's Tunisian day » is the property, and a test reading the clock would agree with it by construction.
/// </summary>
public class PatientReplyWindowTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid LinkId = Guid.Parse("aaaaaaaa-0000-0000-0000-0000000000aa");

    // 10 Dec 2026, 10:00 in Tunis (UTC+1) = 09:00 UTC.
    private static readonly DateTime Start = new(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc);

    private static Appointment Visit(DateTime? start = null, int minutes = 30) =>
        new(Guid.NewGuid(), ClinicId, Guid.NewGuid(), null, start ?? Start, TimeSpan.FromMinutes(minutes));

    private static PatientReply Answer(Appointment visit, PatientReplyKind kind, DateTime at, int? late = null) =>
        PatientReply.Record(ClinicId, visit.Id, LinkId, kind, late,
            kind == PatientReplyKind.CancelRequested ? PatientCancelReason.Sick : null, null, at);

    private static PatientReplyWindowResult Ask(Appointment visit, DateTime now, bool enabled = true, params PatientReply[] answers) =>
        PatientReplyWindow.Evaluate(visit, answers, enabled, now);

    [Fact]
    public void The_Day_Before_A_Patient_May_Confirm_Or_Cancel_But_Not_Announce_A_Delay()
    {
        var result = Ask(Visit(), Start.AddDays(-1));

        Assert.Equal(PatientReplyPageState.Open, result.State);
        Assert.True(result.CanConfirm);
        Assert.True(result.CanCancel);
        Assert.False(result.CanBeLate);
    }

    [Fact]
    public void On_The_Day_Every_Answer_Is_Offered_Before_The_Start()
    {
        var result = Ask(Visit(), Start.AddHours(-2));

        Assert.Equal(PatientReplyPageState.Open, result.State);
        Assert.True(result.CanConfirm);
        Assert.True(result.CanCancel);
        Assert.True(result.CanBeLate);
    }

    [Fact]
    public void After_The_Start_Only_The_Delay_Is_Offered_For_Thirty_Minutes()
    {
        var at10 = Ask(Visit(minutes: 60), Start.AddMinutes(10));
        Assert.Equal(PatientReplyPageState.Open, at10.State);
        Assert.False(at10.CanConfirm);
        Assert.False(at10.CanCancel);
        Assert.True(at10.CanBeLate);

        var at30 = Ask(Visit(minutes: 60), Start.AddMinutes(30));
        Assert.Equal(PatientReplyPageState.Over, at30.State);
        Assert.False(at30.Allows(PatientReplyKind.Late));
    }

    [Fact]
    public void The_Day_Is_The_Clinics_Not_Utcs()
    {
        // 00:30 in Tunis on 10 Dec = 23:30 UTC on 9 Dec.
        var start = new DateTime(2026, 12, 9, 23, 30, 0, DateTimeKind.Utc);

        // 00:10 in Tunis on 10 Dec: the same clinic day although UTC still says the 9th.
        Assert.True(Ask(Visit(start), new DateTime(2026, 12, 9, 23, 10, 0, DateTimeKind.Utc)).CanBeLate);

        // 23:50 in Tunis on 9 Dec: the day before, although only 40 minutes earlier.
        var eve = Ask(Visit(start), new DateTime(2026, 12, 9, 22, 50, 0, DateTimeKind.Utc));
        Assert.False(eve.CanBeLate);
        Assert.True(eve.CanConfirm);
    }

    [Fact]
    public void A_Visit_The_Cabinet_Cancelled_Says_So()
    {
        var visit = Visit();
        visit.Cancel("Cabinet fermé");

        var result = Ask(visit, Start.AddDays(-1));

        Assert.Equal(PatientReplyPageState.CancelledByCabinet, result.State);
        Assert.False(result.CanConfirm || result.CanBeLate || result.CanCancel);
    }

    [Fact]
    public void A_Visit_Under_Way_Or_Missed_Accepts_Nothing()
    {
        var started = Visit();
        started.Start();
        Assert.Equal(PatientReplyPageState.Over, Ask(started, Start.AddMinutes(-5)).State);

        var missed = Visit();
        missed.MarkAsNoShow();
        Assert.Equal(PatientReplyPageState.Over, Ask(missed, Start.AddMinutes(-5)).State);

        var done = Visit();
        done.Complete();
        Assert.Equal(PatientReplyPageState.Over, Ask(done, Start.AddMinutes(-5)).State);
    }

    [Fact]
    public void A_Patient_Already_In_The_Waiting_Room_Accepts_Nothing()
    {
        var visit = Visit();
        visit.MoveInWaitingRoom(WaitingRoomLane.Waiting, Start.AddMinutes(-10));

        Assert.Equal(PatientReplyPageState.Over, Ask(visit, Start.AddMinutes(-5)).State);
    }

    [Fact]
    public void Past_The_Expected_End_Nothing_Is_Offered()
    {
        Assert.Equal(PatientReplyPageState.Over, Ask(Visit(), Start.AddMinutes(30)).State);
        Assert.Equal(PatientReplyPageState.Over, Ask(Visit(), Start.AddDays(2)).State);
    }

    [Fact]
    public void A_Switched_Off_Link_Shows_The_Visit_And_Offers_Nothing()
    {
        var result = Ask(Visit(), Start.AddDays(-1), enabled: false);

        Assert.Equal(PatientReplyPageState.Off, result.State);
        Assert.False(result.CanConfirm || result.CanBeLate || result.CanCancel);
    }

    [Fact]
    public void A_Cancelled_Visit_Says_So_Even_When_The_Link_Is_Switched_Off()
    {
        var visit = Visit();
        visit.Cancel();

        Assert.Equal(PatientReplyPageState.CancelledByCabinet, Ask(visit, Start.AddDays(-1), enabled: false).State);
    }

    [Fact]
    public void A_Cancel_Request_Is_Final_On_The_Patients_Side()
    {
        var visit = Visit();
        var request = Answer(visit, PatientReplyKind.CancelRequested, Start.AddDays(-2));

        var result = Ask(visit, Start.AddHours(-3), true, request);

        Assert.Equal(PatientReplyPageState.CancelRequested, result.State);
        Assert.False(result.CanConfirm || result.CanBeLate || result.CanCancel);
        Assert.Same(request, result.Latest);
    }

    [Fact]
    public void Once_The_Desk_Keeps_The_Visit_The_Patient_May_Answer_Again()
    {
        var visit = Visit();
        var request = Answer(visit, PatientReplyKind.CancelRequested, Start.AddDays(-2));
        request.Keep("local|desk", Start.AddDays(-2).AddHours(1));

        var result = Ask(visit, Start.AddHours(-3), true, request);

        Assert.Equal(PatientReplyPageState.Open, result.State);
        Assert.True(result.CanConfirm && result.CanCancel && result.CanBeLate);
    }

    [Fact]
    public void A_Later_Answer_Replaces_An_Earlier_One()
    {
        var visit = Visit();
        var confirm = Answer(visit, PatientReplyKind.Confirmed, Start.AddDays(-1));
        var late = Answer(visit, PatientReplyKind.Late, Start.AddHours(-1), 15);

        var result = Ask(visit, Start.AddMinutes(-30), true, late, confirm);

        Assert.Same(late, result.Latest);
        Assert.Equal(PatientReplyPageState.Open, result.State);
    }

    [Fact]
    public void The_Page_Reads_The_Live_Appointment_So_A_Moved_Visit_Opens_On_Its_New_Day()
    {
        var visit = Visit();
        visit.Reschedule(Start.AddDays(3), sameClinicDay: false);

        // The old day has come: no delay to announce, since the visit is on another day now.
        var result = Ask(visit, Start.AddMinutes(-10));

        Assert.Equal(PatientReplyPageState.Open, result.State);
        Assert.False(result.CanBeLate);
        Assert.True(result.CanConfirm);
    }
}
