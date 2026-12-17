using ClinicManagement.Application.Common;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>Everything the « Utilisation » page is built from, read once per page open.</summary>
public sealed record PlatformUsageInputs(
    DateTime Day,
    DateTime NowUtc,
    IReadOnlyList<PlatformClinicRow> Clinics,
    IReadOnlyList<PlatformUsageAuditRow> AuditRows,
    IReadOnlyList<PlatformUsageAppointmentRow> DayAppointments,
    IReadOnlyList<PlatformUsageAppointmentRow> WaitingRoomVisits,
    IReadOnlyList<PlatformUsageSessionRow> DaySessions,
    IReadOnlyList<PlatformUsageStaffRow> Staff,
    IReadOnlyList<PlatformUsageTotalsRow> Totals);

/// <summary>
/// Pure: raw rows in, the page out. Days and hours are the clinic's (<see cref="ClinicClock"/>), « a real action »
/// is <see cref="PlatformUsageRules.IsRealAction"/>, and nothing here reads a clock or a database.
/// </summary>
public static class PlatformUsageReport
{
    private const string BrowserDevice = "Navigateur";

    /// <summary>The audit rows the page needs: Monday of last week through the end of the chosen day.</summary>
    public static (DateTime FromUtc, DateTime ToUtc) AuditWindow(DateTime clinicLocalDay) =>
        (ClinicClock.StartOfLocalDayUtc(PlatformUsageRules.WeekStart(clinicLocalDay).AddDays(-7)),
            ClinicClock.LastTickOfLocalDayUtc(clinicLocalDay.Date));

    public static PlatformUsageDto Build(PlatformUsageInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);

        var day = input.Day.Date;
        var today = ClinicClock.ClinicToday(input.NowUtc);
        var weekStart = PlatformUsageRules.WeekStart(day);
        var previousWeekStart = weekStart.AddDays(-7);
        var daysIntoWeek = (day - weekStart).Days;

        // One place for a blank stored name, so the card, the hour row and every table row agree.
        var clinics = input.Clinics
            .Select(c => string.IsNullOrWhiteSpace(c.Name) ? c with { Name = PlatformUsageRules.UnnamedClinic } : c)
            .ToList();

        var actions = input.AuditRows
            .Where(r => PlatformUsageRules.IsRealAction(r.UserId, r.EntityType))
            .Select(r => new LocalAction(r, ClinicClock.ToClinicLocal(r.OccurredAt)))
            .ToList();
        var dayActions = actions.Where(a => a.Local.Date == day).ToList();
        var actionsByClinicDay = actions
            .GroupBy(a => (a.Row.ClinicId, a.Local.Date))
            .ToDictionary(g => g.Key, g => g.Count());

