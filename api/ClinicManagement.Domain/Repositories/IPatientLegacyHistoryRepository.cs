using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Domain.Repositories;

/// <summary>A patient's lines from the cabinet's previous software. Written once by the import, then only read.</summary>
public interface IPatientLegacyHistoryRepository
{
    /// <summary>One patient's lines, newest day first, undated lines last, the old record's order within a day.</summary>
    Task<IReadOnlyList<PatientLegacyHistoryEntry>> GetByPatientAsync(Guid patientId, CancellationToken cancellationToken = default);

    Task AddRangeAsync(IEnumerable<PatientLegacyHistoryEntry> entries, CancellationToken cancellationToken = default);

    /// <summary>These lines, tracked so they can be moved — whichever patient holds them; a missing id is simply absent.</summary>
    Task<IReadOnlyList<PatientLegacyHistoryEntry>> GetTrackedByIdsAsync(
        IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken = default);
}
