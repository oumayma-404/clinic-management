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
    IReadOnlyList<PlatformUsageWaitingRoomRow> WaitingRoom,
    IReadOnlyList<PlatformUsageSessionRow> DaySessions,
    IReadOnlyList<PlatformUsageStaffRow> Staff,
    IReadOnlyList<PlatformUsageTotalsRow> Totals);

/// <summary>Pure: raw rows in, the page out — days and hours are the clinic's, and nothing here reads a clock or a database.</summary>
public static class PlatformUsageReport
{
    /// <summary>The audit rows the page needs: Monday of last week through the end of the chosen day.</summary>
    public static (DateTime FromUtc, DateTime ToUtc) AuditWindow(DateTime clinicLocalDay) =>
        (ClinicClock.StartOfLocalDayUtc(ClinicClock.WeekStart(clinicLocalDay).AddDays(-7)),
            ClinicClock.LastTickOfLocalDayUtc(clinicLocalDay));

    public static PlatformUsageDto Build(PlatformUsageInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);

        var day = input.Day.Date;
        var today = ClinicClock.ClinicToday(input.NowUtc);
        var weekStart = ClinicClock.WeekStart(day);
        var previousWeekStart = weekStart.AddDays(-7);
        var daysIntoWeek = (day - weekStart).Days;
        var (dayFromUtc, dayToUtc) = ClinicClock.LocalDayRangeUtc(day);

        // One place for a blank stored name, so the card, the hour row and every table row agree.
        var clinics = input.Clinics
            .Select(c => string.IsNullOrWhiteSpace(c.Name) ? c with { Name = PlatformUsageRules.UnnamedClinic } : c)
            .ToList();
        var clinicIds = clinics.Select(c => c.ClinicId).ToHashSet();
        var staff = new StaffDirectory(input.Staff);

        var actions = input.AuditRows
            .Where(r => clinicIds.Contains(r.ClinicId) && PlatformUsageRules.IsRealAction(r.UserId, r.EntityType))
            .Select(r => new LocalAction(r, ClinicClock.ToClinicLocal(r.OccurredAt), staff.Resolve(r)))
            .ToList();
        var dayActions = actions.Where(a => a.Local.Date == day).ToList();
        var dayActionsByClinic = dayActions.ToLookup(a => a.Row.ClinicId);
        var actionsByClinicDay = actions
            .GroupBy(a => (a.Row.ClinicId, a.Local.Date))
            .ToDictionary(g => g.Key, g => g.Count());

        var opened = input.DaySessions
            .Select(s => (Session: s, Account: staff.ById(s.UserId)))
            .Where(x => x.Account is not null && clinicIds.Contains(x.Account.ClinicId))
            .GroupBy(x => x.Account!.UserId, StringComparer.Ordinal)
            .Select(g => new OpenedAccount(
                g.First().Account!,
                Devices(g.Select(x => x.Session)),
                g.Max(x => SeenWithin(x.Session, dayFromUtc, dayToUtc))))
            .ToList();
        var openedByClinic = opened.ToLookup(o => o.Account.ClinicId);
        var dayAppointments = input.DayAppointments.Where(a => clinicIds.Contains(a.ClinicId)).ToList();
        var appointmentsByClinic = dayAppointments.ToLookup(a => a.ClinicId);

        var seen = dayActions.Select(a => a.Row.ClinicId).Concat(opened.Select(o => o.Account.ClinicId)).ToHashSet();

        var cabinets = clinics
            .Where(c => seen.Contains(c.ClinicId))
            .Select(c => Cabinet(
                c, today, dayActionsByClinic[c.ClinicId].ToList(), appointmentsByClinic[c.ClinicId].ToList(),
                openedByClinic[c.ClinicId].ToList()))
            .OrderByDescending(c => c.ActionCount)
            .ThenBy(c => c.Name, StringComparer.CurrentCulture)
            .ToList();

        var idle = clinics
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
            .Where(r => r.WeekToDateCount > 0 || r.LastWeekCount > 0)
            .OrderByDescending(r => r.WeekToDateCount)
            .ThenByDescending(r => r.LastWeekCount)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        // Today is compared with last week up to the same clock time, or a steady cabinet always reads as a drop.
        var sameDaysEnd = day == today
            ? ClinicClock.ToClinicLocal(input.NowUtc).AddDays(-7)
            : previousWeekStart.AddDays(daysIntoWeek + 1).AddTicks(-1);
        var sameDaysLastWeek = actions.Count(a => a.Local >= previousWeekStart && a.Local <= sameDaysEnd);

