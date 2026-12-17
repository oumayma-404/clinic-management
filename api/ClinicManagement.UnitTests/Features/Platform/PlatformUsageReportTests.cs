using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Platform;

public class PlatformUsageReportTests
{
    private static readonly Guid A = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid B = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002");
    private static readonly Guid C = Guid.Parse("cccccccc-0000-0000-0000-000000000003");

    // Thursday 17/12/2026, read at 10:43 Tunis (UTC+1).
    private static readonly DateTime Day = new(2026, 12, 17);
    private static readonly DateTime Now = new(2026, 12, 17, 9, 43, 0, DateTimeKind.Utc);

    private static DateTime Utc(int month, int day, int hour, int minute = 0) =>
        new(2026, month, day, hour, minute, 0, DateTimeKind.Utc);

    private static PlatformClinicRow Clinic(Guid id, string name, int snapshotPatients = 0) =>
        new(id, name, "Tunis", Utc(11, 1, 9), true, null, new DateTime(2027, 12, 31), false,
            SubscriptionPeriodKind.Paid, 0, snapshotPatients, 0, 0, 0, 0, null, null, null);

    private static PlatformUsageAuditRow Audit(
        Guid clinic, string userId, string type, AuditAction action, DateTime utc, string? email = null) =>
        new(clinic, userId, email, type, action, utc);

    private static PlatformUsageAppointmentRow Visit(
        Guid clinic,
        AppointmentStatus status,
        bool hasPatient = true,
        bool setAside = false,
        bool fiche = false,
        DateTime? arrived = null,
        DateTime? called = null,
        DateTime? left = null,
        bool walkIn = false) =>
        new(clinic, status, hasPatient, setAside, fiche, arrived, called, left, walkIn);

    private static PlatformUsageSessionRow Session(string userId, string? device, DateTime createdAt, DateTime lastRotatedAt) =>
        new(userId, device, createdAt, lastRotatedAt);

    private static PlatformUsageInputs Inputs(
        IReadOnlyList<PlatformClinicRow> clinics,
        IReadOnlyList<PlatformUsageAuditRow>? audit = null,
        IReadOnlyList<PlatformUsageAppointmentRow>? visits = null,
        IReadOnlyList<PlatformUsageWaitingRoomRow>? waitingRoom = null,
        IReadOnlyList<PlatformUsageSessionRow>? sessions = null,
        IReadOnlyList<PlatformUsageStaffRow>? staff = null,
        IReadOnlyList<PlatformUsageTotalsRow>? totals = null,
        DateTime? day = null,
        DateTime? now = null) =>
        new(day ?? Day, now ?? Now, clinics, audit ?? [], visits ?? [], waitingRoom ?? [], sessions ?? [], staff ?? [], totals ?? []);

