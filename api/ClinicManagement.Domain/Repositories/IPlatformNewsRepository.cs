using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Domain.Repositories;

/// <summary>The vendor's news broadcasts. Belongs to no cabinet, so nothing here is tenant-filtered.</summary>
public interface IPlatformNewsRepository
{
    Task AddAsync(PlatformNewsBroadcast broadcast, CancellationToken cancellationToken = default);

    Task<PlatformNewsBroadcast?> GetByRequestIdAsync(Guid requestId, CancellationToken cancellationToken = default);

    /// <summary>The broadcast with its recipients loaded — the dispatcher's read.</summary>
    Task<PlatformNewsBroadcast?> GetWithRecipientsAsync(Guid id, CancellationToken cancellationToken = default);

    /// <summary>Broadcasts recorded before <paramref name="createdBefore"/> and not yet completed, oldest first.</summary>
    Task<IReadOnlyList<Guid>> ListUnfinishedIdsAsync(DateTime createdBefore, CancellationToken cancellationToken = default);

    /// <summary>Every product news (no cabinet announcement), newest first, counted in SQL — any one can be hidden.</summary>
    Task<IReadOnlyList<PlatformNewsSummaryRow>> ListAllAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Tracked, WITHOUT its recipients — so <see cref="PlatformNewsBroadcast.IsSettled"/> is meaningless on it.
    /// Only « Masquer / Afficher dans l'app » reads it.
    /// </summary>
    Task<PlatformNewsBroadcast?> GetWithoutRecipientsAsync(Guid id, CancellationToken cancellationToken = default);

    /// <summary>
    /// Every news this cabinet's app shows (everyone's, and its own announcements), newest first, with its items.
    /// Small by nature: the vendor writes a few a month.
    /// </summary>
    Task<IReadOnlyList<PlatformNewsAppRow>> ListVisibleInAppAsync(
        Guid clinicId, CancellationToken cancellationToken = default);

    /// <summary>How many news this cabinet's app shows that were sent after <paramref name="after"/>.</summary>
    Task<int> CountVisibleInAppAfterAsync(Guid clinicId, DateTime after, CancellationToken cancellationToken = default);

    /// <summary>When the newest news this cabinet's app shows was sent; null when it shows none.</summary>
    Task<DateTime?> GetNewestVisibleInAppAtAsync(Guid clinicId, CancellationToken cancellationToken = default);

    /// <summary>This cabinet's latest announcement on <paramref name="topic"/>, with its send counts; null when none.</summary>
    Task<PlatformNewsClinicAnnouncementRow?> GetLatestClinicAnnouncementAsync(
        Guid clinicId, PlatformNewsTopic topic, CancellationToken cancellationToken = default);

    Task<PlatformNewsReadMarker?> GetReadMarkerAsync(string userId, CancellationToken cancellationToken = default);

    /// <summary>Creates the marker or moves it forward in one statement: two tabs at once neither collide nor move it back.</summary>
    Task AdvanceReadMarkerAsync(
        Guid clinicId, string userId, DateTime readUpToUtc, CancellationToken cancellationToken = default);
}

public sealed record PlatformNewsAppRow(
    Guid Id,
    string Subject,
    DateTime CreatedAtUtc,
    IReadOnlyList<PlatformNewsAppItem> Items);

/// <summary>One row as the app shows it, with its guide (empty steps and a null description when it has none).</summary>
public sealed record PlatformNewsAppItem(string Emoji, string Text, string? Description, IReadOnlyList<string> Steps);

/// <summary>One cabinet announcement and how its e-mails went.</summary>
public sealed record PlatformNewsClinicAnnouncementRow(
    Guid Id,
    DateTime CreatedAtUtc,
    DateTime? CompletedAtUtc,
    int Recipients,
    int Sent,
    int Failed);

/// <summary>One line of the console's history of sends.</summary>
public sealed record PlatformNewsSummaryRow(
    Guid Id,
    string Subject,
    DateTime CreatedAtUtc,
    DateTime? CompletedAtUtc,
    string SentByName,
    bool VisibleInApp,
    int Clinics,
    int Recipients,
    int Sent,
    int Failed,
    IReadOnlyList<string> FailedClinics);
