using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Auth;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Auth.Sessions;

/// <summary>What the door opening a session knows about the device it is opening it on.</summary>
/// <param name="TrustDevice">« Rester connecté » — a 30-day session instead of a 12-hour one.</param>
/// <param name="DeviceLabel">A human name for « Mes appareils »; free text, sanitised here.</param>
/// <param name="ClientSurface">Where the request comes from (<c>web/lib/shell.ts</c>); only a phone surface records anything.</param>
public sealed record SessionRequest(bool TrustDevice, string? DeviceLabel, string? ClientSurface);

/// <summary>What the caller proved before asking for a session.</summary>
public enum SessionProof
{
    /// <summary>The sign-in itself: the password, and the account's code when it holds one.</summary>
    SignIn,

    /// <summary>
    /// A single-use link only the account's mailbox received (sign-up, invitation, password reset). Never enough for an
    /// account holding a second factor: the mailbox would otherwise walk straight past it.
    /// </summary>
    Mailbox,
}

/// <summary>
/// The one place a clinic account is handed a session: the sign-in, the sign-up link, the invitation and the password
/// reset (<c>sign-in-without-authenticator</c>).
///
/// <para>It <b>stages</b> and never saves: the caller's single <c>SaveChangesAsync</c> commits the login stamp, the
/// session family and whatever the caller itself changed (a new password, a spent link) in one transaction.</para>
/// </summary>
public interface ISessionOpener
{
    /// <summary>
    /// Stages a session for <paramref name="user"/>, or returns <c>null</c> when this proof may not open one: an
    /// inactive or non-password account, or a mailbox link for an account that holds a second factor.
    /// </summary>
    Task<LoginResultDto?> StageAsync(
        User user, SessionRequest request, SessionProof proof, CancellationToken cancellationToken);
}

/// <inheritdoc />
public sealed class SessionOpener : ISessionOpener
{
    private readonly IUserRepository _userRepository;
    private readonly ILocalAuthService _localAuthService;
    private readonly ISessionFamilyRepository _sessionFamilies;
    private readonly IAuditActorProvider _auditActor;

    public SessionOpener(
        IUserRepository userRepository,
        ILocalAuthService localAuthService,
        ISessionFamilyRepository sessionFamilies,
        IAuditActorProvider auditActor)
    {
        _userRepository = userRepository;
        _localAuthService = localAuthService;
        _sessionFamilies = sessionFamilies;
        _auditActor = auditActor;
    }

    /// <summary>
    /// Whether a mailbox link may sign this account in: only when it holds no second factor and owes none. The
    /// password-recovery rule « a mailbox may replace a password because the code still gates the sign-in » holds per
    /// account now that the code is optional.
    /// </summary>
    public static bool MailboxMaySignIn(User user) => !user.IsTotpEnrolled && !user.TotpReenrolmentRequired;

    public async Task<LoginResultDto?> StageAsync(
        User user, SessionRequest request, SessionProof proof, CancellationToken cancellationToken)
    {
        if (!user.IsActive || !user.IsLocalAccount())
        {
            return null;
        }

        if (proof == SessionProof.Mailbox && !MailboxMaySignIn(user))
        {
            return null;
        }

        // ⚠️ Before the save that stamps `LastLoginAt`, or the journal attributes that row to « Tâche automatique »:
        // every door here is anonymous by construction (the session is its output).
        _auditActor.AuthenticatedAs(user.Id, user.Email);
        user.RecordSuccessfulLogin();
        user.RecordPhoneAppSignIn(request.ClientSurface);

        // The family needs an id before the token can name it, and the token must exist before it can be hashed
        // into the family — hence the throwaway hash, replaced by `Rotate` two lines down.
        var family = new SessionFamily(
            user.Id,
            SessionCredential.Hash(Guid.NewGuid().ToString()),
            DateTime.UtcNow,
            DeviceLabels.Sanitise(request.DeviceLabel),
            request.TrustDevice);
        await _sessionFamilies.AddAsync(family, cancellationToken);

        // `family.IsTrusted`, so the credential's lifetime and the row deciding every later rotation agree.
        var refreshToken = _localAuthService.GenerateRefreshToken(user, family.Id, family.IsTrusted);
        family.Rotate(SessionCredential.Hash(refreshToken.AccessToken), refreshToken.ExpiresAtUtc);

        // After the family: the access token names it, which is how « Mes appareils » marks « cet appareil ».
        var token = _localAuthService.GenerateToken(user, family.Id);

        _userRepository.Update(user);

        return new LoginResultDto
        {
            AccessToken = token.AccessToken,
            RefreshToken = refreshToken.AccessToken,
            ExpiresAt = token.ExpiresAtUtc,
            RefreshExpiresAt = refreshToken.ExpiresAtUtc,
            MustChangePassword = user.MustChangePassword,
            User = new UserDto
            {
                Id = user.Id,
                ClinicId = user.ClinicId,
                Role = user.Role,
                Email = user.Email,
                FullName = user.FullName,
                CreatedAt = user.CreatedAt
            }
        };
    }
}