        var staff = new StaffDirectory(input.Staff);
        var sessionsByUser = input.DaySessions
            .GroupBy(s => s.UserId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);
        var appointmentsByClinic = input.DayAppointments
            .GroupBy(a => a.ClinicId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var openedClinicIds = sessionsByUser.Keys
            .Select(staff.ById)
            .Where(s => s is not null)
            .Select(s => s!.ClinicId);
        var seen = dayActions.Select(a => a.Row.ClinicId).Concat(openedClinicIds).ToHashSet();

        var cabinets = clinics
            .Where(c => seen.Contains(c.ClinicId))
            .Select(c => Cabinet(
                c, today,
                dayActions.Where(a => a.Row.ClinicId == c.ClinicId).ToList(),
                appointmentsByClinic.GetValueOrDefault(c.ClinicId) ?? [],
                staff, sessionsByUser))
            .OrderByDescending(c => c.Actions)
            .ThenBy(c => c.Name, StringComparer.CurrentCulture)
            .ToList();

        var notOpened = clinics
            .Where(c => !seen.Contains(c.ClinicId))
            .OrderBy(c => c.Name, StringComparer.CurrentCulture)
            .Select(c => new PlatformUsageIdleClinicDto(c.ClinicId, c.Name))
            .ToList();

        int CountOn(Guid clinicId, DateTime date) => actionsByClinicDay.GetValueOrDefault((clinicId, date));
        int CountAll(DateTime date) => clinics.Sum(c => CountOn(c.ClinicId, date));

        var weekDays = Enumerable.Range(0, daysIntoWeek + 1).Select(i => weekStart.AddDays(i)).ToList();
        var week = clinics
            .Select(c => new PlatformUsageWeekRowDto(
                c.ClinicId,
                c.Name,
                weekDays.Select(d => CountOn(c.ClinicId, d)).ToList(),
                weekDays.Sum(d => CountOn(c.ClinicId, d)),
                Enumerable.Range(0, 7).Sum(i => CountOn(c.ClinicId, previousWeekStart.AddDays(i)))))
            .Where(r => r.WeekToDate > 0 || r.LastWeek > 0)
            .OrderByDescending(r => r.WeekToDate)
            .ThenByDescending(r => r.LastWeek)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        var lastDays = Enumerable.Range(0, 8)
            .Select(i => day.AddDays(i - 7))
            .Select(d => new PlatformUsageDayDto(DateOnly.FromDateTime(d), PlatformUsageRules.ShortDayLabel(d), CountAll(d)))
            .ToList();

        var dayWaits = Waits(input.DayAppointments);
        var figures = new PlatformUsageFiguresDto(
            ClinicsWorked: cabinets.Count(c => c.Actions > 0),
            ClinicsTotal: clinics.Count,
            Actions: cabinets.Sum(c => c.Actions),
            Arrived: dayWaits.Arrived,
            CalledIn: dayWaits.CalledIn,
            AverageWaitMinutes: dayWaits.AverageWaitMinutes,
            WeekToDate: weekDays.Sum(CountAll),
            SameDaysLastWeek: Enumerable.Range(0, daysIntoWeek + 1).Sum(i => CountAll(previousWeekStart.AddDays(i))));

        var clinicNames = clinics.ToDictionary(c => c.ClinicId, c => c.Name);
        var waitingRoom = input.WaitingRoomVisits
            .Where(v => clinicNames.ContainsKey(v.ClinicId))
            .GroupBy(v => v.ClinicId)
            .Select(g =>
            {
                var w = Waits(g);
                return new PlatformUsageWaitingRoomRowDto(
                    g.Key, clinicNames[g.Key], w.Arrived, w.CalledIn, w.Finished, w.WalkIns,
                    w.AverageWaitMinutes, w.LongestWaitMinutes);
            })
            .OrderByDescending(r => r.Arrived)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        var totalsByClinic = input.Totals.ToDictionary(t => t.ClinicId);
        var totals = clinics
            .Select(c =>
            {
                var t = totalsByClinic.GetValueOrDefault(c.ClinicId);
                return new PlatformUsageTotalsRowDto(
                    c.ClinicId, c.Name, c.Patients,
                    t?.Appointments ?? 0, t?.UpcomingAppointments ?? 0, t?.Fiches ?? 0,
                    t?.Devis ?? 0, t?.Notes ?? 0, t?.Documents ?? 0, t?.Files ?? 0);
            })
            .OrderByDescending(r => r.Patients)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        return new PlatformUsageDto(
            Day: DateOnly.FromDateTime(day),
            DayLabel: PlatformUsageRules.DayLabel(day),
            PreviousDay: DateOnly.FromDateTime(day.AddDays(-1)),
            NextDay: day < today ? DateOnly.FromDateTime(day.AddDays(1)) : null,
            ComputedAt: input.NowUtc,
            Figures: figures,
            Cabinets: cabinets,
            NotOpened: notOpened,
            LastDays: lastDays,
            WeekDayLabels: weekDays.Select(PlatformUsageRules.ShortDayLabel).ToList(),
            Week: week,
            WaitingRoom: waitingRoom,
            Totals: totals);
    }

