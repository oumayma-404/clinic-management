using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Features.Platform.Dtos;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Domain.Services;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Platform.Commands;

/// <summary>
/// The console's « Envoyer l'annonce »: tells a cabinet whose reminders are already on that they are (owner, 2026-12-02 —
/// for the cabinets switched on before the announcement existed). One per activation: a second press, or a second tab,
/// answers the first; a repeated <see cref="RequestId"/> is held by the unique index, not by a read.
/// </summary>
public class SendRemindersAnnouncementFromConsoleCommand : IRequest<Result<PlatformRemindersAnnouncementQueuedDto>>
{
    public Guid ClinicId { get; set; }

    public Guid RequestId { get; set; }
}

public class SendRemindersAnnouncementFromConsoleCommandHandler
    : IRequestHandler<SendRemindersAnnouncementFromConsoleCommand, Result<PlatformRemindersAnnouncementQueuedDto>>
{
    public const string RemindersOffCode = "reminders_off";

    public const string RemindersOffError = "Les rappels de ce cabinet sont coupés : activez-les d'abord.";

    private readonly IClinicRepository _clinics;
    private readonly IClinicSubscriptionRepository _subscriptions;
    private readonly IMessagingAllowanceRepository _allowances;
    private readonly IMessagingAllowancePolicy _policy;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly IPlatformNewsRepository _news;
    private readonly IRemindersAnnouncer _announcer;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ITenantScope _tenantScope;
    private readonly ILogger<SendRemindersAnnouncementFromConsoleCommandHandler> _logger;

    public SendRemindersAnnouncementFromConsoleCommandHandler(
        IClinicRepository clinics,
        IClinicSubscriptionRepository subscriptions,
        IMessagingAllowanceRepository allowances,
        IMessagingAllowancePolicy policy,
        IVendorMessagingAvailability vendorMessaging,
        IPlatformNewsRepository news,
        IRemindersAnnouncer announcer,
        IUnitOfWork unitOfWork,
        ITenantScope tenantScope,
        ILogger<SendRemindersAnnouncementFromConsoleCommandHandler> logger)
    {
        _clinics = clinics;
        _subscriptions = subscriptions;
        _allowances = allowances;
        _policy = policy;
        _vendorMessaging = vendorMessaging;
        _news = news;
        _announcer = announcer;
        _unitOfWork = unitOfWork;
        _tenantScope = tenantScope;
        _logger = logger;
    }

    public async Task<Result<PlatformRemindersAnnouncementQueuedDto>> Handle(
        SendRemindersAnnouncementFromConsoleCommand request, CancellationToken cancellationToken)
    {
        PlatformTenantScope.EnsureDeclared(_tenantScope);

        if (request.RequestId == Guid.Empty)
        {
            return Result<PlatformRemindersAnnouncementQueuedDto>.Failure(
                "Envoi non identifié. Rechargez la page.", PlatformNewsRules.InvalidCode);
        }

        try
        {
            if (!_vendorMessaging.SellsVendorMessaging)
            {
                return Result<PlatformRemindersAnnouncementQueuedDto>.Failure(
                    SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldError,
                    SetClinicRemindersIncludedFromConsoleCommandHandler.NotSoldCode);
            }

            if (await _news.GetByRequestIdAsync(request.RequestId, cancellationToken) is { } replay)
            {
                return Answer(replay.Id, replay.Recipients.Count, alreadySent: true);
            }

            var clinic = await _clinics.GetByIdAsync(request.ClinicId, cancellationToken);
            if (clinic is null)
            {
                return Result<PlatformRemindersAnnouncementQueuedDto>.Failure(
                    "Cabinet introuvable.", SetClinicRemindersIncludedFromConsoleCommandHandler.UnknownClinicCode);
            }

            var subscription = await _subscriptions.GetByClinicAsync(clinic.Id, cancellationToken);
            if (subscription is not { RemindersIncluded: true })
            {
                return Result<PlatformRemindersAnnouncementQueuedDto>.Failure(RemindersOffError, RemindersOffCode);
            }

            var latest = await _news.GetLatestClinicAnnouncementAsync(
                clinic.Id, PlatformNewsTopic.RemindersActivated, cancellationToken);
            if (latest is not null
                && RemindersActivatedAnnouncement.BelongsToCurrentActivation(latest.CreatedAtUtc, subscription))
            {
                return Answer(latest.Id, latest.Recipients, alreadySent: true);
            }

            var entries = await _allowances.GetEntriesAsync(clinic.Id, cancellationToken);
            var monthly = MessagingAllowanceLedger.StandingInForce(
                    entries.Select(e => e.ToLedgerEntry()).ToList(), ClinicClock.CurrentMonthKey())
                ?? _policy.DefaultMessagesPerMonth;

            var broadcast = await _announcer.StageAsync(
                clinic.Id, monthly, request.RequestId, DateTime.UtcNow, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            _logger.LogInformation(
                "Console announced clinic {ClinicId}'s reminders as broadcast {BroadcastId} to {Recipients} address(es)",
                clinic.Id, broadcast.Id, broadcast.Recipients.Count);

            return Answer(broadcast.Id, broadcast.Recipients.Count, alreadySent: false);
        }
        catch (DbUpdateException ex) when (PlatformNewsRules.IsUniqueViolation(ex))
        {
            _logger.LogInformation(ex, "A repeated reminders announcement lost the race on {RequestId}", request.RequestId);
            var winner = await _news.GetByRequestIdAsync(request.RequestId, cancellationToken);
            return winner is null
                ? Result<PlatformRemindersAnnouncementQueuedDto>.Failure("Erreur lors de l'envoi de l'annonce.", ex)
                : Answer(winner.Id, winner.Recipients.Count, alreadySent: true);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error announcing the reminders of clinic {ClinicId}", request.ClinicId);
            return Result<PlatformRemindersAnnouncementQueuedDto>.Failure("Erreur lors de l'envoi de l'annonce.", ex);
        }
    }

    private static Result<PlatformRemindersAnnouncementQueuedDto> Answer(Guid broadcastId, int recipients, bool alreadySent) =>
        Result<PlatformRemindersAnnouncementQueuedDto>.Success(
            new PlatformRemindersAnnouncementQueuedDto(broadcastId, recipients, alreadySent));
}