        var lastDays = Enumerable.Range(0, 8)
            .Select(i => day.AddDays(i - 7))
            .Select(d => new PlatformUsageDayDto(DateOnly.FromDateTime(d), PlatformUsageRules.ShortDayLabel(d), CountAll(d)))
            .ToList();

        var dayWaits = Waits(dayAppointments);
        var figures = new PlatformUsageFiguresDto(
            WorkedClinicCount: cabinets.Count(c => c.ActionCount > 0),
            ClinicCount: clinics.Count,
            ActionCount: dayActions.Count,
            ArrivedCount: dayWaits.ArrivedCount,
            CalledInCount: dayWaits.CalledInCount,
            AverageWaitMinutes: dayWaits.AverageWaitMinutes,
            WeekToDateCount: weekDays.Sum(CountAll),
            SameDaysLastWeekCount: sameDaysLastWeek);

        var clinicNames = clinics.ToDictionary(c => c.ClinicId, c => c.Name);
        var waitingRoom = input.WaitingRoom
            .Where(w => clinicNames.ContainsKey(w.ClinicId))
            .Select(w => new PlatformUsageWaitingRoomRowDto(
                w.ClinicId, clinicNames[w.ClinicId], w.Arrived, w.CalledIn, w.Finished, w.WalkIns,
                Minutes(w.AverageWaitMinutes), Minutes(w.LongestWaitMinutes)))
            .OrderByDescending(r => r.ArrivedCount)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        var totalsByClinic = input.Totals.ToDictionary(t => t.ClinicId);
        var totals = clinics
            .Select(c =>
            {
                var t = totalsByClinic.GetValueOrDefault(c.ClinicId);
                return new PlatformUsageTotalsRowDto(
                    c.ClinicId, c.Name, t?.Patients ?? 0,
                    t?.Appointments ?? 0, t?.UpcomingAppointments ?? 0, t?.Fiches ?? 0,
                    t?.Devis ?? 0, t?.Notes ?? 0, t?.Documents ?? 0, t?.Files ?? 0);
            })
            .OrderByDescending(r => r.Patients)
            .ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();

