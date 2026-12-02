namespace ClinicManagement.Domain.Enums;

/// <summary>What a news is about. Persisted as an int: append, never insert.</summary>
public enum PlatformNewsTopic
{
    /// <summary>Product news the vendor writes in the console, for every cabinet.</summary>
    General = 0,

    /// <summary>« Les rappels SMS sont activés » — one cabinet, recorded when its reminders are switched on.</summary>
    RemindersActivated = 1
}
