namespace ClinicManagement.Application.Common.Interfaces;

/// <summary>
/// « Can this installation make suggestions from the unread text? » — configured (a worker address exists) and
/// reachable (it answers now). Two questions on purpose: a LAN install has no worker at all, which is not a fault.
/// </summary>
public interface IFicheAiAvailability
{
    bool IsConfigured { get; }

    /// <summary>Cached for a few seconds, so a page of fills costs one probe.</summary>
    Task<bool> IsReachableAsync(CancellationToken cancellationToken);
}
