using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Auth.Sessions;
using ClinicManagement.Application.Features.Auth.Queries;
using ClinicManagement.Application.Features.Users;
using ClinicManagement.Domain.Repositories;
using MediatR;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Application.Features.Auth.Commands;

/// <summary>
/// The colleague chooses her password from the invitation link (<c>guided-first-days</c> C). Sets it, spends the
/// link, and signs her in (<c>sign-in-without-authenticator</c>): she just chose the password from a link only her
/// mailbox received, and a new account holds no second factor. No « mot de passe modifié » e-mail: nobody had one.
/// </summary>
public class AcceptStaffInvitationCommand : IRequest<Result<MailboxSessionDto>>
{
    public string Token { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;

    /// <summary>« Rester connecté »; absent means yes — the screens tick it by default.</summary>
    public bool? TrustDevice { get; set; }

    public string? DeviceLabel { get; set; }

    public string? ClientSurface { get; set; }
}

/// <summary>
/// What a mailbox door answers: the session it opened, or null when it could not open one (an account holding a
/// second factor signs in at <c>/login</c>, where the code is asked).
/// </summary>
public sealed class MailboxSessionDto
{
    public LoginResultDto? Session { get; set; }
}


public class AcceptStaffInvitationCommandHandler : IRequestHandler<AcceptStaffInvitationCommand, Result<MailboxSessionDto>>
{
    private readonly IStaffInvitationRepository _invitations;
    private readonly IUserRepository _users;
    private readonly ILocalAuthService _localAuthService;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ISessionOpener _sessionOpener;
    private readonly ILogger<AcceptStaffInvitationCommandHandler> _logger;

    public AcceptStaffInvitationCommandHandler(
        IStaffInvitationRepository invitations,
        IUserRepository users,
        ILocalAuthService localAuthService,
        IUnitOfWork unitOfWork,
        ISessionOpener sessionOpener,
        ILogger<AcceptStaffInvitationCommandHandler> logger)
    {
        _invitations = invitations;
        _users = users;
        _localAuthService = localAuthService;
        _unitOfWork = unitOfWork;
        _sessionOpener = sessionOpener;
        _logger = logger;
    }

    public async Task<Result<MailboxSessionDto>> Handle(AcceptStaffInvitationCommand request, CancellationToken cancellationToken)
    {
        try
        {
            if (string.IsNullOrEmpty(request.Password) || request.Password.Length < PasswordPolicy.MinLength)
            {
                return Result<MailboxSessionDto>.Failure($"Le mot de passe doit contenir au moins {PasswordPolicy.MinLength} caractères.");
            }

            var nowUtc = DateTime.UtcNow;
            var found = await StaffInvitationLink.ResolveAsync(_invitations, _users, request.Token, nowUtc, cancellationToken);
            if (found is null)
            {
                _logger.LogInformation("A staff invitation link was presented that matches no usable invitation.");
                return Result<MailboxSessionDto>.Failure(StaffInvitations.UnusableLink, StaffInvitations.InvalidCode);
            }

            var (invitation, user) = found.Value;
            user.SetPassword(_localAuthService.HashPassword(request.Password), mustChangePassword: false);
            invitation.Consume(nowUtc);

            _users.Update(user);
            await _invitations.UpdateAsync(invitation, cancellationToken);

            // Staged after SetPassword (which bumps TokenVersion), one save for the password, the link and the session.
            var session = await _sessionOpener.StageAsync(
                user,
                new SessionRequest(request.TrustDevice ?? true, request.DeviceLabel, request.ClientSurface),
                SessionProof.Mailbox,
                cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            _logger.LogInformation("Staff invitation accepted for user {UserId}.", user.Id);
            return Result<MailboxSessionDto>.Success(new MailboxSessionDto { Session = session });
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Accepting a staff invitation failed.");
            return Result<MailboxSessionDto>.Failure("Le mot de passe n'a pas pu être enregistré. Réessayez.");
        }
    }
}
