using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.StaffChat;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;
using ClinicManagement.Infrastructure.Services;
using Moq;

namespace ClinicManagement.UnitTests.Features.PatientReplies;

/// <summary>
/// <c>patient-replies</c>: the ring. Where it lands (the visit's dentist's secrétariat when it is open, the cabinet's
/// thread otherwise — never nowhere), what it says, and what the lock screen calls it. Fixed instants for the wording:
/// « today or not » is the property, and a test reading the clock would agree with it by construction.
/// </summary>
public class PatientReplyAlertTests
{
    private static readonly Guid ClinicId = PatientReplyHarness.ClinicId;
    private static readonly Guid DoctorId = Guid.Parse("aaaaaaaa-0000-0000-0000-0000000000d1");
    private static readonly Guid LinkId = Guid.Parse("aaaaaaaa-0000-0000-0000-0000000000aa");
    private const string DentistUser = "local|dentist";
    private const string SecretaryUser = "local|salma";

    // 10 Dec 2026, 14:30 in Tunis (UTC+1).
    private static readonly DateTime Start = new(2026, 12, 10, 13, 30, 0, DateTimeKind.Utc);

    private static Appointment Visit(Guid? doctorId = null) =>
        new(Guid.NewGuid(), ClinicId, Guid.NewGuid(), doctorId ?? DoctorId, Start, TimeSpan.FromMinutes(30));

    private static readonly Patient Patient = new(Guid.NewGuid(), ClinicId, "Sami", "Ben Ali", null, "M");

    private static PatientReply Reply(Appointment visit, PatientReplyKind kind, int? late = null,
        PatientCancelReason? reason = null, string? note = null) =>
        PatientReply.Record(ClinicId, visit.Id, LinkId, kind, late, reason, note, Start.AddHours(-3));

