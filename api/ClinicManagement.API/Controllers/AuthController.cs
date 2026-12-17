using System.Net;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Configuration;
using MediatR;
using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Auth;
using ClinicManagement.Application.Features.Auth.Commands;
using ClinicManagement.Application.Features.Auth.Queries;
using ClinicManagement.Application.Features.Clinics.Commands;
using ClinicManagement.Application.Features.Relay.Commands;
using ClinicManagement.Application.Features.Subscriptions.Referrals;
using ClinicManagement.Application.Features.Subscriptions.Referrals.Queries;
using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.API.Models;
using ClinicManagement.Infrastructure.Auth;
using ClinicManagement.Infrastructure.Deployment;
using ClinicManagement.API.Startup;
using Microsoft.AspNetCore.RateLimiting;

namespace ClinicManagement.API.Controllers;

/// <summary>
/// Local (offline) authentication endpoints. Active in Local mode; the login endpoint has no
/// effect in Cloud mode (Auth0 owns login there).
/// </summary>
[ApiController]
[Route("api/auth")]
// Authenticated-but-role-less: every bootstrap action below is explicitly [AllowAnonymous] (and on the
// coverage guard's reviewed allow-list); the class policy is what makes a *future* action here fail closed
// instead of inheriting the anonymity of its neighbours.
[Authorize(Policy = AuthorizationPolicies.Authenticated)]
// Signing in works on an expired cabinet, and so does changing a password — including one an administrator forced
// (AC-4.7, EC-2). Class-level rather than seven copies because the reason is one reason: none of this is recording
// clinical work. The bootstrap actions arrive with an Unset tenant scope and so pass the gate anyway; only
// change-password is authenticated, clinic-scoped and non-GET, i.e. genuinely refused without this.
[AllowsWithoutSubscription("AC-4.7, EC-2 — a cabinet locked out of its own account cannot even read its records.")]
[AllowedWhileCloudFenced("FR-11 — signing in and a person's own credentials stay on the cloud during a cut.")]
[AllowsBeforeClockIn("Signing in and out, and keeping a session alive, is not clinic work.")]
public class AuthController : ApiControllerBase
{
    private readonly IMediator _mediator;
    private readonly IConfiguration _configuration;

    private readonly DeploymentProfile _deployment;
    private readonly ISubscriptionPolicy _subscriptionPolicy;
    private readonly ISubscriptionPricing _subscriptionPricing;
    private readonly DemoCabinetBuilds _demoBuilds;

    public AuthController(
        IMediator mediator,
        IConfiguration configuration,
        DeploymentProfile deployment,
        ISubscriptionPolicy subscriptionPolicy,
        ISubscriptionPricing subscriptionPricing,
        DemoCabinetBuilds demoBuilds)
    {
        _mediator = mediator;
        _configuration = configuration;
        _deployment = deployment;
        _subscriptionPolicy = subscriptionPolicy;
        _subscriptionPricing = subscriptionPricing;
        _demoBuilds = demoBuilds;
    }

    // Injected, not re-resolved per request: AddInfrastructure already registers the resolved profile as a
    // singleton, so calling Resolve here re-read the key, re-parsed the enum and allocated a new profile on every
    // request — two answers to « which profile is this? », which is the shape the type was created to remove.
    private DeploymentProfile Deployment => _deployment;

