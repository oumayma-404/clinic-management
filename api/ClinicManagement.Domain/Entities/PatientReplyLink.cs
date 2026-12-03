using System.Security.Cryptography;
using System.Text;
using ClinicManagement.Domain.Common;

namespace ClinicManagement.Domain.Entities;

/// <summary>
/// One link sent in one reminder SMS (« app.apexa.tn/r/K7p2Qx9m »). Only the SHA-256 of its code is stored — the code
/// is a credential for one appointment's answers. No expiry column: what the link may still do is decided from the
/// appointment itself, so a moved or cancelled visit shows the moment the page is opened.
/// </summary>
public class PatientReplyLink : Entity<Guid>
{
    /// <summary>8 characters of base62 ≈ 47 bits — the per-IP rate limit makes guessing pointless.</summary>
    public const int CodeLength = 8;

    private const string Base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

    public Guid ClinicId { get; private set; }
    public Guid AppointmentId { get; private set; }

    /// <summary>The reminder this link went out in.</summary>
    public Guid NotificationId { get; private set; }

    /// <summary>SHA-256 hex of the code — high-entropy, so a fast hash is the right one.</summary>
    public string TokenHash { get; private set; } = string.Empty;

    public DateTime CreatedAtUtc { get; private set; }

    private PatientReplyLink() { } // For EF Core

    public static PatientReplyLink Issue(Guid clinicId, Guid appointmentId, Guid notificationId, string code, DateTime nowUtc)
    {
        if (clinicId == Guid.Empty) throw new ArgumentException("Clinic is required.", nameof(clinicId));
        if (appointmentId == Guid.Empty) throw new ArgumentException("Appointment is required.", nameof(appointmentId));
        if (!IsWellFormed(code)) throw new ArgumentException("Malformed code.", nameof(code));

        return new PatientReplyLink
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            AppointmentId = appointmentId,
            NotificationId = notificationId,
            TokenHash = HashCode(code),
            CreatedAtUtc = nowUtc,
        };
    }

    /// <summary>A fresh code. Base62 only, so it is GSM-7 clean and survives being autolinked.</summary>
    public static string MintCode() => RandomNumberGenerator.GetString(Base62, CodeLength);

    public static string HashCode(string code) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code))).ToLowerInvariant();

    /// <summary>Exactly <see cref="CodeLength"/> base62 characters — anything else is never looked up.</summary>
    public static bool IsWellFormed(string? code) =>
        code is { Length: CodeLength } && code.All(c => Base62.Contains(c));
}