    private static StaffChatColleague Colleague(string id, bool secretary, bool active = true) =>
        new(id, id, secretary, !secretary, active, new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc));

    private static StaffChatRoster Roster(
        IReadOnlyList<StaffChatColleague> colleagues, params StaffChatDentist[] dentists) =>
        new(ClinicId, new StaffChatColleague(StaffMessage.PatientSender, "Patient", false, false, true, DateTime.MinValue),
            colleagues, dentists);

    // ── Where it lands ──────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void A_Dentist_With_An_Account_And_A_Secretary_Is_Rung_In_His_Secretariat()
    {
        var roster = Roster(
            [Colleague(DentistUser, secretary: false), Colleague(SecretaryUser, secretary: true)],
            new StaffChatDentist(DoctorId, "Dr Sami", DentistUser, IsActive: true));

        Assert.Equal(StaffConversation.Desk(DentistUser), PatientReplyAlert.ConversationFor(Visit(), roster));
    }

    [Fact]
    public void A_Dentist_With_No_Account_Is_Rung_In_The_Cabinets_Thread()
    {
        var roster = Roster(
            [Colleague(SecretaryUser, secretary: true)],
            new StaffChatDentist(DoctorId, "Dr Sami", UserId: null, IsActive: true));

        Assert.Equal(StaffConversation.Clinic, PatientReplyAlert.ConversationFor(Visit(), roster));
    }

    [Fact]
    public void A_Solo_Dentist_With_No_Secretary_Is_Rung_In_The_Cabinets_Thread()
    {
        var roster = Roster(
            [Colleague(DentistUser, secretary: false)],
            new StaffChatDentist(DoctorId, "Dr Sami", DentistUser, IsActive: true));

        Assert.Equal(StaffConversation.Clinic, PatientReplyAlert.ConversationFor(Visit(), roster));
    }

    [Fact]
    public void A_Secretariat_Whose_Only_Secretary_Left_Is_Not_Used()
    {
        var roster = Roster(
            [Colleague(DentistUser, secretary: false), Colleague(SecretaryUser, secretary: true, active: false)],
            new StaffChatDentist(DoctorId, "Dr Sami", DentistUser, IsActive: true));

        Assert.Equal(StaffConversation.Clinic, PatientReplyAlert.ConversationFor(Visit(), roster));
    }

    [Fact]
    public void A_Visit_With_No_Dentist_Or_An_Inactive_One_Is_Rung_In_The_Cabinets_Thread()
    {
        var colleagues = new[] { Colleague(DentistUser, secretary: false), Colleague(SecretaryUser, secretary: true) };

        var inactive = Roster(colleagues, new StaffChatDentist(DoctorId, "Dr Sami", DentistUser, IsActive: false));
        Assert.Equal(StaffConversation.Clinic, PatientReplyAlert.ConversationFor(Visit(), inactive));

        var otherDentist = Roster(colleagues, new StaffChatDentist(Guid.NewGuid(), "Dr X", DentistUser, IsActive: true));
        Assert.Equal(StaffConversation.Clinic, PatientReplyAlert.ConversationFor(Visit(), otherDentist));
    }

    // ── What it says ────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Today_It_Names_The_Patient_The_Time_And_The_Delay()
    {
        var visit = Visit();

        var body = PatientReplyAlert.Body(visit, Patient, Reply(visit, PatientReplyKind.Late, late: 15), Start.AddHours(-2));

        Assert.Equal("Sami Ben Ali · 14:30 · en retard de 15 min", body);
    }

    [Fact]
    public void Another_Day_Carries_The_Date_And_A_Cancel_Its_Reason()
    {
        var visit = Visit();

        var body = PatientReplyAlert.Body(
            visit, Patient, Reply(visit, PatientReplyKind.CancelRequested, reason: PatientCancelReason.Sick), Start.AddDays(-1));

        Assert.Equal("Sami Ben Ali · 10/12 14:30 · demande d'annulation : Je suis malade", body);
    }

    [Fact]
    public void A_Note_Follows_In_Quotes_And_The_Body_Never_Exceeds_A_Message()
    {
        var visit = Visit();
        var withNote = Reply(visit, PatientReplyKind.CancelRequested, reason: PatientCancelReason.Other, note: "Voyage");
        Assert.EndsWith("demande d'annulation : Autre raison — « Voyage »", PatientReplyAlert.Body(visit, Patient, withNote, Start));

        var longName = new Patient(Guid.NewGuid(), ClinicId, new string('A', 900), new string('B', 900), null, "M");
        var body = PatientReplyAlert.Body(visit, longName, withNote, Start);
        Assert.Equal(StaffMessage.BodyMaxLength, body.Length);
    }

    [Theory]
    [InlineData(PatientReplyKind.Confirmed, false)]
    [InlineData(PatientReplyKind.Late, true)]
    [InlineData(PatientReplyKind.CancelRequested, true)]
    public void Only_A_Delay_Or_A_Cancel_Rings(PatientReplyKind kind, bool rings)
    {
        var visit = Visit();
        var reply = Reply(visit, kind,
            late: kind == PatientReplyKind.Late ? 10 : null,
            reason: kind == PatientReplyKind.CancelRequested ? PatientCancelReason.Sick : null);

        Assert.Equal(rings, PatientReplyAlert.Rings(reply));
    }

    [Fact]
    public async Task A_Confirmation_Handed_To_The_Ring_Posts_Nothing()
    {
        var h = new PatientReplyHarness();

        await h.Alert().RingAsync(h.Appointment, h.Patient, h.AnswerOnRecord(PatientReplyKind.Confirmed), default);

        Assert.Empty(h.Rung);
        h.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_Ring_With_No_Secretariat_Lands_In_The_Cabinets_Thread_For_Every_Account()
    {
        var h = new PatientReplyHarness();
        h.Users.Setup(r => r.GetByClinicIdAsync(PatientReplyHarness.ClinicId, It.IsAny<string?>(), It.IsAny<ClinicManagement.Domain.Common.PageRequest?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ClinicManagement.Domain.Common.PagedResult<User>.Unpaged(new[] { h.DentistAccount }));

        await h.Alert().RingAsync(
            h.Appointment, h.Patient, h.AnswerOnRecord(PatientReplyKind.CancelRequested), default);

        var message = Assert.Single(h.Rung);
        Assert.Equal(StaffConversation.Clinic.Key, message.ConversationKey);
        h.Push.Verify(p => p.QueueAsync(
            message, It.Is<IReadOnlyCollection<string>>(to => to.SequenceEqual(new[] { h.DentistAccount.Id })),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    // ── What the lock screen calls it ───────────────────────────────────────────────────────────────────────

    [Fact]
    public void A_Patients_Message_Is_Pushed_As_A_Patient_Reply_And_Any_Other_As_A_Chat_Message()
    {
        var fromPatient = StaffMessage.Create(
            ClinicId, StaffConversation.Clinic, StaffMessage.PatientSender, "Sami · 14:30 · en retard", null, null, null, Start);
        var fromColleague = StaffMessage.Create(
            ClinicId, StaffConversation.Clinic, SecretaryUser, "Bonjour", null, null, null, Start);

        Assert.Equal(NotificationCategory.PatientReply, StaffChatPushQueue.CategoryOf(fromPatient));
        Assert.Equal(NotificationCategory.StaffChatMessage, StaffChatPushQueue.CategoryOf(fromColleague));
        Assert.True(StaffChatPushQueue.IsChatCategory(NotificationCategory.PatientReply));
        Assert.True(StaffChatPushQueue.IsChatCategory(NotificationCategory.StaffChatMessage));
        Assert.False(StaffChatPushQueue.IsChatCategory(NotificationCategory.AppointmentCancelled));
    }
}