    /// <summary>
    /// Public: reports whether this deployment owns its accounts, so the frontend renders the right login UI.
    ///
    /// <para>⚠️ The only read here that is a <b>value</b> and not a guard: it must keep answering in every
    /// profile, or the frontend's mode probe has nothing to branch on. The <c>mode</c> wire value is unchanged.</para>
    ///
    /// <para><b>US-3 added <c>selfRegistrationEnabled</c>, and it cannot be derived from <c>mode</c>.</b> The
    /// browser learns the mode from the Next server's own <c>AUTH_MODE</c>, which reads <c>local</c> in
    /// <i>both</i> account-owning profiles — so <c>/join</c> had no way to tell a LAN install (where the clinic
    /// code is a real gate) from a hosted one (where it is a password everybody has). Answering it here keeps the
    /// server the single authority: the page cannot offer a form the <c>register</c> endpoint below will 404.</para>
    /// </summary>
    [AllowAnonymous]
    [HttpGet("mode")]
    public IActionResult GetMode()
    {
        var deployment = Deployment;
        var mode = deployment.UsesLocalAccounts
            ? LocalAuthConfig.LocalMode
            : LocalAuthConfig.CloudMode;
        return Ok(new
        {
            mode,
            selfRegistrationEnabled = deployment.AllowsSelfRegistration,
            // clinic-self-signup. A third field rather than a reuse of the second, because they answer opposite
            // questions: `selfRegistrationEnabled` is « may a stranger join an EXISTING clinic with its shared
            // code? » (✗ here) and this is « may a visitor create their OWN clinic behind an emailed token? »
            // (✓ here). The `/signup` page reads it so it never offers a form the endpoint would 404.
            publicSignupEnabled = deployment.AllowsPublicClinicSignup,
            // Whether « Mot de passe oublié ? » is a link or a sentence naming who to ask. It cannot be derived
            // from `mode` for the same reason `selfRegistrationEnabled` cannot: the browser learns the mode from
            // the Next server's own AUTH_MODE, which reads `local` in BOTH account-owning profiles — so the login
            // screen has no way to tell a LAN install (no SMTP, no self-service) from a hosted one. Served here so
            // the screen cannot offer a door the endpoint below would 404.
            passwordResetEnabled = deployment.AllowsPasswordResetByEmail,
            // guided-first-days C. « Inviter » and its e-mailed first-password link, or the temporary password a
            // cabinet's own PC keeps — the users screen picks its branch from here, never from AUTH_MODE.
            invitesStaffByLink = deployment.InvitesStaffByLink,
            // clinic-subscription Part C. The client mounts the « Abonnement » entry and (Part D) the banner from
            // this flag, never from probing the endpoint: a network failure and a genuine 404 are indistinguishable
            // to a probe, and EC-13 requires a failed read to be retryable rather than read as « aucun abonnement ».
            // The 404 on SubscriptionController stays as the server-side guarantee.
            requiresSubscription = deployment.RequiresSubscription,
            // clinic-subscription Part D, AC-1.3. The signup form has to state the trial before the visitor submits
            // anything, and `Subscription:TrialDays` is the one authority on how long it is — a literal « 30 jours »
            // in the wizard would be a second one, and this product's own landing copy already says « 2 semaines ».
            // Null where nothing expires, so no screen can quote a trial that deployment does not grant.
            trialDays = deployment.RequiresSubscription ? _subscriptionPolicy.TrialDays : (int?)null,
            // hosted-security-hardening FR-1.9. The floor, served rather than restated: every screen that
            // collects a NEW password used to carry its own `8`, so raising the constant would have left four
            // client-side rules disagreeing with the server that refuses them — and the user reading a French
            // sentence quoting the old number. `PasswordFloorSingleSourceTests` fails on a re-introduced literal.
            passwordMinLength = PasswordPolicy.MinLength,
            // hosted-security-hardening FR-1.1. Whether an ADMINISTRATOR is refused a session without a second
            // factor. Served so the login screen can say so before the first refusal rather than after it; the
            // server enforces it regardless, and no client reads this to decide whether to send the code.
            requiresSecondFactor = deployment.RequiresAdminSecondFactor,
            // clinic-pc-copy: whether this server can have a PC de secours, and whether it IS one.
            relayFeedEnabled = deployment.PublishesChangeFeed,
            isClinicRelay = deployment.MirrorsCloudClinic,
            // Who rescues an account whose authenticator AND recovery codes are gone, named on the recovery
            // screen: the vendor's console where one is served, the server PC's `reset-user-totp` verb otherwise.
            vendorResetsSecondFactor = deployment.ServesPlatformConsole,
            supportPhone = deployment.ServesPlatformConsole ? _subscriptionPricing.ContactPhone : null,
            // demo-cabinet: the web shows the band, the refusal notice and the entry page from this one flag.
            isDemo = deployment.RefusesWrites,
            demoSignupUrl = deployment.RefusesWrites ? DemoSignupUrl : null,
            // The day the cabinet visitors enter was built for; a stale one means the nightly rebuild failed (AC-7.6).
            demoBuiltOn = deployment.IssuesDemoSessions ? _demoBuilds.CurrentBuiltOn?.ToString("yyyy-MM-dd") : null,
        });
    }

    /// <summary>Where a demo visitor goes to create a real cabinet; <c>Demo:SignupUrl</c>, else the site's download section.</summary>
    private string DemoSignupUrl =>
        string.IsNullOrWhiteSpace(_configuration["Demo:SignupUrl"])
            ? "https://apexa.tn/#telecharger"
            : _configuration["Demo:SignupUrl"]!;

