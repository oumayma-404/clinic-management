using ClinicManagement.Application.Features.Messaging;
using ClinicManagement.Application.Common;
using MediatR;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Clinics.Queries;

/// <summary>
/// Admin-only (AC-1): returns the caller's clinic reminder settings, secret-masked (channel toggles +
/// non-secret identity + per-secret configured flags — never the secret values). A clinic with no settings
/// row yet returns an all-inherit DTO.
/// </summary>
public class GetClinicReminderSettingsQuery : IRequest<Result<ReminderSettingsDto>>
{
}

public class GetClinicReminderSettingsQueryHandler
    : IRequestHandler<GetClinicReminderSettingsQuery, Result<ReminderSettingsDto>>
{
    private readonly IClinicReminderSettingsRepository _settingsRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IReminderSettingsProvider _settingsProvider;
    private readonly IVendorMessagingAvailability _vendorMessaging;
    private readonly IClinicRepository _clinics;

    public GetClinicReminderSettingsQueryHandler(
        IClinicReminderSettingsRepository settingsRepository,
        IUserRepository userRepository,
        IClinicContext clinicContext,
        IReminderSettingsProvider settingsProvider,
        IVendorMessagingAvailability vendorMessaging,
        IClinicRepository clinics)
    {
        _clinics = clinics;
        _settingsRepository = settingsRepository;
        _userRepository = userRepository;
        _clinicContext = clinicContext;
        _settingsProvider = settingsProvider;
        _vendorMessaging = vendorMessaging;
    }

    public async Task<Result<ReminderSettingsDto>> Handle(
        GetClinicReminderSettingsQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var callerId = _clinicContext.GetUserId();
            if (string.IsNullOrEmpty(callerId))
            {
                return Result<ReminderSettingsDto>.Failure("Session invalide, veuillez vous reconnecter.");
            }

            var user = await _userRepository.GetByAuth0SubAsync(callerId, cancellationToken);
            if (user == null)
            {
                return Result<ReminderSettingsDto>.Failure("Utilisateur introuvable.");
            }

            if (!user.RunsTheClinic())
            {
                return Result<ReminderSettingsDto>.Failure("Seuls les administrateurs peuvent consulter les paramètres de rappel.");
            }

            var settings = await _settingsRepository.GetByClinicIdAsync(user.ClinicId, cancellationToken);

            // effectiveStatus (AC-2) reflects the *resolved* settings (per-clinic override else per-install,
            // secrets decrypted) — so a channel toggled on but missing a URL/secret reads not_configured even
            // when a WhatsApp OAuth "connection" exists.
            var resolved = await _settingsProvider.ResolveAsync(user.ClinicId, cancellationToken);
            var clinic = await _clinics.GetByIdAsync(user.ClinicId, cancellationToken);
            var dto = settings.ToDto(_vendorMessaging.SellsVendorMessaging, _vendorMessaging.OffersWhatsApp) with
            {
                // The sheet prefills the SMS name with it, and saves « use the cabinet's own » when it is unchanged.
                ClinicName = ReminderText.OwnClinicName(clinic?.Name),
                SmsEffectiveStatus = resolved.SmsConfigured
                    ? ReminderEffectiveStatus.Configured
                    : ReminderEffectiveStatus.NotConfigured,
                WhatsAppEffectiveStatus = resolved.WhatsAppConfigured
                    ? ReminderEffectiveStatus.Configured
                    : ReminderEffectiveStatus.NotConfigured,
                EmailEffectiveStatus = resolved.EmailConfigured
                    ? ReminderEffectiveStatus.Configured
                    : ReminderEffectiveStatus.NotConfigured,
                RemindersIncluded = _vendorMessaging.SellsVendorMessaging ? !resolved.NotIncludedByVendor : null,
            };

            return Result<ReminderSettingsDto>.Success(dto);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<ReminderSettingsDto>.Failure(ErrorMessages.Generic, ex);
        }
    }
}
