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

    private static PlatformClinicRow Clinic(Guid id, string name, int patients = 0) =>
        new(id, name, "Tunis", Utc(11, 1, 9), true, null, new DateTime(2027, 12, 31), false,
            SubscriptionPeriodKind.Paid, 0, patients, 0, 0, 0, 0, null, null, null);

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
        new(clinic, Utc(12, 17, 9), status, hasPatient, setAside, fiche, arrived, called, left, walkIn);

    private static PlatformUsageInputs Inputs(
        IReadOnlyList<PlatformClinicRow> clinics,
        IReadOnlyList<PlatformUsageAuditRow>? audit = null,
        IReadOnlyList<PlatformUsageAppointmentRow>? visits = null,
        IReadOnlyList<PlatformUsageSessionRow>? sessions = null,
        IReadOnlyList<PlatformUsageStaffRow>? staff = null,
        IReadOnlyList<PlatformUsageTotalsRow>? totals = null,
        DateTime? day = null) =>
        new(day ?? Day, Now, clinics, audit ?? [], visits ?? [], visits ?? [], sessions ?? [], staff ?? [], totals ?? []);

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
                Audit(A, "local|1", "PatientLegacyHistoryEntry", AuditAction.Insert, at),
            ]));

        Assert.Equal(2, Assert.Single(report.Cabinets).Actions);
        Assert.Equal(2, report.Figures.Actions);
        Assert.Equal(1, report.Figures.ClinicsWorked);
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

        var cabinet = Assert.Single(report.Cabinets);
        Assert.Equal(1, cabinet.Actions);
        Assert.Equal(0, Assert.Single(cabinet.Hours).Hour);
        Assert.Equal(1, report.LastDays.Single(d => d.Day == new DateOnly(2026, 12, 16)).Actions);
        Assert.Equal(1, report.LastDays.Single(d => d.Day == new DateOnly(2026, 12, 17)).Actions);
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
            ],
            staff:
            [
                new PlatformUsageStaffRow("local|1", A, "ali@a.tn", "Dr Ali", "admin"),
                new PlatformUsageStaffRow("local|2", A, "sec@a.tn", "Sonia", "secretary"),
            ]));

        var a = report.Cabinets.Single(c => c.ClinicId == A);
        Assert.Contains(a.Staff, s => s.StaffName == "Dr Ali" && s.StaffRole == "Administrateur");
        Assert.Contains(a.Staff, s => s.StaffName == "Sonia" && s.StaffRole == "Assistant(e) / Secrétaire");
        var b = report.Cabinets.Single(c => c.ClinicId == B);
        Assert.Equal(PlatformUsageRules.DeletedAccountName, Assert.Single(b.Staff).StaffName);
    }

    [Fact]
    public void Someone_Who_Only_Opened_The_App_Is_Listed_With_Their_Device_And_No_Action()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A"), Clinic(B, "Cabinet B"), Clinic(C, "Cabinet C")],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8))],
            sessions:
            [
                new PlatformUsageSessionRow("local|1", "Application Windows", Utc(12, 17, 8, 5)),
                new PlatformUsageSessionRow("local|1", null, Utc(12, 17, 8, 9)),
                new PlatformUsageSessionRow("local|3", "Application android", Utc(12, 17, 8, 57)),
            ],
            staff:
            [
                new PlatformUsageStaffRow("local|1", A, "ali@a.tn", "Dr Ali", "admin"),
                new PlatformUsageStaffRow("local|3", B, "rawand@b.tn", "Rawand", "admin"),
            ]));

        Assert.Equal("Application Windows, Navigateur", report.Cabinets.Single(c => c.ClinicId == A).Staff.Single().DeviceLabel);
        var b = report.Cabinets.Single(c => c.ClinicId == B);
        Assert.Equal(0, b.Actions);
        var opened = Assert.Single(b.Staff);
        Assert.Equal(("Rawand", 0, "Application android"), (opened.StaffName, opened.Actions, opened.DeviceLabel));
        Assert.Equal(Utc(12, 17, 8, 57), opened.OpenedAt);
        Assert.Equal(C, Assert.Single(report.NotOpened).ClinicId);
        Assert.Equal(1, report.Figures.ClinicsWorked);
    }

    [Fact]
    public void Week_Last_Week_And_Same_Days_Are_Summed_On_Tunisian_Days()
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

        var week = Assert.Single(report.Week);
        Assert.Equal(new[] { "lun. 14", "mar. 15", "mer. 16", "jeu. 17" }, report.WeekDayLabels);
        Assert.Equal(new[] { 2, 0, 0, 1 }, week.DayActions);
        Assert.Equal(3, week.WeekToDate);
        Assert.Equal(4, week.LastWeek);
        Assert.Equal(3, report.Figures.WeekToDate);
        Assert.Equal(2, report.Figures.SameDaysLastWeek);
    }

    [Fact]
    public void Waits_Average_The_Called_Visits_And_Skip_A_Call_Before_The_Arrival()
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

        var wait = Assert.Single(report.Cabinets).WaitingRoomToday;
        Assert.Equal((4, 3, 1, 1), (wait.Arrived, wait.CalledIn, wait.Finished, wait.WalkIns));
        Assert.Equal(25, wait.AverageWaitMinutes);
        Assert.Equal(30, wait.LongestWaitMinutes);
        Assert.Equal(25, report.Figures.AverageWaitMinutes);
        var allTime = Assert.Single(report.WaitingRoom);
        Assert.Equal(4, allTime.Arrived);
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

        var rdv = Assert.Single(report.Cabinets).AppointmentsToday;
        Assert.Equal((5, 2, 1, 1, 1, 1, 1, 1),
            (rdv.Booked, rdv.Done, rdv.WithFiche, rdv.NoShow, rdv.AwaitingClosure, rdv.Upcoming, rdv.Cancelled, rdv.SetAside));
    }

    [Fact]
    public void Action_Counts_Follow_The_Kinds_Order_And_Payments_Hide_In_Others()
    {
        var at = Utc(12, 17, 8);
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "Cabinet A")],
            audit:
            [
                Audit(A, "local|1", "Invoice", AuditAction.Insert, at),
                Audit(A, "local|1", "Payment", AuditAction.Insert, at),
                Audit(A, "local|1", "Appointment", AuditAction.Update, at),
                Audit(A, "local|1", "Appointment", AuditAction.Insert, at),
            ]));

        var labels = Assert.Single(report.Cabinets).ActionCounts.Select(k => k.Label).ToList();
        Assert.Equal(new[] { "RDV créés", "RDV modifiés", "Notes d'honoraires", PlatformUsageRules.OtherKindLabel }, labels);
        Assert.DoesNotContain(labels, l => l.Contains("aiement", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void A_Blank_Cabinet_Name_Reads_Cabinet_Sans_Nom_Everywhere()
    {
        var report = PlatformUsageReport.Build(Inputs(
            [Clinic(A, "  ", patients: 3)],
            audit: [Audit(A, "local|1", "Appointment", AuditAction.Insert, Utc(12, 17, 8))],
            totals: [new PlatformUsageTotalsRow(A, 4, 1, 2, 0, 1, 0, 0)]));

        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.Cabinets).Name);
        Assert.Equal(PlatformUsageRules.UnnamedClinic, Assert.Single(report.Week).Name);
        var totals = Assert.Single(report.Totals);
        Assert.Equal((PlatformUsageRules.UnnamedClinic, 3, 4, 2), (totals.Name, totals.Patients, totals.Appointments, totals.FicheCount));
    }

    [Fact]
    public void Next_Day_Is_Offered_Only_For_A_Past_Day()
    {
        Assert.Null(PlatformUsageReport.Build(Inputs([Clinic(A, "Cabinet A")])).NextDay);

        var past = PlatformUsageReport.Build(Inputs([Clinic(A, "Cabinet A")], day: new DateTime(2026, 12, 14)));
        Assert.Equal(new DateOnly(2026, 12, 15), past.NextDay);
        Assert.Equal(new DateOnly(2026, 12, 13), past.PreviousDay);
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