    private static PlatformUsageClinicDto Cabinet(
        PlatformClinicRow clinic,
        DateTime today,
        IReadOnlyList<LocalAction> actions,
        IReadOnlyList<PlatformUsageAppointmentRow> appointments,
        StaffDirectory staff,
        IReadOnlyDictionary<string, List<PlatformUsageSessionRow>> sessionsByUser)
    {
        var acted = actions
            .GroupBy(a => staff.Resolve(a.Row)?.UserId ?? $"?{a.Row.UserId}", StringComparer.Ordinal)
            .Select(g =>
            {
                var account = staff.Resolve(g.First().Row);
                var sessions = account is null ? null : sessionsByUser.GetValueOrDefault(account.UserId);
                return (Key: g.Key, Dto: new PlatformUsageStaffDto(
                    StaffName: account is null ? PlatformUsageRules.DeletedAccountName : NameOf(account),
                    StaffRole: account is null ? string.Empty : RoleLabels.French(account.Role),
                    Actions: g.Count(),
                    FirstAt: g.Min(a => a.Row.OccurredAt),
                    LastAt: g.Max(a => a.Row.OccurredAt),
                    DeviceLabel: Devices(sessions),
                    OpenedAt: sessions?.Max(s => s.LastRotatedAt)));
            })
            .ToList();

        var actedKeys = acted.Select(a => a.Key).ToHashSet(StringComparer.Ordinal);
        var openedOnly = sessionsByUser
            .Where(kv => !actedKeys.Contains(kv.Key) && staff.ById(kv.Key)?.ClinicId == clinic.ClinicId)
            .Select(kv => new PlatformUsageStaffDto(
                StaffName: NameOf(staff.ById(kv.Key)!),
                StaffRole: RoleLabels.French(staff.ById(kv.Key)!.Role),
                Actions: 0,
                FirstAt: null,
                LastAt: null,
                DeviceLabel: Devices(kv.Value),
                OpenedAt: kv.Value.Max(s => s.LastRotatedAt)));

        var people = acted.Select(a => a.Dto)
            .OrderByDescending(s => s.Actions)
            .ThenBy(s => s.StaffName, StringComparer.CurrentCulture)
            .Concat(openedOnly.OrderBy(s => s.StaffName, StringComparer.CurrentCulture))
            .ToList();

        var kindOrder = PlatformUsageRules.Kinds.Select(k => k.Label).Append(PlatformUsageRules.OtherKindLabel).ToList();
        var actionCounts = actions
            .GroupBy(a => PlatformUsageRules.KindOf(a.Row.EntityType, a.Row.Action))
            .Select(g => new PlatformUsageActionCountDto(g.Key, g.Count()))
            .OrderBy(k => kindOrder.IndexOf(k.Label))
            .ToList();

        var hours = actions
            .GroupBy(a => a.Local.Hour)
            .OrderBy(g => g.Key)
            .Select(g => new PlatformUsageHourDto(g.Key, g.Count()))
            .ToList();

        return new PlatformUsageClinicDto(
            ClinicId: clinic.ClinicId,
            Name: clinic.Name,
            City: clinic.City,
            CoverLabel: PlatformUsageRules.CoverLabel(clinic, today),
            Actions: actions.Count,
            FirstAt: actions.Count == 0 ? null : actions.Min(a => a.Row.OccurredAt),
            LastAt: actions.Count == 0 ? null : actions.Max(a => a.Row.OccurredAt),
            Hours: hours,
            Staff: people,
            ActionCounts: actionCounts,
            AppointmentsToday: Appointments(appointments),
            WaitingRoomToday: Waits(appointments));
    }

