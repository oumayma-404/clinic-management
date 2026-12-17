namespace ClinicManagement.Application.Features.Platform.Dtos;

/// <summary>The console's « Utilisation » page for one Tunisian day, computed when it is asked for.</summary>
public sealed record PlatformUsageDto(
    DateOnly Day,
    string DayLabel,
    DateOnly PreviousDay,
    DateOnly? NextDay,
    DateTime ComputedAt,
    PlatformUsageFiguresDto Figures,
    IReadOnlyList<PlatformUsageClinicDto> Cabinets,
    IReadOnlyList<PlatformUsageIdleClinicDto> NotOpened,
    IReadOnlyList<PlatformUsageDayDto> LastDays,
    IReadOnlyList<string> WeekDayLabels,
    IReadOnlyList<PlatformUsageWeekRowDto> Week,
    IReadOnlyList<PlatformUsageWaitingRoomRowDto> WaitingRoom,
    IReadOnlyList<PlatformUsageTotalsRowDto> Totals);

public sealed record PlatformUsageFiguresDto(
    int ClinicsWorked,
    int ClinicsTotal,
    int Actions,
    int Arrived,
    int CalledIn,
    int? AverageWaitMinutes,
    int WeekToDate,
    int SameDaysLastWeek);

/// <summary>One cabinet that recorded something or opened the app on the day.</summary>
public sealed record PlatformUsageClinicDto(
    Guid ClinicId,
    string Name,
    string? City,
    string CoverLabel,
    int Actions,
    DateTime? FirstAt,
    DateTime? LastAt,
    IReadOnlyList<PlatformUsageHourDto> Hours,
    IReadOnlyList<PlatformUsageStaffDto> Staff,
    IReadOnlyList<PlatformUsageActionCountDto> ActionCounts,
    PlatformUsageAppointmentsDto AppointmentsToday,
    PlatformUsageWaitDto WaitingRoomToday);

public sealed record PlatformUsageHourDto(int Hour, int Actions);

/// <summary>A staff account of the cabinet — never a patient. <c>OpenedAt</c> is its last session renewal that day.</summary>
public sealed record PlatformUsageStaffDto(
    string StaffName,
    string StaffRole,
    int Actions,
    DateTime? FirstAt,
    DateTime? LastAt,
    string? DeviceLabel,
    DateTime? OpenedAt);

public sealed record PlatformUsageActionCountDto(string Label, int Count);

public sealed record PlatformUsageAppointmentsDto(
    int Booked,
    int Done,
    int WithFiche,
    int NoShow,
    int AwaitingClosure,
    int Upcoming,
    int Cancelled,
    int SetAside);

public sealed record PlatformUsageWaitDto(
    int Arrived,
    int CalledIn,
    int Finished,
    int WalkIns,
    int? AverageWaitMinutes,
    int? LongestWaitMinutes);

public sealed record PlatformUsageIdleClinicDto(Guid ClinicId, string Name);

public sealed record PlatformUsageDayDto(DateOnly Day, string DayLabel, int Actions);

/// <summary><c>DayActions</c> lines up with <see cref="PlatformUsageDto.WeekDayLabels"/>.</summary>
public sealed record PlatformUsageWeekRowDto(
    Guid ClinicId, string Name, IReadOnlyList<int> DayActions, int WeekToDate, int LastWeek);

public sealed record PlatformUsageWaitingRoomRowDto(
    Guid ClinicId,
    string Name,
    int Arrived,
    int CalledIn,
    int Finished,
    int WalkIns,
    int? AverageWaitMinutes,
    int? LongestWaitMinutes);

public sealed record PlatformUsageTotalsRowDto(
    Guid ClinicId,
    string Name,
    int Patients,
    int Appointments,
    int UpcomingAppointments,
    int FicheCount,
    int DevisCount,
    int NoteCount,
    int DocumentCount,
    int FileCount);
