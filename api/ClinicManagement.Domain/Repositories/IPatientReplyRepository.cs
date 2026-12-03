using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Domain.Repositories;

public interface IPatientReplyRepository
{
    Task AddAsync(PatientReply reply, CancellationToken cancellationToken = default);

    /// <summary>Every answer for one appointment, oldest first. Tracked — « Garder » writes the latest.</summary>
    Task<IReadOnlyList<PatientReply>> ListForAppointmentAsync(Guid appointmentId, CancellationToken cancellationToken = default);

    /// <summary>The latest answer of each of these appointments. Untracked.</summary>
    Task<IReadOnlyList<PatientReply>> LatestForAppointmentsAsync(
        IReadOnlyCollection<Guid> appointmentIds, CancellationToken cancellationToken = default);
}

public interface IPatientReplyLinkRepository
{
    Task AddAsync(PatientReplyLink link, CancellationToken cancellationToken = default);

    /// <summary>
    /// The link holding this hash, in ANY cabinet. The patient's request has no user and so no clinic yet: this is
    /// the read that tells the caller which clinic to scope to.
    /// </summary>
    Task<PatientReplyLink?> FindByTokenHashAcrossClinicsAsync(string tokenHash, CancellationToken cancellationToken = default);
}
