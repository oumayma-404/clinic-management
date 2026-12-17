using MediatR;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Common.SignIn;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Auth.Sessions;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Auth.Commands;

/// <summary>
/// Local-mode login: authenticates an email + password against a local account
/// and returns an app-signed JWT. No-op / not used in Cloud mode.
/// </summary>
public class LoginCommand : IRequest<Result<LoginResultDto>>, ICredentialAttempt
{
    public string Email { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
    public SignInDoor Door => SignInDoor.ClinicSignIn;

    /// <summary>
    /// The one-time code, where the account holds a second factor
    /// (<c>hosted-security-hardening</c> FR-1.1 – FR-1.2).
    ///
    /// <para>Absent is a real state and not an error: it is how the first request of a two-step sign-in looks,
    /// and it earns <c>totp_required</c> so the screen knows to ask.</para>
    /// </summary>
    public string? TotpCode { get; set; }

    /// <summary>
    /// « Rester connecté sur cet appareil » — the person signing in says this machine is theirs, so the session
    /// runs 30 days instead of 12 hours.
    ///
    /// <para>⚠️ <b>It changes the session's length and nothing about how it is opened.</b> The password, the
    /// lockouts and the second factor are all in front of this flag, so it can only be set by somebody who has
    /// already completed the full sign-in — which is what makes a long session defensible at all.</para>
    ///
    /// <para>The screens tick it by default (<c>sign-in-without-authenticator</c>): a cabinet's PCs are the cabinet's
    /// own, and a session ending after lunch was the commonest « it logged me out again ».</para>
    /// </summary>
    public bool TrustDevice { get; set; }

    /// <summary>
    /// A human name for the device, so « Mes appareils » lists something a person can recognise before ending
    /// it. Free text, capped, and never a credential — see <c>SessionFamily.DeviceLabel</c>.
    /// </summary>
    public string? DeviceLabel { get; set; }

    /// <summary>
    /// Where the sign-in comes from (<c>web/lib/shell.ts</c>'s <c>appSurface()</c>). The first sign-in from the phone
    /// app is recorded on the account — the « Votre téléphone » step of « Premiers pas » reads it. Free text from the
    /// client; anything but a phone surface records nothing.
    /// </summary>
    public string? ClientSurface { get; set; }
}

public class LoginCommandHandler : IRequestHandler<LoginCommand, Result<LoginResultDto>>
{
    // The generic refusal — which never reveals whether the address exists — now comes from
    // `ClinicAuthRefusals` along with its code, so the sentence and the thing a client branches on cannot
    // drift apart. It also stops being the one English string on this path.

    // Same wording for both lockout tiers: the caller must not learn which brake stopped them. Public for the one other
    // password check that counts on the same lockout (replacing a schéma de pointage).
    public const string LockedOutError =
        "Ce compte est temporairement bloqué après plusieurs tentatives de connexion échouées. Veuillez réessayer plus tard.";

    private readonly IUserRepository _userRepository;
    private readonly ILocalAuthService _localAuthService;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILoginAttemptTracker _attemptTracker;
    private readonly ITotpService _totpService;
    private readonly ITotpReplayGuard _totpReplayGuard;
    private readonly IUserSecretProtector _secretProtector;
    private readonly ISecondFactorPolicy _secondFactorPolicy;
    private readonly ISessionOpener _sessionOpener;
    private readonly IRelayLocalStatus _relayLocal;

    public LoginCommandHandler(
        IUserRepository userRepository,
        ILocalAuthService localAuthService,
        IUnitOfWork unitOfWork,
        ILoginAttemptTracker attemptTracker,
        ITotpService totpService,
        ITotpReplayGuard totpReplayGuard,
        IUserSecretProtector secretProtector,
        ISecondFactorPolicy secondFactorPolicy,
        ISessionOpener sessionOpener,
        IRelayLocalStatus relayLocal)
    {
        _relayLocal = relayLocal;
        _userRepository = userRepository;
        _localAuthService = localAuthService;
        _unitOfWork = unitOfWork;
        _attemptTracker = attemptTracker;
        _totpService = totpService;
        _totpReplayGuard = totpReplayGuard;
        _secretProtector = secretProtector;
        _secondFactorPolicy = secondFactorPolicy;
        _sessionOpener = sessionOpener;
    }