        return new PlatformUsageDto(
            UsageDay: DateOnly.FromDateTime(day),
            DayLabel: PlatformUsageRules.DayLabel(day),
            PreviousUsageDay: DateOnly.FromDateTime(day.AddDays(-1)),
            NextUsageDay: day < today ? DateOnly.FromDateTime(day.AddDays(1)) : null,
            ComputedAt: input.NowUtc,
            UsageFigures: figures,
            UsageCabinets: cabinets,
            IdleCabinets: idle,
            LastDayCounts: lastDays,
            WeekDayLabels: weekDays.Select(PlatformUsageRules.ShortDayLabel).ToList(),
            UsageWeekRows: week,
            WaitingRoomRows: waitingRoom,
            TotalsRows: totals);
    }

    private static PlatformUsageClinicDto Cabinet(
        PlatformClinicRow clinic,
        DateTime today,
        IReadOnlyList<LocalAction> actions,
        IReadOnlyList<PlatformUsageAppointmentRow> appointments,
        IReadOnlyList<OpenedAccount> opened)
    {
        var openedByUser = opened.ToDictionary(o => o.Account.UserId, StringComparer.Ordinal);

        // An unresolved author keeps its own raw id as the key, so two deleted accounts stay two rows.
        var acted = actions
            .GroupBy(a => a.Account?.UserId ?? a.Row.UserId, StringComparer.Ordinal)
            .Select(g =>
            {
                var account = g.First().Account;
                var session = account is null ? null : openedByUser.GetValueOrDefault(account.UserId);
                return new PlatformUsageStaffDto(
                    StaffName: account is null ? PlatformUsageRules.DeletedAccountName : NameOf(account),
                    StaffRole: account is null ? string.Empty : RoleLabels.French(account.Role),
                    ActionCount: g.Count(),
                    FirstActionAt: g.Min(a => a.Row.OccurredAt),
                    LastActionAt: g.Max(a => a.Row.OccurredAt),
                    DeviceLabel: session?.Devices,
                    LastSeenAt: session?.LastSeenAt);
            })
            .ToList();

        var actedIds = actions.Where(a => a.Account is not null).Select(a => a.Account!.UserId).ToHashSet(StringComparer.Ordinal);
        var openedOnly = opened
            .Where(o => !actedIds.Contains(o.Account.UserId))
            .Select(o => new PlatformUsageStaffDto(
                StaffName: NameOf(o.Account),
                StaffRole: RoleLabels.French(o.Account.Role),
                ActionCount: 0,
                FirstActionAt: null,
                LastActionAt: null,
                DeviceLabel: o.Devices,
                LastSeenAt: o.LastSeenAt));

        var people = acted
            .OrderByDescending(s => s.ActionCount)
            .ThenBy(s => s.StaffName, StringComparer.CurrentCulture)
            .Concat(openedOnly.OrderBy(s => s.StaffName, StringComparer.CurrentCulture))
            .ToList();

        var kinds = actions
            .GroupBy(a => PlatformUsageRules.KindOf(a.Row.EntityType, a.Row.Action))
            .Select(g => new PlatformUsageActionCountDto(g.Key, g.Count()))
            .OrderBy(k => PlatformUsageRules.KindRank(k.Label))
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
            ActionCount: actions.Count,
            FirstActionAt: actions.Count == 0 ? null : actions.Min(a => a.Row.OccurredAt),
            LastActionAt: actions.Count == 0 ? null : actions.Max(a => a.Row.OccurredAt),
            ActionHours: hours,
            StaffAccounts: people,
            ActionKinds: kinds,
            DayAppointments: Appointments(appointments),
            DayWaitingRoom: Waits(appointments));
    }

    private static PlatformUsageAppointmentsDto Appointments(IReadOnlyList<PlatformUsageAppointmentRow> rows)
    {
        var withPatient = rows.Where(a => a.HasPatient).ToList();
        var live = withPatient.Where(a => a.Status != AppointmentStatus.Cancelled).ToList();
        var booked = live.Where(a => !a.IsSetAside).ToList();

        return new PlatformUsageAppointmentsDto(
            BookedCount: booked.Count,
            DoneCount: booked.Count(a => a.Status == AppointmentStatus.Completed),
            WithFicheCount: booked.Count(a => a.HasFiche),
            NoShowCount: booked.Count(a => a.Status == AppointmentStatus.NoShow),
            AwaitingClosureCount: booked.Count(a => a.Status == AppointmentStatus.AwaitingClosure),
            UpcomingCount: booked.Count(a => PlatformUsageRules.UpcomingStatuses.Contains(a.Status)),
            CancelledCount: withPatient.Count(a => a.Status == AppointmentStatus.Cancelled),
            SetAsideCount: live.Count(a => a.IsSetAside));
    }

    private static PlatformUsageWaitDto Waits(IReadOnlyList<PlatformUsageAppointmentRow> rows)
    {
        var waits = rows
            .Where(a => a.ArrivedAtUtc is not null && a.CalledInAtUtc is not null && a.CalledInAtUtc >= a.ArrivedAtUtc)
            .Select(a => (a.CalledInAtUtc!.Value - a.ArrivedAtUtc!.Value).TotalMinutes)
            .ToList();

        return new PlatformUsageWaitDto(
            ArrivedCount: rows.Count(a => a.ArrivedAtUtc is not null),
            CalledInCount: rows.Count(a => a.CalledInAtUtc is not null),
            FinishedCount: rows.Count(a => a.LeftChairAtUtc is not null),
            WalkInCount: rows.Count(a => a.IsWalkIn),
            AverageWaitMinutes: waits.Count == 0 ? null : Minutes(waits.Average()),
            LongestWaitMinutes: waits.Count == 0 ? null : Minutes(waits.Max()));
    }

    private static int? Minutes(double? minutes) =>
        minutes is { } value ? (int)Math.Round(value, MidpointRounding.AwayFromZero) : null;

    /// <summary>The session's last sign of life inside the day: its renewal when that is in the day, else its opening.</summary>
    private static DateTime SeenWithin(PlatformUsageSessionRow session, DateTime dayFromUtc, DateTime dayToUtc) =>
        session.LastRotatedAt >= dayFromUtc && session.LastRotatedAt <= dayToUtc ? session.LastRotatedAt : session.CreatedAt;

    private static string Devices(IEnumerable<PlatformUsageSessionRow> sessions) =>
        string.Join(", ", sessions
            .Select(s => PlatformUsageRules.DeviceLabel(s.DeviceLabel))
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.CurrentCulture));

    private static string NameOf(PlatformUsageStaffRow account) =>
        string.IsNullOrWhiteSpace(account.FullName) ? PlatformUsageRules.UnnamedAccount : account.FullName.Trim();

    private sealed record LocalAction(PlatformUsageAuditRow Row, DateTime Local, PlatformUsageStaffRow? Account);

    private sealed record OpenedAccount(PlatformUsageStaffRow Account, string Devices, DateTime LastSeenAt);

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