    [Fact]
    public void Only_Work_Done_By_A_Person_At_The_Cabinet_Counts()
    {
        var at = Utc(12, 17, 8);
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit:
            [
                Audit(A, "local|1", "Appointment", AuditAction.Insert, at),
                Audit(A, "local|1", "DentalRecord", AuditAction.Insert, at),
                Audit(A, "job|reminders", "Appointment", AuditAction.Update, at),
                Audit(A, "console|5f0c", "Patient", AuditAction.Update, at),
                Audit(A, "restore|console|5f0c", "Patient", AuditAction.Insert, at),
                Audit(A, "local|1", "StaffNotification", AuditAction.Update, at),
                Audit(A, "local|1", "User", AuditAction.Update, at),
                Audit(A, "local|1", "AttendanceEntry", AuditAction.Insert, at),
                Audit(A, "local|1", "FileUploadSession", AuditAction.Update, at),
                Audit(A, "local|1", "PatientLegacyHistoryEntry", AuditAction.Insert, at),
                Audit(B, "local|9", "Appointment", AuditAction.Insert, at),
            ]));

        Assert.Equal(2, Assert.Single(report.UsageCabinets).ActionCount);
        Assert.Equal(2, report.UsageFigures.ActionCount);
        Assert.Equal(1, report.UsageFigures.WorkedClinicCount);
    }

    [Fact]
    public void A_Row_After_23h_UTC_Belongs_To_The_Next_Tunisian_Day()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit:
            [
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 16, 23, 30)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 16, 22, 30)),
            ]));

        var cabinet = Assert.Single(report.UsageCabinets);
        Assert.Equal(1, cabinet.ActionCount);
        Assert.Equal(0, Assert.Single(cabinet.ActionHours).ActionHour);
        Assert.Equal(1, report.LastDayCounts.Single(d => d.UsageDay == new DateOnly(2026, 12, 16)).ActionCount);
        Assert.Equal(1, report.LastDayCounts.Single(d => d.UsageDay == new DateOnly(2026, 12, 17)).ActionCount);
    }

    [Fact]
    public void Staff_Resolves_By_Id_Then_By_Address_In_The_Same_Cabinet_Only()
    {
        var at = Utc(12, 17, 8);
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A"), Clinic(B, "Cabinet B")],
            audit:
            [
                Audit(A, "local|1", "Appointment", AuditAction.Insert, at),
                Audit(A, "local|old", "Appointment", AuditAction.Insert, at, "SEC@a.tn"),
                Audit(B, "local|other", "Appointment", AuditAction.Insert, at, "sec@a.tn"),
                Audit(B, "local|gone", "Appointment", AuditAction.Insert, at),
            ],
            staff:
            [
                new PlatformUsageStaffRow("local|1", A, "ali@a.tn", "Dr Ali", "admin"),
                new PlatformUsageStaffRow("local|2", A, "sec@a.tn", "Sonia", "secretary"),
            ]));

        var a = report.UsageCabinets.Single(c => c.ClinicId == A);
        Assert.Contains(a.StaffAccounts, s => s.StaffName == "Dr Ali" && s.StaffRole == "Administrateur");
        Assert.Contains(a.StaffAccounts, s => s.StaffName == "Sonia" && s.StaffRole == "Assistant(e) / Secrétaire");
        var b = report.UsageCabinets.Single(c => c.ClinicId == B);
        Assert.Equal(2, b.StaffAccounts.Count);
        Assert.All(b.StaffAccounts, s => Assert.Equal(PlatformUsageRules.DeletedAccountName, s.StaffName));
    }

    [Fact]
    public void An_Account_With_No_Name_Never_Shows_Its_Email()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8))],
            staff: [new PlatformUsageStaffRow("local|1", A, "dr.ali@cabinet.tn", "  ", "admin")]));

        var person = Assert.Single(Assert.Single(report.UsageCabinets).StaffAccounts);
        Assert.Equal(PlatformUsageRules.UnnamedAccount, person.StaffName);
        Assert.DoesNotContain("@", person.StaffName);
    }

    [Fact]
    public void Someone_Who_Only_Opened_The_App_Is_Listed_With_Their_Device_And_No_Action()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A"), Clinic(B, "Cabinet B"), Clinic(C, "Cabinet C")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8))],
            sessions:
            [
                Session("local|1", "Application Windows", Utc(12, 10, 8), Utc(12, 17, 8, 5)),
                Session("local|1", null, Utc(12, 10, 8), Utc(12, 17, 8, 9)),
                Session("local|3", "Application android", Utc(12, 1, 8), Utc(12, 17, 8, 57)),
                Session("local|4", "Chrome sur Windows", Utc(12, 9, 8), Utc(12, 17, 9)),
            ],
            staff:
            [
                new PlatformUsageStaffRow("local|1", A, "ali@a.tn", "Dr Ali", "admin"),
                new PlatformUsageStaffRow("local|3", B, "rawand@b.tn", "Rawand", "admin"),
                new PlatformUsageStaffRow("local|4", Guid.Parse("dddddddd-0000-0000-0000-000000000004"), "x@d.tn", "Hors liste", "admin"),
            ]));

        Assert.Equal("Application Windows, Navigateur",
            report.UsageCabinets.Single(c => c.ClinicId == A).StaffAccounts.Single().DeviceLabel);
        var b = report.UsageCabinets.Single(c => c.ClinicId == B);
        Assert.Equal(0, b.ActionCount);
        var opened = Assert.Single(b.StaffAccounts);
        Assert.Equal(("Rawand", 0, "Application Android"), (opened.StaffName, opened.ActionCount, opened.DeviceLabel));
        Assert.Equal(Utc(12, 17, 8, 57), opened.LastSeenAt);
        Assert.Equal(C, Assert.Single(report.IdleCabinets).ClinicId);
        Assert.Equal(1, report.UsageFigures.WorkedClinicCount);
    }

    [Fact]
    public void A_Session_Opened_That_Day_And_Renewed_Later_Still_Counts_As_Opened()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            sessions: [Session("local|1", "Edge sur Windows", Utc(12, 14, 8, 10), Utc(12, 16, 9))],
            staff: [new PlatformUsageStaffRow("local|1", A, "ali@a.tn", "Dr Ali", "admin")],
            day: new DateTime(2026, 12, 14)));

        var person = Assert.Single(Assert.Single(report.UsageCabinets).StaffAccounts);
        Assert.Equal(Utc(12, 14, 8, 10), person.LastSeenAt);
        Assert.Empty(report.IdleCabinets);
    }

    [Fact]
    public void Week_And_Last_Week_Are_Summed_On_Tunisian_Days()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit:
            [
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 14, 9)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 14, 10)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 7, 9)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 10, 9)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 11, 9)),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 13, 22, 30)),
            ]));

        var week = Assert.Single(report.UsageWeekRows);
        Assert.Equal(new[] { "lun. 14", "mar. 15", "mer. 16", "jeu. 17" }, report.WeekDayLabels);
        Assert.Equal(new[] { 2, 0, 0, 1 }, week.DayActionCounts);
        Assert.Equal(3, week.WeekToDateCount);
        Assert.Equal(4, week.LastWeekCount);
        Assert.Equal(3, report.UsageFigures.WeekToDateCount);
    }

    [Fact]
    public void Today_Is_Compared_With_Last_Week_Up_To_The_Same_Clock_Time_And_A_Past_Day_With_Whole_Days()
    {
        IReadOnlyList<PlatformUsageAuditRow> audit =
        [
            Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 7, 9)),
            Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 10, 9)),
            Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 10, 15)),
        ];

        var today = PlatformUsageReport.Build(Inputs([Clinic(A, "Cabinet A")], audit: audit));
        var later = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")], audit: audit, now: new DateTime(2026, 12, 18, 9, 0, 0, DateTimeKind.Utc)));

        Assert.Equal(2, today.UsageFigures.SameDaysLastWeekCount);
        Assert.Equal(3, later.UsageFigures.SameDaysLastWeekCount);
    }

    [Fact]
    public void Day_Waits_Average_The_Called_Visits_And_Skip_A_Call_Before_The_Arrival()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Update, Utc(12, 17, 8))],
            visits:
            [
                Visit(A, AppointmentStatus.Completed, arrived: Utc(12, 17, 8), called: Utc(12, 17, 8, 20), left: Utc(12, 17, 8, 40)),
                Visit(A, AppointmentStatus.InProgress, arrived: Utc(12, 17, 8, 10), called: Utc(12, 17, 8, 40)),
                Visit(A, AppointmentStatus.InProgress, arrived: Utc(12, 17, 9), called: Utc(12, 17, 8, 30)),
                Visit(A, AppointmentStatus.Scheduled, arrived: Utc(12, 17, 9, 5), walkIn: true),
            ]));

        var wait = Assert.Single(report.UsageCabinets).DayWaitingRoom;
        Assert.Equal((4, 3, 1, 1), (wait.ArrivedCount, wait.CalledInCount, wait.FinishedCount, wait.WalkInCount));
        Assert.Equal(25, wait.AverageWaitMinutes);
        Assert.Equal(30, wait.LongestWaitMinutes);
        Assert.Equal(25, report.UsageFigures.AverageWaitMinutes);
        Assert.Empty(report.WaitingRoomRows);
    }

    [Fact]
    public void The_All_Time_Waiting_Room_Comes_From_Its_Own_Read_Rounded_And_Named()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A"), Clinic(B, "Cabinet B")],
            waitingRoom:
            [
                new PlatformUsageWaitingRoomRow(A, 12, 10, 9, 2, 14.5, 41.4),
                new PlatformUsageWaitingRoomRow(B, 30, 28, 27, 0, null, null),
                new PlatformUsageWaitingRoomRow(C, 99, 99, 99, 0, 1, 1),
            ]));

        Assert.Equal(new[] { B, A }, report.WaitingRoomRows.Select(r => r.ClinicId));
        var a = report.WaitingRoomRows.Single(r => r.ClinicId == A);
        Assert.Equal(("Cabinet A", 12, 10, 9, 2, 15, 41),
            (a.Name, a.ArrivedCount, a.CalledInCount, a.FinishedCount, a.WalkInCount, a.AverageWaitMinutes, a.LongestWaitMinutes));
        Assert.Null(report.WaitingRoomRows.Single(r => r.ClinicId == B).AverageWaitMinutes);
    }

    [Fact]
    public void Rdv_Of_The_Day_Leave_Cancelled_Set_Aside_And_Busy_Slots_Out_Of_Booked()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Update, Utc(12, 17, 8))],
            visits:
            [
                Visit(A, AppointmentStatus.Completed, fiche: true),
                Visit(A, AppointmentStatus.Completed),
                Visit(A, AppointmentStatus.NoShow),
                Visit(A, AppointmentStatus.AwaitingClosure),
                Visit(A, AppointmentStatus.Scheduled),
                Visit(A, AppointmentStatus.Cancelled),
                Visit(A, AppointmentStatus.Confirmed, setAside: true),
                Visit(A, AppointmentStatus.Scheduled, hasPatient: false),
            ]));

        var rdv = Assert.Single(report.UsageCabinets).DayAppointments;
        Assert.Equal((5, 2, 1, 1, 1, 1, 1, 1),
            (rdv.BookedCount, rdv.DoneCount, rdv.WithFicheCount, rdv.NoShowCount, rdv.AwaitingClosureCount,
                rdv.UpcomingCount, rdv.CancelledCount, rdv.SetAsideCount));
    }

    [Fact]
    public void Action_Kinds_Follow_The_Display_Order_With_Reads_Before_Others()
    {
        var at = Utc(12, 17, 8);
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit:
            [
                Audit(A, "local|1", "Invoice", AuditAction.Insert, at),
                Audit(A, "local|1", "Payment", AuditAction.Insert, at),
                Audit(A, "local|1", "MedicalDocument", AuditAction.Read, at),
                Audit(A, "local|1", "Appointment", AuditAction.Update, at),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, at),
            ]));

        var labels = Assert.Single(report.UsageCabinets).ActionKinds.Select(k => k.Label).ToList();
        Assert.Equal(
            new[] { "RDV créés", "RDV modifiés ou clôturés", "Notes d'honoraires", PlatformUsageRules.ReadKindLabel, PlatformUsageRules.OtherKindLabel },
            labels);
    }

    [Fact]
    public void Totals_Read_The_Live_Patient_Count_Not_The_Nightly_Snapshot()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A", snapshotPatients: 3)],
            totals: [new PlatformUsageTotalsRow(A, 7, 4, 1, 2, 0, 1, 0, 0)]));

        var totals = Assert.Single(report.TotalsRows);
        Assert.Equal((7, 4, 1, 2), (totals.Patients, totals.Appointments, totals.UpcomingAppointmentCount, totals.FicheCount));
    }

    [Fact]
    public void A_Blank_Cabinet_Name_Reads_Cabinet_Sans_Nom_Everywhere()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "  ")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8))],
            waitingRoom: [new PlatformUsageWaitingRoomRow(A, 1, 1, 1, 0, 5, 5)],
            totals: [new PlatformUsageTotalsRow(A, 3, 4, 1, 2, 0, 1, 0, 0)]));

        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.UsageCabinets).Name);
        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.UsageWeekRows).Name);
        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.WaitingRoomRows).Name);
        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.TotalsRows).Name);
    }

    [Fact]
    public void Next_Day_Is_Offered_Only_For_A_Past_Day()
    {
        Assert.Null(PlatformUsageReport.Build(Inputs([Clinic(A, "Cabinet A")])).NextUsageDay);

        var past = PlatformUsageReport.Build(Inputs([Clinic(A, "Cabinet A")], day: new DateTime(2026, 12, 14)));
        Assert.Equal(new DateOnly(2026, 12, 15), past.NextUsageDay);
        Assert.Equal(new DateOnly(2026, 12, 13), past.PreviousUsageDay);
        Assert.Equal("Lundi 14 décembre 2026", past.DayLabel);
    }

    [Fact]
    public void The_Audit_Window_Starts_On_Monday_Of_Last_Week_In_Tunis()
    {
        var (from, to) = PlatformUsageReport.AuditWindow(Day);

        Assert.Equal(Utc(12, 6, 23), from);
        Assert.Equal(new DateTime(2026, 12, 17, 23, 0, 0, DateTimeKind.Utc).AddTicks(-1), to);
    }
}