    /// <summary>
    /// Must this account present a code to sign in?
    ///
    /// <para>Two independent grounds, and the second is what makes voluntary enrolment meaningful: the
    /// deployment requires it <b>of administrators</b>, or the account has enrolled one of its own accord. A
    /// doctor who enrolled voluntarily is asked for their code on every deployment — offering it and then not
    /// checking it would be worse than never offering it.</para>
    ///
    /// <para>A third ground, <c>TotpReenrolmentRequired</c>: an authenticator removed by « Déclarer perdu ou volé » is
    /// replaced, not dropped (<c>clinic-pc-copy</c> AC-8.4).</para>
    /// </summary>
    private bool SecondFactorApplies(Domain.Entities.User user) =>
        user.IsTotpEnrolled
        || user.TotpReenrolmentRequired
        || (_secondFactorPolicy.RequiresAdminSecondFactor && user.RunsTheClinic());

    private static Result<LoginResultDto> Refuse(string code) =>
        Result<LoginResultDto>.Failure(ClinicAuthRefusals.MessageFor(code)!, code);

    public async Task<Result<LoginResultDto>> Handle(LoginCommand request, CancellationToken cancellationToken)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.Password))
            {
                return Refuse(ClinicAuthRefusals.InvalidCredentials);
            }

            var user = await _userRepository.GetByEmailAsync(request.Email.Trim(), cancellationToken);

            // No such account, or a Cloud (Auth0) account with no local password.
            if (user == null || !user.IsLocalAccount())
            {
                return Refuse(ClinicAuthRefusals.InvalidCredentials);
            }

            // Both lockouts are checked before the password so a brute-force attempt is actually
            // stopped (AC-3.4) — this necessarily discloses the locked state, an accepted
            // trade-off. The deactivated state, by contrast, is disclosed only after a correct
            // password (below) so it can't be used to enumerate accounts.
            //
            // Primary brake: this source has burned its attempts against this account (AC-4.2). Only the
            // offending machine is refused — a colleague on another PC signs in normally, which is the whole
            // point: the previous account-only lockout let one hostile host lock the entire clinic out.
            if (_attemptTracker.IsLockedOutForCurrentSource(user.Id))
            {
                return Result<LoginResultDto>.Failure(LockedOutError, ClinicAuthRefusals.TooManyAttempts);
            }

            // Durable cross-source backstop (AC-4.3), at a threshold no single source can reach alone. Also
            // what survives the restart that clears the in-memory per-source counters.
            if (user.IsLockedOut())
            {
                return Result<LoginResultDto>.Failure(LockedOutError, ClinicAuthRefusals.TooManyAttempts);
            }

            var outcome = _localAuthService.VerifyPassword(user.PasswordHash!, request.Password);
            if (outcome == PasswordVerificationOutcome.Failed)
            {
                _attemptTracker.RecordFailure(user.Id);
                user.RecordFailedLogin();
                _userRepository.Update(user);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                return Refuse(ClinicAuthRefusals.InvalidCredentials);
            }

            // Disclosed only to a caller who supplied the correct password (the account owner).
            //
            // The two inactive states read differently to the person in front of the screen, and telling them
            // apart is the whole point of I5's pending state: someone who registered ten seconds ago has done
            // nothing wrong and needs to know an approval is coming, while « désactivé » on a freshly-created
            // account reads as a bug in the registration they just completed. Both messages point at the same
            // person; only one of them is an accusation.
            if (!user.IsActive)
            {
                return Result<LoginResultDto>.Failure(
                    user.IsPendingActivation
                        ? "Votre compte a bien été créé mais doit encore être activé par un administrateur du cabinet. Vous pourrez vous connecter dès qu'il l'aura fait."
                        : "Ce compte a été désactivé. Veuillez contacter l'administrateur de votre cabinet.",
                    ClinicAuthRefusals.AccountDisabled);
            }

            // clinic-pc-copy AC-8.1: a retired PC de secours opens for the cabinet's administrators only — they are
            // the ones who decide what happens to the copy on it. After the password, for the oracle reason below.
            if (_relayLocal.IsRetired && !user.RunsTheClinic())
            {
                return Refuse(ClinicAuthRefusals.RetiredRelayAdminsOnly);
            }

            // ── The second factor (hosted-security-hardening FR-1.1 – FR-1.2) ──────────────────────────────
            //
            // Placed here, after the password and after the active check, in PlatformLoginCommand's own order.
            // Before the password it would be an oracle: « ce compte doit enrôler » to anyone who guesses an
            // address tells them the account exists and is an administrator.
            if (SecondFactorApplies(user))
            {
                // Required of this account but never set up. 403, carrying nothing else — the client routes to
                // the enrolment step, which re-presents the password it already has.
                if (!user.IsTotpEnrolled)
                {
                    return Refuse(ClinicAuthRefusals.TotpEnrolmentRequired);
                }

                // No code offered yet: the ordinary first half of a two-step sign-in, not a failure. It spends
                // no attempt — the password was correct, and the user has simply not been asked yet.
                if (string.IsNullOrWhiteSpace(request.TotpCode))
                {
                    return Refuse(ClinicAuthRefusals.TotpRequired);
                }

                // ⚠️ An undecryptable secret REFUSES and is logged; it never falls through to « no factor
                // required ». The key ring is the only thing that can cause it, the recovery is
                // `reset-user-totp`, and the alternative degradation would silently disarm the whole feature
                // for every administrator at once.
                /*
                 * ⚠️ Verified FIRST, then claimed — and the order is the whole of the replay fix.
                 *
                 * RFC 6238 § 5.2 forbids accepting the second presentation of a code, and this product makes the
                 * factor mandatory for administrators, so a code observed once was replayable for the rest of its
                 * ~90-second accepted window. Claiming BEFORE verifying would be worse than not guarding at all:
                 * a wrong guess would burn the real code's one use and lock the account's own owner out of their
                 * own window.
                 *
                 * A replay lands in the SAME branch as a wrong code — same counter, same `invalid_credentials` —
                 * so it cannot be used to learn that the code was otherwise valid, which is what would turn the
                 * guard into an oracle.
                 */
                if (!_secretProtector.TryUnprotect(user.ProtectedTotpSecret!, out var secret)
                    || !_totpService.VerifyCode(secret, request.TotpCode!)
                    || !_totpReplayGuard.TryConsume(user.Id, request.TotpCode!))
                {
                    // A present-but-wrong code is deliberately indistinguishable from a wrong password: it
                    // spends an attempt and answers `invalid_credentials`, so the ladder cannot be used to
                    // learn which half was right.
                    _attemptTracker.RecordFailure(user.Id);
                    user.RecordFailedLogin();
                    _userRepository.Update(user);
                    await _unitOfWork.SaveChangesAsync(cancellationToken);
                    return Refuse(ClinicAuthRefusals.InvalidCredentials);
                }
            }

            // The stored hash used an outdated format — upgrade it now that we have the plaintext.
            if (outcome == PasswordVerificationOutcome.SuccessNeedsRehash)
            {
                user.UpgradePasswordHash(_localAuthService.HashPassword(request.Password));
            }

            // A user who simply mistyped should not carry a penalty into their next session.
            _attemptTracker.ClearForCurrentSource(user.Id);

            // One save: the login stamp, the rehash above and the new session family land together.
            var result = await _sessionOpener.StageAsync(
                user,
                new SessionRequest(request.TrustDevice, request.DeviceLabel, request.ClientSurface),
                SessionProof.SignIn,
                cancellationToken);
            if (result is null)
            {
                // Unreachable after the checks above (active, local); refused rather than trusted.
                return Refuse(ClinicAuthRefusals.InvalidCredentials);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);
            return Result<LoginResultDto>.Success(result);
        }
        catch (Exception)
        {
            // Anonymous endpoint: do not echo internal exception details to the caller.
            return Result<LoginResultDto>.Failure("Une erreur inattendue est survenue lors de la connexion. Veuillez réessayer.");
        }
    }
}
