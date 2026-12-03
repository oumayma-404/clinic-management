using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Deployment;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Services;

/// <summary>
/// <see cref="IReminderReplyLinks"/> over the deployment profile (does this topology serve the reply page?) and
/// <c>FrontendUrl</c> (which host the link names).
/// </summary>
public sealed class ReminderReplyLinks : IReminderReplyLinks
{
    private readonly IPatientReplyLinkRepository _links;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<ReminderReplyLinks> _logger;

    public ReminderReplyLinks(
        DeploymentProfile profile,
        IPublicAppUrlProvider publicUrl,
        IPatientReplyLinkRepository links,
        IUnitOfWork unitOfWork,
        ILogger<ReminderReplyLinks> logger)
    {
        _links = links;
        _unitOfWork = unitOfWork;
        _logger = logger;
        LinkHost = profile.ServesPatientReplyLinks && publicUrl.IsConfigured ? HostOf(publicUrl.BaseUrl) : null;
    }

    public string? LinkHost { get; }

    public async Task<string?> IssueAsync(
        Notification notification, Appointment appointment, DateTime nowUtc, CancellationToken cancellationToken = default)
    {
        if (LinkHost is null)
        {
            return null;
        }

        var code = PatientReplyLink.MintCode();
        var link = PatientReplyLink.Issue(appointment.ClinicId, appointment.Id, notification.Id, code, nowUtc);
        try
        {
            // Its own save, BEFORE the send: a patient who taps the link the second the SMS lands must find it.
            await _links.AddAsync(link, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return code;
        }
        catch (Exception ex)
        {
            // The reminder matters more than its link: it leaves without one. Untracked, so the row's own save
            // below does not try this insert again.
            _unitOfWork.StopTracking(link);
            _logger.LogWarning(ex, "Reply link for reminder {NotificationId} not saved; sending without it.", notification.Id);
            return null;
        }
    }

    /// <summary>
    /// The host part of the public URL as the SMS states it: no scheme (8 characters of one SMS, and every phone
    /// autolinks a bare domain), a non-default port kept. Null for a URL with a path — the page lives at its root —
    /// or a host <see cref="ReminderText.IsUsableLinkHost"/> refuses.
    /// </summary>
    public static string? HostOf(string baseUrl)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("https" or "http")
            || uri.AbsolutePath != "/")
        {
            return null;
        }

        var host = uri.IsDefaultPort ? uri.Host : $"{uri.Host}:{uri.Port}";
        host = host.ToLowerInvariant();
        return ReminderText.IsUsableLinkHost(host) ? host : null;
    }
}
