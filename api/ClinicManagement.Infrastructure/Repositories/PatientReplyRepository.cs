using Microsoft.EntityFrameworkCore;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;

namespace ClinicManagement.Infrastructure.Repositories;

public class PatientReplyRepository : IPatientReplyRepository
{
    private readonly ApplicationDbContext _context;

    public PatientReplyRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task AddAsync(PatientReply reply, CancellationToken cancellationToken = default)
    {
        await _context.PatientReplies.AddAsync(reply, cancellationToken);
    }

    public async Task<IReadOnlyList<PatientReply>> ListForAppointmentAsync(Guid appointmentId, CancellationToken cancellationToken = default)
    {
        return await _context.PatientReplies
            .Where(r => r.AppointmentId == appointmentId)
            .OrderBy(r => r.AnsweredAtUtc)
            .ThenBy(r => r.Id)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<PatientReply>> LatestForAppointmentsAsync(
        IReadOnlyCollection<Guid> appointmentIds, CancellationToken cancellationToken = default)
    {
        if (appointmentIds.Count == 0) return [];

        var ids = appointmentIds.Distinct().ToList();
        var rows = await _context.PatientReplies
            .AsNoTracking()
            .Where(r => ids.Contains(r.AppointmentId))
            .ToListAsync(cancellationToken);

        // A handful of answers per visit: folding in memory keeps « latest » in one place (PatientReply.Latest).
        return rows
            .GroupBy(r => r.AppointmentId)
            .Select(g => PatientReply.Latest(g)!)
            .ToList();
    }

    public async Task<IReadOnlyList<PatientReplyOnVisit>> LatestForVisitsBetweenAsync(
        DateTime fromUtc, DateTime toUtc, CancellationToken cancellationToken = default)
    {
        var rows = await (
                from r in _context.PatientReplies.AsNoTracking()
                join a in _context.Appointments.AsNoTracking() on r.AppointmentId equals a.Id
                where a.AppointmentDateTime >= fromUtc && a.AppointmentDateTime < toUtc
                select new { Reply = r, a.Status })
            .ToListAsync(cancellationToken);

        return rows
            .GroupBy(x => x.Reply.AppointmentId)
            .Select(g => new PatientReplyOnVisit(PatientReply.Latest(g.Select(x => x.Reply))!, g.First().Status))
            .ToList();
    }
}

public class PatientReplyLinkRepository : IPatientReplyLinkRepository
{
    private readonly ApplicationDbContext _context;

    public PatientReplyLinkRepository(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task AddAsync(PatientReplyLink link, CancellationToken cancellationToken = default)
    {
        await _context.PatientReplyLinks.AddAsync(link, cancellationToken);
    }

    // IgnoreQueryFilters: the patient's request has no user, so no clinic is in scope until this read names one.
    public async Task<PatientReplyLink?> FindByTokenHashAcrossClinicsAsync(string tokenHash, CancellationToken cancellationToken = default)
    {
        return await _context.PatientReplyLinks
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(l => l.TokenHash == tokenHash, cancellationToken);
    }
}