    private static PlatformUsageAppointmentsDto Appointments(IReadOnlyList<PlatformUsageAppointmentRow> rows)
    {
        var withPatient = rows.Where(a => a.HasPatient).ToList();
        var live = withPatient.Where(a => a.Status != AppointmentStatus.Cancelled).ToList();
        var booked = live.Where(a => !a.IsSetAside).ToList();

        return new PlatformUsageAppointmentsDto(
            Booked: booked.Count,
            Done: booked.Count(a => a.Status == AppointmentStatus.Completed),
            WithFiche: booked.Count(a => a.HasFiche),
            NoShow: booked.Count(a => a.Status == AppointmentStatus.NoShow),
            AwaitingClosure: booked.Count(a => a.Status == AppointmentStatus.AwaitingClosure),
            Upcoming: booked.Count(a => a.Status is AppointmentStatus.Scheduled or AppointmentStatus.Confirmed or AppointmentStatus.InProgress),
            Cancelled: withPatient.Count(a => a.Status == AppointmentStatus.Cancelled),
            SetAside: live.Count(a => a.IsSetAside));
    }

    private static PlatformUsageWaitDto Waits(IEnumerable<PlatformUsageAppointmentRow> rows)
    {
        var list = rows.ToList();
        var waits = list
            .Where(a => a.ArrivedAtUtc is not null && a.CalledInAtUtc is not null && a.CalledInAtUtc >= a.ArrivedAtUtc)
            .Select(a => (a.CalledInAtUtc!.Value - a.ArrivedAtUtc!.Value).TotalMinutes)
            .ToList();

        return new PlatformUsageWaitDto(
            Arrived: list.Count(a => a.ArrivedAtUtc is not null),
            CalledIn: list.Count(a => a.CalledInAtUtc is not null),
            Finished: list.Count(a => a.LeftChairAtUtc is not null),
            WalkIns: list.Count(a => a.IsWalkIn),
            AverageWaitMinutes: waits.Count == 0 ? null : (int)Math.Round(waits.Average(), MidpointRounding.AwayFromZero),
            LongestWaitMinutes: waits.Count == 0 ? null : (int)Math.Round(waits.Max(), MidpointRounding.AwayFromZero));
    }

    private static string? Devices(IReadOnlyCollection<PlatformUsageSessionRow>? sessions) =>
        sessions is null || sessions.Count == 0
            ? null
            : string.Join(", ", sessions
                .Select(s => string.IsNullOrWhiteSpace(s.DeviceLabel) ? BrowserDevice : s.DeviceLabel.Trim())
                .Distinct(StringComparer.Ordinal)
                .Order(StringComparer.CurrentCulture));

    private static string NameOf(PlatformUsageStaffRow account) =>
        !string.IsNullOrWhiteSpace(account.FullName) ? account.FullName.Trim()
        : !string.IsNullOrWhiteSpace(account.Email) ? account.Email.Trim()
        : PlatformUsageRules.DeletedAccountName;

    private sealed record LocalAction(PlatformUsageAuditRow Row, DateTime Local);

    /// <summary>Who wrote an audit row: its user id first, else its address within the same cabinet.</summary>
    private sealed class StaffDirectory
    {
        private readonly Dictionary<string, PlatformUsageStaffRow> _byId;
        private readonly Dictionary<(Guid, string), PlatformUsageStaffRow> _byEmail;

        public StaffDirectory(IReadOnlyList<PlatformUsageStaffRow> staff)
        {
            _byId = staff
                .GroupBy(s => s.UserId, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
            _byEmail = staff
                .Where(s => !string.IsNullOrWhiteSpace(s.Email))
                .GroupBy(s => (s.ClinicId, s.Email!.Trim().ToLowerInvariant()))
                .ToDictionary(g => g.Key, g => g.First());
        }

        public PlatformUsageStaffRow? ById(string userId) => _byId.GetValueOrDefault(userId);

        public PlatformUsageStaffRow? Resolve(PlatformUsageAuditRow row) =>
            _byId.TryGetValue(row.UserId, out var byId) ? byId
            : row.UserEmail is { } email
              && _byEmail.TryGetValue((row.ClinicId, email.Trim().ToLowerInvariant()), out var byEmail)
                ? byEmail
                : null;
    }
}
