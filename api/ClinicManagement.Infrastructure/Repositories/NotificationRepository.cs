using Microsoft.EntityFrameworkCore;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Infrastructure.Persistence;

namespace ClinicManagement.Infrastructure.Repositories;

public class NotificationRepository : INotificationRepository
{
    private readonly ApplicationDbContext _context;

    public NotificationRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Notification?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default)
    {
        return await _context.Notifications
            .FirstOrDefaultAsync(n => n.Id == id, cancellationToken);
    }

    public async Task<IReadOnlyList<Notification>> GetDueForDispatchAsync(
        int batchSize, int perClinicBound, CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;

        // Served by IX_Notifications_Status_ScheduledFor (AC-P4.30): the predicate and the ORDER BY both come
        // off the same index, which this query ran without until now.
        var due = _context.Notifications
            .Where(n => n.Status == NotificationStatus.Pending && n.ScheduledFor <= now);

        // Which clinics have work waiting, and how old their oldest waiting row is. One grouped projection —
        // cheap, index-served, and it is the only thing that makes the per-clinic share a fact about the data
        // rather than about insertion order.
        var backlog = await due
            .GroupBy(n => n.ClinicId)
            .Select(g => new { ClinicId = g.Key, Oldest = g.Min(n => n.ScheduledFor) })
            .ToListAsync(cancellationToken);

        // The overwhelmingly common install is a single clinic (and legacy rows carry a null ClinicId, which is
        // one "clinic" here). Keep that path as the single flat query it was — a fair share between one
        // participant is the whole batch, and the loop below would only add a round trip to prove it.
        if (backlog.Count <= 1)
        {
            return await due
                .OrderBy(n => n.ScheduledFor)
                .ThenBy(n => n.Id)
                .Take(batchSize)
                .ToListAsync(cancellationToken);
        }

        var perClinic = Math.Max(1, perClinicBound);
        var collected = new List<Notification>(batchSize);

        // Oldest-due-first between clinics: the practice that has been waiting longest is served first, so a
        // clinic can neither buy priority by enqueuing more rows nor lose it by enqueuing fewer.
        foreach (var clinic in backlog.OrderBy(b => b.Oldest))
        {
            var remaining = batchSize - collected.Count;
            if (remaining <= 0)
            {
                break;
            }

            var slice = await due
                .Where(n => n.ClinicId == clinic.ClinicId)
                .OrderBy(n => n.ScheduledFor)
                .ThenBy(n => n.Id)
                .Take(Math.Min(perClinic, remaining))
                .ToListAsync(cancellationToken);

            collected.AddRange(slice);
        }

        // Merge back into one due-order list: within a tick the oldest row should still be attempted first.
        return collected.OrderBy(n => n.ScheduledFor).ThenBy(n => n.Id).ToList();
    }

    public async Task<IReadOnlyList<Notification>> GetBlockedForReviewAsync(
        int take, int perClinicBound, CancellationToken cancellationToken = default)
    {
        // The same fair-share shape as the due scan above, clause for clause, because a parked row lives longer
        // than a pending one: an expired cabinet's rows sit at the front of this scan indefinitely, so a flat
        // query past the batch size means no other clinic's rows are ever reconsidered.
        var blocked = _context.Notifications.Where(n => n.Status == NotificationStatus.Blocked);

        var backlog = await blocked
            .GroupBy(n => n.ClinicId)
            .Select(g => new { ClinicId = g.Key, Oldest = g.Min(n => n.ScheduledFor) })
            .ToListAsync(cancellationToken);

        if (backlog.Count <= 1)
        {
            return await blocked
                .OrderBy(n => n.ScheduledFor)
                .ThenBy(n => n.Id)
                .Take(take)
                .ToListAsync(cancellationToken);
        }

        var perClinic = Math.Max(1, perClinicBound);
        var collected = new List<Notification>(take);

        foreach (var clinic in backlog.OrderBy(b => b.Oldest))
        {
            var remaining = take - collected.Count;
            if (remaining <= 0)
            {
                break;
            }

            var slice = await blocked
                .Where(n => n.ClinicId == clinic.ClinicId)
                .OrderBy(n => n.ScheduledFor)
                .ThenBy(n => n.Id)
                .Take(Math.Min(perClinic, remaining))
                .ToListAsync(cancellationToken);

            collected.AddRange(slice);
        }

        return collected.OrderBy(n => n.ScheduledFor).ThenBy(n => n.Id).ToList();
    }

    public async Task<int> PurgeTerminalOlderThanAsync(
        DateTime olderThanUtc, CancellationToken cancellationToken = default)
    {
        // Terminal statuses ONLY (AC-P4.34). Neither a Pending nor a Blocked row is ever in scope no matter how
        // old: an unsent reminder is voided deliberately by VoidUnsentAsync, and deleting one here would leave a
        // patient un-contacted with nothing recording why. Because the filter names the two terminal statuses
        // rather than excluding Pending, Blocked was out of scope the moment it existed — which is the shape
        // this predicate was written in for exactly this reason.
        return await _context.Notifications
            .Where(n => (n.Status == NotificationStatus.Sent || n.Status == NotificationStatus.Failed)
                        && n.CreatedAt < olderThanUtc)
            .ExecuteDeleteAsync(cancellationToken);
    }

    public Task<bool> HasCloserDueReminderAsync(
        Guid appointmentId, NotificationType type, DateTime scheduledFor, DateTime nowUtc,
        CancellationToken cancellationToken = default) =>
        _context.Notifications.AnyAsync(n =>
            n.AppointmentId == appointmentId
            && n.Type == type
            && n.Status == NotificationStatus.Pending
            && n.ScheduledFor > scheduledFor
            && n.ScheduledFor <= nowUtc, cancellationToken);

    public async Task<IEnumerable<Notification>> GetByAppointmentIdAsync(Guid appointmentId, CancellationToken cancellationToken = default)
    {
        return await _context.Notifications
            .Where(n => n.AppointmentId == appointmentId)
            .OrderByDescending(n => n.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IEnumerable<Notification>> GetRecentByClinicIdAsync(Guid clinicId, int take, CancellationToken cancellationToken = default)
    {
        return await _context.Notifications
            .Include(n => n.Patient)
            // The appointment too (AC-P3.9): the status row has to say which visit a failed reminder was for,
            // not just that one failed.
            .Include(n => n.Appointment)
            .Where(n => n.ClinicId == clinicId)
            .OrderByDescending(n => n.CreatedAt)
            .Take(take)
            .ToListAsync(cancellationToken);
    }

    public async Task<PagedResult<Notification>> GetClinicLogAsync(
        Guid clinicId,
        NotificationStatus? status,
        NotificationType? channel,
        DateTime? fromUtc,
        DateTime? toUtcInclusive,
        PageRequest? paging,
        CancellationToken cancellationToken = default)
    {
        var query = _context.Notifications
            .Include(n => n.Patient)
            // The appointment too (AC-P3.9): the row has to say which visit a failed reminder was for.
            .Include(n => n.Appointment)
            .Where(n => n.ClinicId == clinicId);

        // Each filter is applied only when supplied — a null means "not applied", never "match nothing".
        if (status.HasValue)
        {
            query = query.Where(n => n.Status == status.Value);
        }

        if (channel.HasValue)
        {
            query = query.Where(n => n.Type == channel.Value);
        }

        // The window is on ScheduledFor, not CreatedAt: « les rappels de la semaine dernière » means the ones due
        // then, and a row created weeks earlier for a lead-time tier would fall outside a CreatedAt window.
        if (fromUtc.HasValue)
        {
            query = query.Where(n => n.ScheduledFor >= fromUtc.Value);
        }

        if (toUtcInclusive.HasValue)
        {
            query = query.Where(n => n.ScheduledFor <= toUtcInclusive.Value);
        }

        return await query
            .OrderByDescending(n => n.ScheduledFor)
            // `.ThenBy(Id)` is not decoration: OFFSET over a non-unique sort can show one row on two pages and
            // skip another, which reads as "a message vanished from the log".
            .ThenBy(n => n.Id)
            .ToPagedResultAsync(paging, cancellationToken);
    }

    public async Task<ReminderLogStatusCounts> GetClinicLogStatusCountsAsync(
        Guid clinicId,
        NotificationType? channel,
        DateTime? fromUtc,
        DateTime? toUtcInclusive,
        CancellationToken cancellationToken = default)
    {
        // The same filters as GetClinicLogAsync minus the status — each chip counts what tapping it will list.
        var query = _context.Notifications.Where(n => n.ClinicId == clinicId);

        if (channel.HasValue)
        {
            query = query.Where(n => n.Type == channel.Value);
        }

        if (fromUtc.HasValue)
        {
            query = query.Where(n => n.ScheduledFor >= fromUtc.Value);
        }

        if (toUtcInclusive.HasValue)
        {
            query = query.Where(n => n.ScheduledFor <= toUtcInclusive.Value);
        }

        var byStatus = await query
            .GroupBy(n => n.Status)
            .Select(g => new { Status = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken);

        int Of(NotificationStatus status) => byStatus.FirstOrDefault(x => x.Status == status)?.Count ?? 0;

        return new ReminderLogStatusCounts(
            Of(NotificationStatus.Sent),
            Of(NotificationStatus.Pending),
            Of(NotificationStatus.Blocked),
            Of(NotificationStatus.Failed));
    }

    public async Task<ReminderLogCounts> GetClinicLogCountsAsync(
        Guid clinicId,
        DateTime todayFromUtc,
        DateTime todayToUtcInclusive,
        DateTime failedSinceUtc,
        CancellationToken cancellationToken = default)
    {
        // One GROUP BY rather than three round trips whose bounds could drift apart from each other.
        var scoped = _context.Notifications.Where(n => n.ClinicId == clinicId);

        var sentToday = await scoped.CountAsync(
            n => n.Status == NotificationStatus.Sent
                 && n.SentAt >= todayFromUtc
                 && n.SentAt <= todayToUtcInclusive,
            cancellationToken);

        var shared = await SharedCountsAsync(scoped, failedSinceUtc, cancellationToken);

        // AC-4.9 — « en attente de forfait » counted apart from the undifferentiated « Bloqués ». It is a SUBSET of
        // that figure, not a fifth status: the rows are `Blocked` like any other, and what distinguishes them is the
        // machine-readable reason. Counted here rather than derived from the page's rows, which would render « les
        // rappels en attente de forfait parmi ces 25 » — the trap the four counters above already document.
        // ⚠️ The FORFAIT reasons only. `MessagingTemplateNotReady` and `MessagingNumberStopped` used to be in here
        // too, so a row the log's own badge reads « numéro » was reported as « en attente de forfait » — two
        // problems with two different remedies presented as one. They are counted separately below.
        var heldByAllowance = await scoped.CountAsync(
            n => n.Status == NotificationStatus.Blocked
                 && (n.BlockedReason == OutboxBlockReason.MessagingAllowanceExhausted
                     || n.BlockedReason == OutboxBlockReason.MessagingAllowanceMissing),
            cancellationToken);

        var heldBySender = await scoped.CountAsync(
            n => n.Status == NotificationStatus.Blocked
                 && (n.BlockedReason == OutboxBlockReason.MessagingTemplateNotReady
                     || n.BlockedReason == OutboxBlockReason.MessagingNumberStopped),
            cancellationToken);

        return new ReminderLogCounts(
            sentToday, shared.Pending, shared.FailedRecent, shared.Blocked, heldByAllowance, heldBySender);
    }

    /// <summary>
    /// The three counts this file's two reads share. Extracted because they were byte-identical twenty lines apart
    /// (review finding 34): the rule that a *dispatcher's* predicate must be copied is explicit and justified — the
    /// `Due` figure has to match <see cref="GetDueForDispatchAsync"/> or the read reports a backlog nothing will
    /// drain — but it does not extend to copying a sibling read in the same class, where a change to what « blocked »
    /// or « failed recently » means would otherwise have to be made twice with nothing holding them equal.
    ///
    /// <para><c>Pending</c> and <c>Blocked</c> are deliberately unbounded by date: a backlog is a backlog whenever it
    /// was queued, and the oldest row is the one most worth noticing.</para>
    /// </summary>
    private static async Task<(int Pending, int FailedRecent, int Blocked)> SharedCountsAsync(
        IQueryable<Notification> scoped,
        DateTime failedSinceUtc,
        CancellationToken cancellationToken)
    {
        var pending = await scoped.CountAsync(n => n.Status == NotificationStatus.Pending, cancellationToken);

        var failedRecent = await scoped.CountAsync(
            n => n.Status == NotificationStatus.Failed && n.ScheduledFor >= failedSinceUtc,
            cancellationToken);

        var blocked = await scoped.CountAsync(n => n.Status == NotificationStatus.Blocked, cancellationToken);

        return (pending, failedRecent, blocked);
    }

    public async Task<ReminderOutboxDepth> GetOutboxDepthAsync(
        Guid clinicId,
        DateTime nowUtc,
        DateTime failedSinceUtc,
        CancellationToken cancellationToken = default)
    {
        var scoped = _context.Notifications.Where(n => n.ClinicId == clinicId);

        var shared = await SharedCountsAsync(scoped, failedSinceUtc, cancellationToken);

        // The dispatcher's own predicate (GetDueForDispatchAsync): Pending AND its send time has come. Counted
        // against the caller's `nowUtc` for that reason — see the interface's note. This one stays a local copy
        // deliberately: it must track the dispatcher, not this file's other read.
        var due = scoped.Where(n => n.Status == NotificationStatus.Pending && n.ScheduledFor <= nowUtc);

        var dueCount = await due.CountAsync(cancellationToken);

        // MinAsync on an empty set throws; Min() over a nullable projection returns null instead, which is the
        // honest answer for « nothing is waiting ».
        var oldestDue = await due
            .Select(n => (DateTime?)n.ScheduledFor)
            .MinAsync(cancellationToken);

        return new ReminderOutboxDepth(
            shared.Pending, dueCount, shared.Blocked, shared.FailedRecent, oldestDue);
    }

    public async Task<IEnumerable<Notification>> GetRecallBatchAsync(
        Guid patientId, DateTime scheduledFor, CancellationToken cancellationToken = default)
    {
        return await _context.Notifications
            .Where(n => n.PatientId == patientId
                     && n.AppointmentId == null
                     && n.ScheduledFor == scheduledFor)
            .ToListAsync(cancellationToken);
    }

    public async Task<Notification> AddAsync(Notification notification, CancellationToken cancellationToken = default)
    {
        await _context.Notifications.AddAsync(notification, cancellationToken);
        return notification;
    }

    public Task UpdateAsync(Notification notification, CancellationToken cancellationToken = default)
    {
        // Only attach when the caller handed us a DETACHED instance. On the normal path the handler loaded
        // the aggregate through this same DbContext, so it is already tracked and change tracking has the
        // real original values — including the xmin concurrency token. Calling Update() on a tracked entity
        // instead re-marks every property modified, and on a detached one that was never loaded the token
        // reads as 0, producing "WHERE xmin = 0", zero matched rows and a 409 for a conflict that never was.
        var entry = _context.Entry(notification);
        if (entry.State == EntityState.Detached)
        {
            _context.Notifications.Update(notification);
        }
        return Task.CompletedTask;
    }

    public Task RemoveAsync(Notification notification, CancellationToken cancellationToken = default)
    {
        _context.Notifications.Remove(notification);
        return Task.CompletedTask;
    }
}



