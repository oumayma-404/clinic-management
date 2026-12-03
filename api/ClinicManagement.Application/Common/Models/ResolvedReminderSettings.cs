using System.Diagnostics.CodeAnalysis;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.Application.Common.Models;

/// <summary>
/// The effective reminder settings for one clinic: per-clinic overrides where set, else the per-install
/// <c>Reminders</c> config. Produced by <see cref="Interfaces.IReminderSettingsProvider"/> and consumed by the
/// channel senders — secrets here are already <b>decrypted</b> (in-process only; never serialized/logged).
/// A null secret means "not configured" for that channel (either genuinely unset, or a decryption failure).
///
/// <para>
/// ⚠️ <b>Resolution is per channel, not per field.</b> A clinic that supplies any of a channel's endpoint,
/// identity or secret owns that whole channel and inherits nothing further for it — so a null secret beside a
/// per-clinic endpoint means the clinic has not finished configuring it, never that the install's credential
/// applies. Pairing a tenant endpoint with the install's secret is what sent that secret to the tenant's host;
/// see <c>ReminderSettingsProvider.ClaimsItsOwnSms</c>.
/// </para>
/// </summary>
public sealed record ResolvedReminderSettings
{
    public required IReadOnlyList<NotificationType> EnabledChannels { get; init; }

    /// <summary>
    /// True where the vendor sells messaging and has <b>not</b> switched this cabinet's reminders option on — which is
    /// why <see cref="EnabledChannels"/> is empty. Carried so a held row can say so instead of « canal désactivé »,
    /// which would send a practice looking for a switch it does not have.
    /// </summary>
    public bool NotIncludedByVendor { get; init; }

    public string? SmsApiUrl { get; init; }
    public string? SmsSenderId { get; init; }
    public string? SmsApiKey { get; init; }

    public string? WhatsAppApiUrl { get; init; }
    public string? WhatsAppPhoneNumberId { get; init; }
    public string? WhatsAppTemplateName { get; init; }
    public string? WhatsAppTemplateLanguage { get; init; }
    public string? WhatsAppAccessToken { get; init; }

    /// <summary>
    /// Whether the WhatsApp template carries a single body variable (<c>{{1}}</c>) that receives the rendered
    /// reminder text. True (default) for a proper reminder template; false for a parameter-less template
    /// (e.g. a canned <c>hello_world</c>) where the sender must omit the body component or Meta rejects it.
    /// </summary>
    public bool WhatsAppTemplateHasBodyParam { get; init; } = true;

    /// <summary>Effective lead-time tiers (hours before the appointment) — per-clinic override else per-install.</summary>
    public IReadOnlyList<int> LeadTimeHours { get; init; } = Array.Empty<int>();

    /// <summary>Custom reminder wording (per-clinic). Null ⇒ the built-in French default is used.</summary>
    public string? MessageTemplateBody { get; init; }

    /// <summary>The cabinet's name as the reminder states it (per-clinic). Null ⇒ the cabinet's own name.</summary>
    public string? SmsClinicName { get; init; }

    /// <summary>
    /// The cabinet's « lien de réponse » switch (<c>patient-replies</c>) — on unless it turned it off. Whether a link is
    /// sent also needs the deployment to serve the page (<c>IReminderReplyLinks.LinkHost</c>).
    /// </summary>
    public bool ReplyLinkEnabled { get; init; } = true;

    /// <summary>
    /// Whether the SMS channel has everything it needs to actually send (gateway URL + sender id + API key).
    /// This is the single source of truth for "SMS is sendable" — the SMS sender and the admin effective-status
    /// surface both read it, so they never drift. The <see cref="MemberNotNullWhenAttribute"/> lets the sender
    /// dereference those fields without a null warning once this returns true.
    /// </summary>
    [MemberNotNullWhen(true, nameof(SmsApiUrl), nameof(SmsSenderId), nameof(SmsApiKey))]
    public bool SmsConfigured =>
        !string.IsNullOrWhiteSpace(SmsApiUrl) &&
        !string.IsNullOrWhiteSpace(SmsSenderId) &&
        !string.IsNullOrWhiteSpace(SmsApiKey);

    /// <summary>
    /// Whether the WhatsApp channel has everything it needs to actually send (Graph URL + phone-number id +
    /// template name + access token). Single source of truth for "WhatsApp is sendable".
    /// </summary>
    [MemberNotNullWhen(true, nameof(WhatsAppApiUrl), nameof(WhatsAppPhoneNumberId), nameof(WhatsAppTemplateName), nameof(WhatsAppAccessToken))]
    public bool WhatsAppConfigured =>
        !string.IsNullOrWhiteSpace(WhatsAppApiUrl) &&
        !string.IsNullOrWhiteSpace(WhatsAppPhoneNumberId) &&
        !string.IsNullOrWhiteSpace(WhatsAppTemplateName) &&
        !string.IsNullOrWhiteSpace(WhatsAppAccessToken);

    /// <summary>
    /// Can this channel send right now — switched on for this clinic AND configured? The one answer the scheduler,
    /// the dispatcher and the « Rappels » log read, so « will a reminder go out? » cannot get three answers.
    /// </summary>
    public bool CanSend(NotificationType channel) =>
        EnabledChannels.Contains(channel) && channel switch
        {
            NotificationType.SMS => SmsConfigured,
            NotificationType.WhatsApp => WhatsAppConfigured,
            _ => false, // Email/Both have no reminder sender
        };

    // Outbound email (SMTP) — carries generated documents to a patient or a confrère.
    public string? SmtpHost { get; init; }
    public int SmtpPort { get; init; }
    public bool SmtpUseTls { get; init; } = true;
    public string? SmtpUsername { get; init; }
    public string? SmtpPassword { get; init; }
    public string? SmtpFromAddress { get; init; }
    public string? SmtpFromName { get; init; }

    /// <summary>
    /// Whether the email channel can actually send (host + port + a from-address). Single source of truth for
    /// "email is sendable", read by the sender, by the admin effective-status surface, and by the queue command
    /// so an unsendable clinic is refused at the click rather than queued into a row that can only fail.
    /// <para>
    /// A username/password is deliberately <b>not</b> required: an unauthenticated relay on a clinic LAN is a
    /// real deployment, and demanding credentials would make it unreachable. A rotated key whose ciphertext no
    /// longer decrypts surfaces as a null <see cref="SmtpPassword"/>, which the SMTP handshake then rejects —
    /// the same degradation the other two channels have.
    /// </para>
    /// </summary>
    [MemberNotNullWhen(true, nameof(SmtpHost), nameof(SmtpFromAddress))]
    public bool EmailConfigured =>
        !string.IsNullOrWhiteSpace(SmtpHost) &&
        SmtpPort > 0 &&
        !string.IsNullOrWhiteSpace(SmtpFromAddress);
}
