namespace ClinicManagement.Application.Features.Platform.Dtos;

/// <summary>The console's « Utilisation » page for one Tunisian day, computed when it is asked for.</summary>
public sealed record PlatformUsageDto(
    DateOnly UsageDay,
    string DayLabel,
    DateOnly PreviousUsageDay,
    DateOnly? NextUsageDay,
    DateTime ComputedAt,
    PlatformUsageFiguresDto UsageFigures,
    IReadOnlyList<PlatformUsageClinicDto> UsageCabinets,
    IReadOnlyList<PlatformUsageIdleClinicDto> IdleCabinets,
    IReadOnlyList<PlatformUsageDayDto> LastDayCounts,
    IReadOnlyList<string> WeekDayLabels,
    IReadOnlyList<PlatformUsageWeekRowDto> UsageWeekRows,
    IReadOnlyList<PlatformUsageWaitingRoomRowDto> WaitingRoomRows,
    IReadOnlyList<PlatformUsageTotalsRowDto> TotalsRows);

public sealed record PlatformUsageFiguresDto(
    int WorkedClinicCount,
    int ClinicCount,
    int ActionCount,
    int ArrivedCount,
    int CalledInCount,
    int? AverageWaitMinutes,
    int WeekToDateCount,
    int SameDaysLastWeekCount);

/// <summary>One cabinet that recorded something or opened the app on the day.</summary>
public sealed record PlatformUsageClinicDto(
    Guid ClinicId,
    string Name,
    string? City,
    string CoverLabel,
    int ActionCount,
    DateTime? FirstActionAt,
    DateTime? LastActionAt,
    IReadOnlyList<PlatformUsageHourDto> ActionHours,
    IReadOnlyList<PlatformUsageStaffDto> StaffAccounts,
    IReadOnlyList<PlatformUsageActionCountDto> ActionKinds,
    PlatformUsageAppointmentsDto DayAppointments,
    PlatformUsageWaitDto DayWaitingRoom);

public sealed record PlatformUsageHourDto(int ActionHour, int ActionCount);

/// <summary>A staff account of the cabinet — never a patient. <c>LastSeenAt</c> is its last session sign of life that day.</summary>
public sealed record PlatformUsageStaffDto(
    string StaffName,
    string StaffRole,
    int ActionCount,
    DateTime? FirstActionAt,
    DateTime? LastActionAt,
    string? DeviceLabel,
    DateTime? LastSeenAt);

public sealed record PlatformUsageActionCountDto(string Label, int ActionCount);

public sealed record PlatformUsageAppointmentsDto(
    int BookedCount,
    int DoneCount,
    int WithFicheCount,
    int NoShowCount,
    int AwaitingClosureCount,
    int UpcomingCount,
    int CancelledCount,
    int SetAsideCount);

public sealed record PlatformUsageWaitDto(
    int ArrivedCount,
    int CalledInCount,
    int FinishedCount,
    int WalkInCount,
    int? AverageWaitMinutes,
    int? LongestWaitMinutes);

public sealed record PlatformUsageIdleClinicDto(Guid ClinicId, string Name);

public sealed record PlatformUsageDayDto(DateOnly UsageDay, string DayLabel, int ActionCount);

/// <summary><c>DayActionCounts</c> lines up with <see cref="PlatformUsageDto.WeekDayLabels"/>.</summary>
public sealed record PlatformUsageWeekRowDto(
    Guid ClinicId, string Name, IReadOnlyList<int> DayActionCounts, int WeekToDateCount, int LastWeekCount);

public sealed record PlatformUsageWaitingRoomRowDto(
    Guid ClinicId,
    string Name,
    int ArrivedCount,
    int CalledInCount,
    int FinishedCount,
    int WalkInCount,
    int? AverageWaitMinutes,
    int? LongestWaitMinutes);

public sealed record PlatformUsageTotalsRowDto(
    Guid ClinicId,
    string Name,
    int Patients,
    int Appointments,
    int UpcomingAppointmentCount,
    int FicheCount,
    int DevisCount,
    int NoteCount,
    int DocumentCount,
    int FileCount);
