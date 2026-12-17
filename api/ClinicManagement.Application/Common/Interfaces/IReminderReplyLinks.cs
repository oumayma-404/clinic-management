using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Application.Common.Interfaces;

/// <summary>
/// The reply link a reminder SMS carries (<c>patient-replies</c>): whether this deployment serves the page, the host
/// the link names, and the one place a link is issued.
///
/// <para>⚠️ A seam rather than a direct read because the capability is a <c>DeploymentProfile</c> fact (Infrastructure)
/// and the host is <c>FrontendUrl</c>: Application references Domain alone and can name neither.</para>
/// </summary>
public interface IReminderReplyLinks
{
    /// <summary>
    /// The host the link names (« app.apexa.tn »), or null where no link is sent: a deployment that serves no reply
    /// page, a public URL that is not configured, or one a phone could not autolink.
    /// </summary>
    string? LinkHost { get; }

    /// <summary>
    /// Mints a code for the reminder about to leave and <b>saves</b> its link (the hash only), so the page can answer
    /// the moment the SMS lands. Null when nothing could be saved — the reminder then goes without a link.
    /// </summary>
    Task<string?> IssueAsync(
        Notification notification, Appointment appointment, DateTime nowUtc, CancellationToken cancellationToken = default);
}