    /// <summary>
    /// « Entrer dans la démo » (<c>demo-cabinet</c> US-1): a session of the visitor's own as the demo dentist — no
    /// password, no code. 404 anywhere but the public demo, before the mediator; under <c>/api/auth</c> so the
    /// anonymous window and the per-address ceiling both apply. 503 when no complete cabinet exists yet.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("A demo session belongs to the public demo deployment, never to a copy.")]
    [AllowedInDemo("Entering the demo: mints the visitor's own session and writes nothing else.")]
    [HttpPost("demo-session")]
    public async Task<IActionResult> DemoSession()
    {
        if (!Deployment.IssuesDemoSessions)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new StartDemoSessionCommand());
        return result.IsSuccess
            ? Ok(result)
            : HandleFailure(result, StatusCodes.Status503ServiceUnavailable);
    }

    /// <summary>
    /// Public clinic self-signup: writes a pending signup and emails a verification link. Creates no clinic, no
    /// account and no catalogue — that happens at <see cref="VerifySignUp"/>.
    ///
    /// <para>⚠️ Gated on <c>AllowsPublicClinicSignup</c>, which is <b>not</b> <c>AllowsSelfRegistration</c>: that
    /// one is about joining an existing clinic with its six-character code and stays closed here. This door hands
    /// out no shared secret at all — the gate is a single-use 32-byte token sent to an address the caller must
    /// control.</para>
    ///
    /// <para>The 404 is returned <b>before the mediator is reached</b> (AC-1), so on a profile without the
    /// capability the handler, its repository and its mail sender are never resolved.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a cabinet and its first account are created on the cloud, never on a copy.")]
    [HttpPost("signup")]
    public async Task<IActionResult> SignUp([FromBody] ClinicSignUpRequest request)
    {
        if (!Deployment.AllowsPublicClinicSignup)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new SignUpClinicCommand
        {
            ClinicName = request.ClinicName,
            FullName = request.FullName,
            Email = request.Email,
            Password = request.Password,
            Phone = request.Phone,
            Address = request.Address,
            City = request.City,
            DoctorInfo = request.DoctorInfo,
            WorkingHoursJson = request.WorkingHoursJson,
            ReferralCode = request.ReferralCode
        });

        if (!result.IsSuccess)
        {
            // 503, not 400, when the deployment itself cannot complete a signup: a 400 tells every client and
            // proxy the call is malformed and not worth retrying, the opposite of what the message says.
            return result.Code == SignUpClinicCommandHandler.UnavailableCode
                ? HandleFailure(result, StatusCodes.Status503ServiceUnavailable)
                : HandleFailure(result);
        }

        // 202: the clinic does not exist yet and may never — the visitor still has to open their email.
        return Accepted(result.Value);
    }

    /// <summary>
    /// « Invité par Cabinet … » under the sign-up form's parrainage field (<c>clinic-referral</c>). Anonymous because
    /// the visitor has no account yet; answers a cabinet's <b>name</b> and nothing else, the name its owner shares by
    /// sending the code. Rate-limited like the sign-up beside it, and 404 wherever sign-up itself is.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("clinic-referral — a parrainage belongs to the cloud's sign-up, never to a copy.")]
    [HttpGet("referral-codes/{code}")]
    public async Task<IActionResult> LookupReferralCode(string code, CancellationToken cancellationToken)
    {
        if (!Deployment.AllowsPublicClinicSignup)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new LookupReferralCodeQuery { Code = code }, cancellationToken);
        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        return result.Code == ReferralRefusals.UnknownCodeCode
            ? HandleFailure(result, StatusCodes.Status404NotFound)
            : HandleFailure(result);
    }

    /// <summary>
    /// Consumes a verification token and provisions the clinic + its first admin.
    ///
    /// <para>Returns the new administrator's session (<c>sign-in-without-authenticator</c>, reversing AC-12): the BFF
    /// writes it as the cookie, so the visitor lands in the cabinet.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a cabinet and its first account are created on the cloud, never on a copy.")]
    [HttpPost("signup/verify")]
    public async Task<IActionResult> VerifySignUp([FromBody] ClinicSignUpVerifyRequest request)
    {
        if (!Deployment.AllowsPublicClinicSignup)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new VerifyClinicSignUpCommand
        {
            Token = request.Token,
            TrustDevice = request.TrustDevice,
            DeviceLabel = request.DeviceLabel,
            ClientSurface = request.ClientSurface,
        });

        return result.IsSuccess ? Ok(result.Value) : HandleFailure(result);
    }

    /// <summary>
    /// « J'ai oublié mon mot de passe »: mails a single-use reset link. Changes nothing about the account.
    ///
    /// <para><b>Always 202, never 200 or 404-on-unknown-address.</b> The handler cannot say whether anything was
    /// sent without saying whether the address is an account, so the status code must not either — and « accepted »
    /// is the honest one: a link may be on its way, and the person still has to open their mail.</para>
    ///
    /// <para>⚠️ <b>Gated on <c>AllowsPasswordResetByEmail</c>, checked before the mediator</b> so that on a profile
    /// without the capability the handler, its repository and its mail sender are never resolved. The
    /// <c>SelfHostedLan</c> ✗ is the load-bearing one: a surgery PC has no SMTP credentials, and a « Mot de passe
    /// oublié ? » link that always fails is worse than an honest sentence naming the administrator.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a password changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("password-reset")]
    public async Task<IActionResult> RequestPasswordReset([FromBody] PasswordResetEmailRequest request)
    {
        if (!Deployment.AllowsPasswordResetByEmail)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new RequestPasswordResetCommand { Email = request.Email });

        if (!result.IsSuccess)
        {
            // 503, not 400, when the deployment itself cannot send: a 400 tells every client and proxy the call is
            // malformed and not worth retrying, the opposite of what the message says.
            return result.Code == RequestPasswordResetCommandHandler.UnavailableCode
                ? HandleFailure(result, StatusCodes.Status503ServiceUnavailable)
                : HandleFailure(result);
        }

        return Accepted(result.Value);
    }

    /// <summary>
    /// Spends a reset link and sets the new password.
    ///
    /// <para>Answers <c>{ session }</c>: the session when the account holds no second factor (the BFF writes it as the
    /// cookie), null when it does — that person signs in at <c>/login</c> with the new password and the code, which
    /// is why a mailbox may reset a password at all (<c>sign-in-without-authenticator</c>).</para>
    ///
    /// <para>⚠️ A spent, expired or unknown link is <b>410 Gone</b>, not 400: nothing about the request was
    /// malformed, and the client branches on <c>code</c> to offer « demander un nouveau lien » rather than
    /// re-submitting the same one.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a password changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("password-reset/complete")]
    public async Task<IActionResult> CompletePasswordReset([FromBody] PasswordResetCompletionRequest request)
    {
        if (!Deployment.AllowsPasswordResetByEmail)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new CompletePasswordResetCommand
        {
            Token = request.Token,
            NewPassword = request.NewPassword,
            TrustDevice = request.TrustDevice,
            DeviceLabel = request.DeviceLabel,
            ClientSurface = request.ClientSurface,
        });

        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        return result.Code == CompletePasswordResetCommandHandler.InvalidTokenCode
            ? HandleFailure(result, StatusCodes.Status410Gone)
            : HandleFailure(result);
    }

    /// <summary>
    /// The invitation page's greeting (<c>guided-first-days</c> C): first name, identifiant, cabinet. A POST so the
    /// token never lands in a URL; a used, expired, re-armed or unknown link is <b>410</b> with
    /// <c>invitation_invalid</c>, the password reset's shape.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("guided-first-days C — an invitation lives on the cloud only; it is never carried to the PC de secours.")]
    [HttpPost("invitation/preview")]
    public async Task<IActionResult> PreviewInvitation([FromBody] InvitationTokenRequest request)
    {
        if (!Deployment.InvitesStaffByLink)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new PreviewStaffInvitationQuery { Token = request.Token });
        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        return result.Code == Application.Features.Users.StaffInvitations.InvalidCode
            ? HandleFailure(result, StatusCodes.Status410Gone)
            : HandleFailure(result);
    }

    /// <summary>
    /// The colleague chooses her password from the invitation (<c>guided-first-days</c> C) and gets <c>{ session }</c>
    /// back (<c>sign-in-without-authenticator</c>): the BFF writes it as the cookie, so she lands signed in.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a password changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("invitation/accept")]
    public async Task<IActionResult> AcceptInvitation([FromBody] InvitationAcceptRequest request)
    {
        if (!Deployment.InvitesStaffByLink)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new AcceptStaffInvitationCommand
        {
            Token = request.Token,
            Password = request.Password,
            TrustDevice = request.TrustDevice,
            DeviceLabel = request.DeviceLabel,
            ClientSurface = request.ClientSurface,
        });

        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        return result.Code == Application.Features.Users.StaffInvitations.InvalidCode
            ? HandleFailure(result, StatusCodes.Status410Gone)
            : HandleFailure(result);
    }

    public sealed record InvitationTokenRequest(string Token);

    public sealed record InvitationAcceptRequest(
        string Token, string Password, bool? TrustDevice = null, string? DeviceLabel = null, string? ClientSurface = null);

    /// <summary>
    /// Local-mode login: email + password → signed JWT. Returns 401 on any failure.
    /// </summary>
    [AllowAnonymous]
    // The brute-force surface (US-4 / AC-4.1): a tight window per submitted account, plus a looser per-address
    // ceiling — a whole practice arrives through one NAT address, so the address alone cannot be the brake.
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [AllowedOnStandbyRelay("Reading the copy on a PC de secours needs a session; sign-in traces stay that side's own.")]
    [HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] LoginRequest request)
    {
        // Local-mode only — Cloud login is owned by Auth0 (mirrors Setup/Register).
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        var command = new LoginCommand
        {
            Email = request.Email,
            Password = request.Password,
            TotpCode = request.TotpCode,
            TrustDevice = request.TrustDevice,
            DeviceLabel = request.DeviceLabel,
            ClientSurface = request.ClientSurface
        };

        var result = await _mediator.Send(command);

        if (!result.IsSuccess)
        {
            // ⚠️ The status now comes from the refusal's CODE, not a flat 401
            // (`hosted-security-hardening` FR-1.2). « Ce compte doit d'abord enrôler » is a **403**: a 401
            // reads to every client as « wrong password », and the one thing this refusal has to convey is
            // that the password was right and something else is owed.
            return RefuseAuth(result);
        }

        return Ok(result);
    }

    /// <summary>
    /// « Installer le PC de secours ici… » on any PC (<c>clinic-pc-copy</c> AC-1.5): an administrator's email, password
    /// and code start a setup without signing anybody in or out of this PC.
    ///
    /// <para>Under <c>/api/auth</c> on purpose: <c>RateLimiting.IsAnonymousAuthPath</c> gives it the sign-in's own
    /// per-account window and capture, since it is a password check. The handler runs the sign-in itself, so the
    /// lockout and the code's replay guard are the sign-in's and not a copy of them.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("Managing the PC de secours is the cloud's; a copy cannot pair, retire or declare one.")]
    [HttpPost("relay-pairing-code")]
    public async Task<IActionResult> RelayPairingCode([FromBody] RelayPairingCodeSignInRequest request)
    {
        if (!Deployment.PublishesChangeFeed)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new IssueRelayPairingCodeWithCredentialsCommand(
            request.Email ?? string.Empty, request.Password ?? string.Empty, request.TotpCode ?? string.Empty,
            request.Label ?? string.Empty));

        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        // A relay refusal keeps the relay's own status; a sign-in refusal keeps the sign-in's.
        return result.Code is { } code && code.StartsWith("relay_", StringComparison.Ordinal)
            ? HandleFailure(result, RelayController.StatusFor(code))
            : RefuseAuth(result);
    }

    /// <summary>
    /// D22, on the PC de secours only: a cabinet app trades the cloud's ticket for a session here, before any cut, so the
    /// person is already signed in after a switch. Anonymous by necessity (nobody is signed in on this PC yet) and under
    /// <c>/api/auth</c> for the anonymous window; every refusal is one sentence, whatever was wrong with the ticket.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [AllowedOnStandbyRelay("A prepared session is this PC's own and never copied; it writes no row of the cabinet's.")]
    [HttpPost("relay-session")]
    public async Task<IActionResult> RelaySession([FromBody] RelaySessionRequest request)
    {
        if (!Deployment.MirrorsCloudClinic)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new TradeRelayAssertionCommand(request.Assertion));
        return result.IsSuccess ? Ok(result) : RefuseAuth(result);
    }

    /// <summary>
    /// Enrols a second factor from the login screen itself (FR-1.3). Two calls: the first returns a secret to
    /// scan, the second confirms it with a code and returns the recovery codes <b>once</b>.
    ///
    /// <para><b>Anonymous by necessity</b> — an account told « enrol first » has no session, that being the
    /// point. It falls under <c>/api/auth</c>, so <c>RateLimiting.IsAnonymousAuthPath</c>'s prefix already gives
    /// it the tight per-account window and the <c>AuthAttemptAccount</c> capture; no list needed.</para>
    ///
    /// <para>It issues <b>no session</b>: enrolling is not signing in.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — an authenticator changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("totp/enrol")]
    public async Task<IActionResult> EnrolTotp([FromBody] EnrolTotpRequest request)
    {
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new EnrolTotpCommand
        {
            Email = request.Email,
            Password = request.Password,
            TotpCode = request.TotpCode
        });

        return result.IsSuccess ? Ok(result) : RefuseAuth(result);
    }

    /// <summary>
    /// Signs in with a single-use recovery code (FR-1.4) — the way back the user can take without anybody else.
    ///
    /// <para>Anonymous for the same reason as <see cref="EnrolTotp"/>, and inside the same rate-limit window.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [HttpPost("recovery")]
    public async Task<IActionResult> RedeemRecoveryCode([FromBody] RedeemRecoveryCodeRequest request)
    {
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new RedeemRecoveryCodeCommand
        {
            Email = request.Email,
            Password = request.Password,
            RecoveryCode = request.RecoveryCode,
            ClientSurface = request.ClientSurface
        });

        return result.IsSuccess ? Ok(result) : RefuseAuth(result);
    }

    /// <summary>
    /// « Sécurité » — this account's own second factor (FR-1.5). Reachable by <b>every</b> role: a doctor or a
    /// secretary may enrol voluntarily on any deployment, and the screen is where they do it.
    /// </summary>
    [HttpGet("totp")]
    public async Task<IActionResult> GetTotpState()
    {
        var result = await _mediator.Send(new GetTotpStateQuery());
        return result.IsSuccess ? Ok(result) : HandleFailure(result);
    }

    /// <summary>
    /// « Mes appareils » — every session of the calling account that is still live.
    ///
    /// <para>Reachable by every role, and scoped to the caller's own account inside the handler: it takes no
    /// user parameter, so there is no shape of this request that reads a colleague's devices.</para>
    ///
    /// <para><b>Exempt from the subscription gate</b> for the same reason signing out is: reviewing and ending
    /// your own sessions is not recording clinic work, and a practice whose cover has lapsed must still be able
    /// to remove a laptop it has lost.</para>
    /// </summary>
    [AllowsWithoutSubscription(
        "Reviewing and ending your own sessions is a security control, not clinic work — a cabinet whose "
        + "entitlement has lapsed must still be able to remove a device it no longer controls.")]
    [HttpGet("sessions")]
    public async Task<IActionResult> GetMySessions()
    {
        var result = await _mediator.Send(new GetMySessionsQuery());
        return result.IsSuccess ? Ok(result) : HandleFailure(result);
    }

    /// <summary>
    /// « Déconnecter » one of the caller's own devices. 204 whether it was live or already ended — the caller's
    /// intent is satisfied either way, and a double-press from two tabs is ordinary.
    /// </summary>
    [AllowsWithoutSubscription(
        "The counterpart of the read above: a device must be revocable whatever the cabinet's entitlement says.")]
    [AllowedOnStandbyRelay("Sessions are each install's own and never copied, so ending one changes nothing the cloud sends.")]
    [HttpDelete("sessions/{sessionId:guid}")]
    public async Task<IActionResult> EndMySession(Guid sessionId)
    {
        var result = await _mediator.Send(new EndOtherSessionCommand { SessionId = sessionId });
        return result.IsSuccess ? NoContent() : HandleFailure(result);
    }

    /// <summary>Replaces every recovery code with a fresh set. Requires a current code, not just the session.</summary>
    [OnlineOnly("FR-5 — an authenticator changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("totp/recovery-codes")]
    public async Task<IActionResult> RegenerateRecoveryCodes([FromBody] TotpCodeRequest request)
    {
        var result = await _mediator.Send(new RegenerateRecoveryCodesCommand { TotpCode = request.TotpCode });
        return result.IsSuccess ? Ok(result) : HandleFailure(result);
    }

    /// <summary>
    /// Removes the second factor. Refused for an administrator <b>where the deployment requires one</b> — never
    /// on the role alone, which would strand a voluntarily-enrolled admin on the other two profiles.
    /// </summary>
    // No code since 2026-11-29 (« he just opts out »). Still a POST: a browser on the previous bundle posts
    // `{ totpCode }` here during a deploy, and the action ignores that body rather than refusing it.
    [OnlineOnly("FR-5 — an authenticator changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("totp/disable")]
    public async Task<IActionResult> DisableTotp()
    {
        var result = await _mediator.Send(new DisableTotpCommand());
        return result.IsSuccess ? Ok(new { }) : HandleFailure(result);
    }

    /// <summary>
    /// Re-authenticates the signed-in user for one sensitive action (FR-1.8).
    ///
    /// <para>⚠️ It spends its <b>own</b> failure counter, never the login lockout: three wrong attempts refuse
    /// this action with the session untouched, because the user is already signed in and doing ordinary work.</para>
    /// </summary>
    [AllowedOnStandbyRelay("A step-up proof lives in this process's memory only and writes no row of the cabinet's.")]
    [HttpPost("step-up")]
    public async Task<IActionResult> StepUp([FromBody] StepUpRequest request)
    {
        var result = await _mediator.Send(new StepUpCommand
        {
            Action = request.Action,
            Password = request.Password,
            TotpCode = request.TotpCode
        });

        return result.IsSuccess ? Ok(result) : HandleFailure(result);
    }

    /// <summary>Renders a refusal with the status its code carries.</summary>
    private IActionResult RefuseAuth(Result result) => HandleFailure(result, StatusForRefusal(result.Code));

    /// <summary>
    /// The HTTP status a clinic-auth refusal code carries.
    ///
    /// <para>⚠️ <b>The status is decided here and never derived inside the handler</b> — <c>Result.Code</c> says
    /// what happened, and how that maps onto HTTP is a presentation decision.
    /// <c>PlatformAuthController.StatusFor</c> is the same split for the other population.</para>
    ///
    /// <para>⚠️ An <b>unmapped</b> code falls to 401 rather than throwing: this is the sign-in endpoint, and a
    /// refusal nobody mapped must still be readable rather than a 500. <c>ClinicTotpAuthTests</c> asserts every
    /// code <c>ClinicAuthRefusals</c> declares is mapped here explicitly, so the fallback stays unreachable.</para>
    /// </summary>
    private static int StatusForRefusal(string? code) => code switch
    {
        ClinicAuthRefusals.InvalidCredentials => StatusCodes.Status401Unauthorized,
        ClinicAuthRefusals.TotpRequired => StatusCodes.Status401Unauthorized,
        ClinicAuthRefusals.AccountDisabled => StatusCodes.Status401Unauthorized,
        // 403 and not 401: the password was correct. A 401 here reads as « wrong password » and would leave the
        // user retyping a credential that is already right, with no way to reach the enrolment step.
        ClinicAuthRefusals.TotpEnrolmentRequired => StatusCodes.Status403Forbidden,
        ClinicAuthRefusals.TotpInvalid => StatusCodes.Status400BadRequest,
        ClinicAuthRefusals.TotpNotEnrolled => StatusCodes.Status400BadRequest,
        ClinicAuthRefusals.TotpAlreadyEnrolled => StatusCodes.Status409Conflict,
        ClinicAuthRefusals.TooManyAttempts => StatusCodes.Status429TooManyRequests,
        ClinicAuthRefusals.PasswordPolicy => StatusCodes.Status400BadRequest,
        ClinicAuthRefusals.RelaySessionRefused => StatusCodes.Status401Unauthorized,
        // 403: the password was right, this PC simply no longer opens for this role (clinic-pc-copy AC-8.1).
        ClinicAuthRefusals.RetiredRelayAdminsOnly => StatusCodes.Status403Forbidden,
        _ => StatusCodes.Status401Unauthorized
    };

    /// <summary>
    /// Exchanges the BFF's HttpOnly session cookie for a fresh short-lived access token (US-5).
    ///
    /// Anonymous by necessity — the caller has no access token yet, that is the point. It is not
    /// unauthenticated in effect: the refresh token itself is the credential, and it is signed, audience-bound,
    /// lifetime-bound and re-checked against live account state. Rate-limited like the other anonymous auth
    /// endpoints.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [AllowedOnStandbyRelay("Keeping a session on the PC alive; sessions are each install's own and never copied.")]
    [AllowedInDemo("Keeping the session alive: rotates the visitor's own session, capped at its fixed end.")]
    [HttpPost("refresh")]
    public async Task<IActionResult> Refresh([FromBody] RefreshRequest request)
    {
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        var result = await _mediator.Send(new RefreshTokenCommand { RefreshToken = request.RefreshToken });

        return result.IsFailure
            ? Failure(result.Error, StatusCodes.Status401Unauthorized)
            : Ok(result);
    }

    /// <summary>
    /// Ends the session <b>on the server</b> — the revoke half of « Se déconnecter ».
    ///
    /// <para>⚠️ <b>There was no such endpoint.</b> The BFF cleared its cookies and stopped, and
    /// <c>SessionFamily.End</c> was reachable only from replay detection, so a refresh credential captured before
    /// sign-out stayed valid for its full 12 hours and kept rotating itself. Signing out at a shared reception PC
    /// revoked nothing.</para>
    ///
    /// <para>⚠️ <b>Anonymous by construction, like <c>refresh</c>.</b> The credential in the body <i>is</i> the
    /// authentication — the caller proves possession of the very thing being revoked. Demanding a valid access
    /// token would refuse exactly the case that most needs revoking: a browser signing out after its 30-minute
    /// access token has already expired.</para>
    ///
    /// <para>⚠️ <b>Always 204</b>, whether the credential was live, expired, already ended or never existed.
    /// Sign-out is not a place to learn whether a credential was real, and the browser is discarding it either
    /// way — which also makes it idempotent, and sign-out fires while the session is being torn down.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [AllowsWithoutSubscription("Signing out is not recording clinic work, and a cabinet must always be able to.")]
    [AllowedOnStandbyRelay("Signing out of a shared PC must always work, and sessions are never copied.")]
    [AllowedInDemo("Leaving the demo: ends the visitor's own session.")]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout([FromBody] LogoutRequest request)
    {
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        // ⚠️ Mapped here, at the edge, so no free text from an anonymous caller reaches the column. An
        // unrecognised value is a deliberate sign-out rather than a refusal — see `LogoutRequest`.
        var ending = string.Equals(
            request.Reason, LogoutRequest.InactivityReason, StringComparison.OrdinalIgnoreCase)
            ? SessionEnding.Inactivity
            : SessionEnding.UserRequested;

        await _mediator.Send(new EndSessionCommand
        {
            RefreshToken = request.RefreshToken,
            Ending = ending
        });

        return NoContent();
    }

    /// <summary>
    /// Local-mode first-run setup: creates the clinic + first admin (email+password).
    /// Reachable only from the server machine (localhost) and only until the first admin
    /// exists — AC-1.2a. Does not exist in Cloud mode.
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — a cabinet and its first account are created on the cloud, never on a copy.")]
    [HttpPost("setup")]
    public async Task<IActionResult> Setup([FromBody] SetupRequest request)
    {
        if (!Deployment.UsesLocalAccounts)
        {
            return NotFound();
        }

        if (!ClinicManagement.Infrastructure.LocalRequest.IsLoopback(HttpContext))
        {
            return StatusCode((int)HttpStatusCode.Forbidden, new { error = "First-run setup is only available on the server machine." });
        }

        var command = new CreateClinicCommand
        {
            Name = request.ClinicName,
            Email = request.Email,
            Password = request.Password,
            FullName = request.FullName,
            Phone = request.Phone,
            Address = request.Address,
            City = request.City,
            Role = "admin",
            DoctorInfo = request.DoctorInfo, // when set, the admin is also the practitioner (Doctor is created + linked)
            GenerateCode = true,
            WorkingHoursJson = request.WorkingHoursJson
        };

        var result = await _mediator.Send(command);

        if (!result.IsSuccess)
        {
            return HandleFailure(result);
        }

        return Ok(result);
    }

    /// <summary>
    /// Staff self-registration: join a clinic by code with email+password. Reachable from any LAN client (the
    /// clinic code is the gate — not localhost). Admin is never self-assignable (enforced in the handler), and
    /// since I5 the account is created <b>pending an admin's activation</b>.
    ///
    /// <para>⚠️ Gated on <c>AllowsSelfRegistration</c> since US-3, <b>not</b> on <c>UsesLocalAccounts</c> — which
    /// is true in the hosted profile too, so the old guard would have exposed a six-character clinic code as the
    /// only barrier between the internet and an account that reads every patient record. So:
    /// <c>SelfHostedLan</c> allows it, <c>HostedMultiTenant</c> 404s — and there an admin creates the account
    /// instead (<c>CreateClinicUserCommand</c>), which is why the clinic-code card is absent from that
    /// deployment's « Utilisateurs » screen rather than shown with a caption explaining that it does nothing.</para>
    /// </summary>
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.AnonymousAuthPolicy)]
    [OnlineOnly("FR-5 — creating an account waits for the internet: accounts stay on the cloud during a cut (FR-11).")]
    [HttpPost("register")]
    public async Task<IActionResult> Register([FromBody] RegisterRequest request)
    {
        if (!Deployment.AllowsSelfRegistration)
        {
            return NotFound();
        }

        var command = new JoinClinicCommand
        {
            Code = request.Code,
            Role = request.Role,
            DoctorInfo = request.DoctorInfo,
            Email = request.Email,
            Password = request.Password,
            FullName = request.FullName,
        };

        var result = await _mediator.Send(command);

        if (!result.IsSuccess)
        {
            return HandleFailure(result);
        }

        return Ok(result);
    }

    /// <summary>
    /// Authenticated: the current user sets a new password (verifying the current one). Used
    /// for the forced change after an admin reset and for voluntary changes (AC-5.2).
    /// </summary>
    // No method policy: the class's `Authenticated` is exactly right, and deliberately so. A user forced to
    // change their password after an admin reset may not have a role in the JWT yet (Cloud writes it to
    // app_metadata only once the clinic is joined), so requiring one here would lock them out of the very
    // screen that unblocks them. A bare `[Authorize]` said the same thing while looking like an omission.
    [OnlineOnly("FR-5 — a password changes on the cloud only: it keeps signing people in during a cut (FR-11).")]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequest request)
    {
        var command = new ChangePasswordCommand
        {
            CurrentPassword = request.CurrentPassword,
            NewPassword = request.NewPassword
        };

        var result = await _mediator.Send(command);

        if (!result.IsSuccess)
        {
            return HandleFailure(result);
        }

        return Ok(result);
    }
}

/// <summary>D22: the ticket a cabinet app got from the cloud (<c>GET /api/relay/devices/assertion</c>).</summary>
public sealed record RelaySessionRequest(string? Assertion);
