using System.Globalization;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Platform;

/// <summary>
/// « Les rappels SMS sont activés pour votre cabinet » — what a cabinet's admins are told, by e-mail and on their
/// « Nouveautés » page, when the vendor switches its reminders on (owner, 2026-12-02).
/// </summary>
public static class RemindersActivatedAnnouncement
{
    public const string Subject = "Les rappels SMS sont activés pour votre cabinet";

    public const string Intro = "Bonne nouvelle pour votre cabinet :";

    // The delay stays editable on « Rappels », but is not advertised for now (owner, 2026-12-02).
    public static IReadOnlyList<PlatformNewsItemInput> Items(int monthlyMessages) =>
    [
        new(
            "📱",
            "Vos patients reçoivent un SMS de rappel avant chaque rendez-vous, y compris ceux déjà dans l'agenda.",
            "Le SMS part 24 h avant le rendez-vous.",
            [
                "Rappels → « Modifier le message » : changez ce que reçoit le patient.",
                "Rappels : suivez chaque SMS envoyé et votre forfait.",
            ]),
        new(
            "📦",
            $"{monthlyMessages} SMS par mois, cumulables, soit {(monthlyMessages * 12).ToString("N0", French)} SMS par an.",
            "Ceux que vous n'utilisez pas passent au mois suivant."),
    ];

    private static readonly CultureInfo French = CultureInfo.GetCultureInfo("fr-FR");

    /// <summary>
    /// Whether an announcement recorded at <paramref name="announcedAtUtc"/> tells of the reminders now on — recorded
    /// at or after the last switch to on. The console's status line and « Envoyer l'annonce » both ask it.
    /// </summary>
    public static bool BelongsToCurrentActivation(DateTime announcedAtUtc, ClinicSubscription? subscription) =>
        subscription is { RemindersIncluded: true }
        && (subscription.RemindersIncludedChangedAtUtc is not { } switchedOn || announcedAtUtc >= switchedOn);
}

/// <summary>Records a cabinet's « rappels activés » announcement for the caller's own save.</summary>
public interface IRemindersAnnouncer
{
    /// <summary>
    /// Stages the announcement (never saves): addressed to the cabinet's active admins, or to nobody when there is no
    /// address or no SMTP — it then stands on the cabinet's « Nouveautés » page alone.
    /// </summary>
    Task<PlatformNewsBroadcast> StageAsync(
        Guid clinicId, int monthlyMessages, Guid requestId, DateTime nowUtc, CancellationToken cancellationToken);

    /// <summary>
    /// The same, signed by <paramref name="accountId"/> rather than the session's account — for the job that starts
    /// the reminders a paid period includes, on the day it begins, with no console session behind it.
    /// </summary>
    Task<PlatformNewsBroadcast> StageForAccountAsync(
        Guid clinicId,
        int monthlyMessages,
        Guid requestId,
        Guid accountId,
        DateTime nowUtc,
        CancellationToken cancellationToken);
}

public class RemindersAnnouncer : IRemindersAnnouncer
{
    private readonly IPlatformNewsRepository _news;
    private readonly IClinicActivityRepository _activity;
    private readonly IPlatformAccountRepository _accounts;
    private readonly IPlatformSessionContext _session;
    private readonly ITransactionalEmailSender _email;

    public RemindersAnnouncer(
        IPlatformNewsRepository news,
        IClinicActivityRepository activity,
        IPlatformAccountRepository accounts,
        IPlatformSessionContext session,
        ITransactionalEmailSender email)
    {
        _news = news;
        _activity = activity;
        _accounts = accounts;
        _session = session;
        _email = email;
    }

    public Task<PlatformNewsBroadcast> StageAsync(
        Guid clinicId, int monthlyMessages, Guid requestId, DateTime nowUtc, CancellationToken cancellationToken) =>
        StageForAccountAsync(
            clinicId, monthlyMessages, requestId, PlatformAccessLedger.RequireAccountId(_session), nowUtc,
            cancellationToken);

    public async Task<PlatformNewsBroadcast> StageForAccountAsync(
        Guid clinicId,
        int monthlyMessages,
        Guid requestId,
        Guid accountId,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        var audience = await _activity.GetNewsAudienceForClinicAsync(clinicId, cancellationToken);
        IReadOnlyList<PlatformNewsRecipientInput> recipients = audience is null || !_email.IsConfigured
            ? []
            : PlatformNewsAudiencePlan.From([audience]).Recipients;

        var sentBy = await PlatformNewsSender.NameAsync(_accounts, _session, accountId, cancellationToken);

        var broadcast = PlatformNewsBroadcast.CreateForClinic(
            requestId,
            clinicId,
            PlatformNewsTopic.RemindersActivated,
            RemindersActivatedAnnouncement.Subject,
            RemindersActivatedAnnouncement.Items(monthlyMessages),
            recipients,
            accountId,
            sentBy,
            nowUtc);

        await _news.AddAsync(broadcast, cancellationToken);
        return broadcast;
    }
}
