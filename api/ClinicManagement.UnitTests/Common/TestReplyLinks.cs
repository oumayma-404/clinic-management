using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;

namespace ClinicManagement.UnitTests.Common;

/// <summary>
/// <see cref="IReminderReplyLinks"/> for tests: <see cref="None"/> sends no link (every deployment but the hosted one),
/// <see cref="At"/> names a host and issues codes, recording each link it saved; <see cref="Failing"/> cannot save.
/// </summary>
public sealed class TestReplyLinks : IReminderReplyLinks
{
    private readonly bool _fails;
    private int _next;

    private TestReplyLinks(string? host, bool fails)
    {
        LinkHost = host;
        _fails = fails;
    }

    public static TestReplyLinks None => new(null, false);

    public static TestReplyLinks At(string host) => new(host, false);

    public static TestReplyLinks Failing(string host) => new(host, true);

    public string? LinkHost { get; }

    /// <summary>The links issued, with the code each one was minted for.</summary>
    public List<(PatientReplyLink Link, string Code)> Issued { get; } = new();

    public Task<string?> IssueAsync(
        Notification notification, Appointment appointment, DateTime nowUtc, CancellationToken cancellationToken = default)
    {
        if (LinkHost is null || _fails)
        {
            return Task.FromResult<string?>(null);
        }

        // Distinct, well-formed codes so a test can tell two sends apart.
        var code = $"Code{++_next:0000}";
        Issued.Add((PatientReplyLink.Issue(appointment.ClinicId, appointment.Id, notification.Id, code, nowUtc), code));
        return Task.FromResult<string?>(code);
    }
}
