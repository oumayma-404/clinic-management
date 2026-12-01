using ClinicManagement.Domain.Common;

namespace ClinicManagement.Domain.Entities;

public class User : AggregateRoot<string> // Using Auth0 sub as ID (Cloud) or "local|{guid}" (Local mode)
{
    // Consecutive failed logins that trigger a temporary lockout (Local mode, AC-3.4).
    //
    // This is the DURABLE, CROSS-SOURCE BACKSTOP, not the primary brake. It used to be 5, which made the
    // account itself the unit of lockout — so anyone who could reach the login endpoint could burn five
    // attempts against every staff account in turn and keep the whole clinic, admin included, locked out
    // indefinitely (audit section 2, finding 5). The primary brake is now per (account, source) via
    // ILoginAttemptTracker at 5 attempts, so a hostile host locks out only itself.
    //
    // This counter is therefore raised to a level a single source cannot reach on its own — it exists to stop
    // a genuinely DISTRIBUTED guessing attack, and to survive the restart that clears the in-memory
    // per-source counters. Reaching it requires several distinct sources or a long sustained effort, both of
    // which the per-IP rate limiter also throttles.
    public const int MaxFailedLoginAttempts = 50;
    // How long an account stays locked after too many failed attempts.
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);

    public const string RoleAdmin = "admin";
    public const string RoleDoctor = "doctor";
    public const string RoleSecretary = "secretary";
    /// <summary>« Gestionnaire » — runs the cabinet like an admin, minus the money screens, the journal and admin accounts.</summary>
    public const string RoleManager = "manager";

    /// <summary>
    /// The closed set of roles a clinic user may hold — the single authority for "is this a real role".
    /// <para>
    /// Until now the set existed only as a comment on <see cref="Role"/> and as three literals repeated across
    /// the authorization policies and the two self-registration commands, so nothing validated a role coming
    /// from a request (audit adjacent defect A-11): any string, empty included, was accepted and the account
    /// silently matched no policy at all.
    /// </para>
    /// </summary>
    public static readonly IReadOnlyList<string> AssignableRoles = new[] { RoleAdmin, RoleDoctor, RoleSecretary, RoleManager };

    public Guid ClinicId { get; private set; }
    public string Role { get; private set; } // one of AssignableRoles
    public string? Email { get; private set; }
    public string? FullName { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime? UpdatedAt { get; private set; }

    // Local-mode credential fields. All are inert in Cloud mode (PasswordHash stays null).
    public string? PasswordHash { get; private set; }
    public bool IsActive { get; private set; } = true;
    public bool MustChangePassword { get; private set; }

    /// <summary>
    /// Stamped into every issued token and compared on each request, so a token can be revoked even though
    /// the JWT itself is stateless (security-hardening US-5 / AC-5.1).
    ///
    /// <para>Before this, a <b>voluntary</b> password change left every existing token valid for its full
    /// remaining lifetime — if a token had been stolen, the user's natural reaction (change my password) did
    /// nothing. Bumping this invalidates them immediately.</para>
    ///
    /// <para>Bumped by <see cref="SetPassword"/> (which every password path funnels through: voluntary change,
    /// admin reset, and the offline CLI recovery) and by <see cref="Deactivate"/>. Deliberately <b>not</b>
    /// bumped by <see cref="UpgradePasswordHash"/> — see that method.</para>
    /// </summary>
    public int TokenVersion { get; private set; }
    public DateTime? LastLoginAt { get; private set; }
    public int FailedLoginAttempts { get; private set; }
    public DateTime? LockoutEnd { get; private set; }

    /// <summary>Her « schéma de pointage », hashed like a password; null until she draws one.</summary>
    public string? AttendanceSchemaHash { get; private set; }

    /// <summary>An admin's « pointe / ne pointe pas »; null follows the role, so a role change needs no write.</summary>
    public bool? AttendanceTrackedOverride { get; private set; }

    public int SchemaFailedAttempts { get; private set; }
    public DateTime? SchemaLockedUntilUtc { get; private set; }

    // Navigation properties
    public Clinic Clinic { get; private set; } = null!;

    private User() { } // For EF Core

    public User(
        string id, // Auth0 sub
        Guid clinicId,
        string role,
        string? email = null,
        string? fullName = null)
    {
        Id = id;
        ClinicId = clinicId;
        Role = role;
        Email = email;
        FullName = fullName;
        CreatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Factory for a Local-mode account (offline email + password). Mints a stable
    /// <c>local|{guid}</c> id so it never collides with an Auth0 <c>sub</c>.
    /// </summary>
    public static User CreateLocalUser(
        Guid clinicId,
        string role,
        string email,
        string passwordHash,
        string fullName,
        bool mustChangePassword = false)
    {
        if (string.IsNullOrWhiteSpace(email))
            throw new ArgumentException("Email is required for a local user.", nameof(email));
        if (string.IsNullOrWhiteSpace(passwordHash))
            throw new ArgumentException("Password hash is required for a local user.", nameof(passwordHash));
        if (string.IsNullOrWhiteSpace(fullName))
            throw new ArgumentException("Full name is required for a local user.", nameof(fullName));

        var user = new User($"local|{Guid.NewGuid()}", clinicId, role, EmailNormalization.Normalize(email), fullName.Trim())
        {
            PasswordHash = passwordHash,
            IsActive = true,
            MustChangePassword = mustChangePassword
        };
        return user;
    }

    /// <summary>
    /// Factory for a <b>self-registered</b> Local account — someone who typed the clinic code into
    /// <c>POST /api/auth/register</c>. Identical to <see cref="CreateLocalUser"/> except that the account is
    /// created <b>inactive</b>, so it exists but cannot log in until an admin activates it from « Utilisateurs ».
    ///
    /// <para><b>Why a separate factory and not an <c>isActive: false</c> argument.</b> The two paths that mint a
    /// local account are first-run <c>setup</c> (the owner, who must be able to log in immediately — a pending
    /// first admin would lock the clinic out of itself before it had anyone to approve them) and this one. A
    /// defaulted boolean would put the security-relevant difference in a parameter a caller can omit; a named
    /// factory puts it in the call site's own text.</para>
    ///
    /// <para><b>Why this was needed.</b> The clinic code is a <b>6-character</b> secret over a 36-symbol
    /// alphabet, shown on a settings screen and known to everyone who ever worked at the practice — and it was
    /// the <em>only</em> thing between a stranger and a working account that reads every patient record.
    /// Rotating the code (which the product supports) does not retract an account already minted with it.
    /// Approval is the missing step: the code decides which clinic you are asking to join, an admin decides
    /// whether you join it.</para>
    /// </summary>
    public static User CreateSelfRegistered(
        Guid clinicId,
        string role,
        string email,
        string passwordHash,
        string fullName)
    {
        var user = CreateLocalUser(clinicId, role, email, passwordHash, fullName);
        user.IsActive = false;
        return user;
    }

    /// <summary>
    /// True when this account has never been able to log in — it is <b>awaiting an admin's approval</b> rather
    /// than having been switched off. Read by « Utilisateurs » so the badge can say « En attente d'activation »
    /// instead of « Désactivé », and to count how many people are waiting.
    ///
    /// <para>Derived rather than stored, so I5 needs no column on this table: an account that is inactive
    /// <em>and</em> has never recorded a login is, by construction, one nobody has let in yet. A staff member
    /// who has logged in before and is now inactive was deactivated on purpose, and reads as such. The one
    /// blurred case — an admin deactivating an account before its owner's first login — resolves in the honest
    /// direction: it still cannot log in, and « Activer » is still the button that fixes it.</para>
    /// </summary>
    public bool IsPendingActivation => !IsActive && LastLoginAt == null;

    /// <summary>
    /// Move this account to another clinic role.
    /// <para>
    /// Replaces the former <c>Update(string role, string? email = null, string? fullName = null)</c>, which had
    /// **no caller** and was a live trap: the one-argument call every role-change site would naturally have made
    /// assigned the two defaulted nulls, silently wiping the user's email and full name (adjacent defect A-11).
    /// A role change touches the role and nothing else.
    /// </para>
    /// <para>
    /// Returns <c>false</c> when the account already holds that role, so the caller can distinguish a no-op
    /// from a real change rather than bumping <see cref="TokenVersion"/> — and logging the user out — for a
    /// re-selection of the role they already had.
    /// </para>
    /// </summary>
    public bool ChangeRole(string role)
    {
        var normalized = NormalizeRole(role)
            ?? throw new ArgumentException(
                "Rôle invalide. Les rôles autorisés sont : admin, doctor, secretary.", nameof(role));

        if (Role.Equals(normalized, StringComparison.Ordinal))
        {
            return false;
        }

        Role = normalized;
        // The JWT is stateless and carries the role, so without this the OLD role stays live for the token's
        // whole remaining lifetime — a demoted admin keeps every admin surface until it expires, and a promoted
        // one cannot reach any of them (AC-P2.27). Same reason SetPassword/Deactivate bump it.
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
        return true;
    }

    /// <summary>
    /// The canonical spelling of <paramref name="role"/>, or <c>null</c> when it is not a real role. Callers that
    /// must reject rather than throw (request validation) use this; <see cref="ChangeRole"/> throws.
    /// </summary>
    public static string? NormalizeRole(string? role)
    {
        if (string.IsNullOrWhiteSpace(role))
        {
            return null;
        }

        var trimmed = role.Trim();
        return AssignableRoles.FirstOrDefault(r => r.Equals(trimmed, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// Promote this user to the clinic "admin" role, preserving email/full name (Cloud admin backfill).
    ///
    /// <para>⚠️ <b>Bumps <see cref="TokenVersion"/>, and it was the one mutator on this class that did not</b>
    /// (<c>hosted-security-hardening</c> FR-1.2). The role travels <i>in the JWT</i>, so without this a promotion
    /// left the old token — carrying the old role — live for its full lifetime: the account becomes an
    /// administrator whose current session is still a doctor's, which on a deployment that requires a second
    /// factor of administrators means a session that never had to present one. <see cref="ChangeRole"/> has
    /// always bumped it for exactly this reason; this path simply did not.</para>
    /// </summary>
    public void PromoteToAdmin()
    {
        Role = RoleAdmin;
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
    }

    // ── Second factor (hosted-security-hardening FR-1.1 – FR-1.4) ────────────────────────────────────────

    /// <summary>
    /// The TOTP secret, <b>already encrypted</b>. Domain references nothing, so the protection is
    /// <c>IUserSecretProtector</c>'s job and this only ever holds the ciphertext.
    ///
    /// <para>Non-null with <see cref="TotpEnrolledAt"/> still null is the « secret issued, not yet confirmed »
    /// state — a sign-in presenting a password alone must refuse there, carrying nothing else.</para>
    /// </summary>
    public string? ProtectedTotpSecret { get; private set; }

    /// <summary>When the issued secret was confirmed by a code generated from it. Null until then.</summary>
    public DateTime? TotpEnrolledAt { get; private set; }

    /// <summary>
    /// When the secret now pending (issued, not yet confirmed) was issued — what lets a second « Se connecter »
    /// show the <b>same</b> QR instead of silently killing the one already scanned (<c>guided-first-days</c> A).
    /// Null whenever no secret is pending.
    ///
    /// <para>⚠️ Named without « Secret »/« Token »: the secret-column guard matches those words in any persisted
    /// name, and this is a plain instant, not a credential.</para>
    /// </summary>
    public DateTime? TotpEnrolmentStartedAt { get; private set; }

    /// <summary>
    /// The first time this person signed in from the phone app (the Android shell or the iPhone home-screen app) —
    /// the only phone signal the server records: push is not configured everywhere, and a session's device label is
    /// sent only when « Rester connecté » is ticked. Written once and never overwritten.
    /// </summary>
    public DateTime? PhoneAppFirstSignInAt { get; private set; }

    /// <summary>Which phone app that first sign-in came from (<see cref="PhoneAppSurfaces"/>). Null with it.</summary>
    public string? PhoneAppPlatform { get; private set; }

    /// <summary>
    /// The surfaces that count as « the phone app » — the browser's <c>appSurface()</c> (<c>web/lib/shell.ts</c>)
    /// names them. The Windows shell and a plain browser do not count.
    /// </summary>
    public static class PhoneAppSurfaces
    {
        public const string Android = "android";
        public const string IosHomeScreen = "ios-home-screen";

        /// <summary>The native iPhone shell — written, not yet shipped; counted so it needs nothing the day it is.</summary>
        public const string Ios = "ios";

        public static bool IsPhoneApp(string? surface) =>
            surface is Android or IosHomeScreen or Ios;
    }

    /// <summary>
    /// Records the first sign-in from a phone app. Any other surface, and every sign-in after the first, changes
    /// nothing — « a déjà installé l'application » is a fact that does not un-happen.
    /// </summary>
    /// <returns>Whether this call recorded it.</returns>
    public bool RecordPhoneAppSignIn(string? surface, DateTime? nowUtc = null)
    {
        if (!PhoneAppSurfaces.IsPhoneApp(surface) || PhoneAppFirstSignInAt is not null)
        {
            return false;
        }

        PhoneAppFirstSignInAt = nowUtc ?? DateTime.UtcNow;
        PhoneAppPlatform = surface;
        return true;
    }

    /// <summary>
    /// Whether the pending secret may be shown again rather than replaced: one is pending (issued, unconfirmed),
    /// its issue time is known, and it was issued less than <paramref name="lifetime"/> ago.
    /// </summary>
    public bool HasReusablePendingTotpSecret(TimeSpan lifetime, DateTime? nowUtc = null) =>
        !IsTotpEnrolled
        && !string.IsNullOrEmpty(ProtectedTotpSecret)
        && TotpEnrolmentStartedAt is { } started
        && (nowUtc ?? DateTime.UtcNow) - started < lifetime;

    private readonly List<UserRecoveryCode> _recoveryCodes = new();

    public IReadOnlyCollection<UserRecoveryCode> RecoveryCodes => _recoveryCodes;

    /// <summary>Both halves, deliberately: a secret with no confirmation is not an enrolment.</summary>
    public bool IsTotpEnrolled => TotpEnrolledAt is not null && !string.IsNullOrEmpty(ProtectedTotpSecret);

    public int UnusedRecoveryCodeCount => _recoveryCodes.Count(c => !c.IsUsed);

    /// <summary>
    /// The account had an authenticator taken away by « Déclarer perdu ou volé » (<c>clinic-pc-copy</c> AC-8.4) and
    /// must set up a new one at its next sign-in. Cleared by <see cref="CompleteTotpEnrolment"/>.
    ///
    /// <para>⚠️ Needed for the accounts the deployment does not otherwise oblige to hold a factor: without it, a
    /// doctor who had chosen to protect their account would come back from the reset with less protection than they
    /// chose.</para>
    /// </summary>
    public bool TotpReenrolmentRequired { get; private set; }

    /// <summary>
    /// « Déclarer perdu ou volé » (<c>clinic-pc-copy</c> AC-8.4): a stolen PC de secours held this account's password
    /// hash and its sealed authenticator secret. The authenticator stops working <b>now</b> (it is replaced at the next
    /// sign-in), a new password is chosen at the next sign-in, and every session ends so that next sign-in is now.
    ///
    /// <para>⚠️ The caller must have loaded <see cref="RecoveryCodes"/> — an unloaded collection is empty, and
    /// <see cref="DisableTotp"/> would leave every recovery code spendable.</para>
    /// </summary>
    public void RequireNewCredentials()
    {
        if (IsTotpEnrolled)
        {
            DisableTotp();
            TotpReenrolmentRequired = true;
        }
        else
        {
            // The lost PC held a sealed copy of a pending secret too, and a pending secret is shown again for 24 h.
            DiscardPendingTotpSecret();
        }

        MustChangePassword = true;
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Until when this account may <b>replace</b> its own second factor without presenting a code from it — the
    /// short grant a redeemed recovery code earns. Null, or in the past, means no.
    ///
    /// <para>⚠️ <b>Server state rather than a claim on the token</b>, and that is the whole reason it is a column.
    /// A JWT lives 12 h here and <c>RefreshTokenCommand</c> re-mints it, so a claim would either outlive the
    /// window or have to be stripped on every exchange — one forgotten path and the grant becomes permanent. A
    /// column expires by arithmetic, is visible to « Sécurité », and is auditable.</para>
    /// </summary>
    public DateTime? TotpReplacementAllowedUntil { get; private set; }

    /// <summary>
    /// Opens the replacement window. Called only where a <b>second factor has just been proven</b> — today that
    /// is <c>RedeemRecoveryCodeCommand</c>, which reaches it having verified the password <i>and</i> spent a
    /// single-use code.
    ///
    /// <para>⚠️ <b>Why this exists at all, since a phone can be lost by the only administrator a cabinet has.</b>
    /// Clearing a factor may never rest on the password alone — that would make the factor worth exactly what the
    /// password is worth, which is <c>EnrolTotpCommand</c>'s stated reason for refusing a second enrolment. But a
    /// recovery code <i>is</i> a second factor (<c>SecondFactorCoverageTests</c> records that position for the
    /// redeem path in writing), so a caller holding one has proven precisely what an authenticator code proves.
    /// Before this, that proof opened the door marked « sign in » and no other, so a sole administrator could
    /// enter eight times and never re-secure the account — and the eight are not replaceable either, because
    /// regenerating them also demands a code from the lost device.</para>
    ///
    /// <para>⚠️ It grants <b>replacement</b> and not <c>DisableTotp</c>. Removing the factor and moving it to a
    /// new phone are different intentions, and only one of them is what somebody holding a recovery code is
    /// asking for.</para>
    /// </summary>
    public void GrantTotpReplacement(TimeSpan window, DateTime? nowUtc = null)
    {
        if (window <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(
                nameof(window), "La fenêtre de remplacement du second facteur doit être positive.");
        }

        TotpReplacementAllowedUntil = (nowUtc ?? DateTime.UtcNow) + window;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Whether the window is open. <paramref name="nowUtc"/> is explicit so the boundary is testable — the
    /// deadline is a plain instant, not a question about the clinic's day, so <c>ClinicClock</c> has no part in it.
    /// </summary>
    public bool IsTotpReplacementGranted(DateTime? nowUtc = null) =>
        TotpReplacementAllowedUntil is { } until && until > (nowUtc ?? DateTime.UtcNow);

    /// <summary>
    /// Shuts the window. Called wherever the account's factor reaches a settled state — a completed enrolment
    /// spent the grant, and a reset by an administrator or the vendor makes it moot.
    ///
    /// <para>⚠️ Deliberately <b>not</b> called by <see cref="IssueTotpSecret"/>, which is step <i>one</i> of the
    /// replacement the grant exists to permit: closing it there would refuse step two.</para>
    /// </summary>
    private void RevokeTotpReplacementGrant() => TotpReplacementAllowedUntil = null;

    /// <summary>
    /// Issues (or re-issues) the enrolment secret, leaving it <b>unconfirmed</b>.
    ///
    /// <para>Re-issuing clears the previous enrolment <i>and every recovery code</i> and bumps
    /// <see cref="TokenVersion"/>: a factor recovered this way (an admin reset, or the vendor's verb) must not
    /// leave the old authenticator working, old codes spendable, or a session minted before the reset alive.</para>
    /// </summary>
    public void IssueTotpSecret(string protectedSecret, DateTime? nowUtc = null)
    {
        if (string.IsNullOrWhiteSpace(protectedSecret))
        {
            throw new ArgumentException("Le secret du second facteur est obligatoire.", nameof(protectedSecret));
        }

        ProtectedTotpSecret = protectedSecret;
        TotpEnrolledAt = null;
        TotpEnrolmentStartedAt = nowUtc ?? DateTime.UtcNow;
        _recoveryCodes.Clear();
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Stores the <b>same</b> secret re-encrypted under a newer key-ring generation
    /// (<c>hosted-security-hardening</c> FR-3.1, the <c>reprotect-secrets</c> verb).
    ///
    /// <para>⚠️ <b>It exists precisely because <see cref="IssueTotpSecret"/> must not be used for this.</b> That
    /// one clears the enrolment, wipes every recovery code and bumps <see cref="TokenVersion"/> — correct for a
    /// reset, catastrophic for a re-wrap: re-encrypting the ring's ciphertext would sign every user out and
    /// un-enrol every second factor on the deployment, which is R-2's data loss reached from a third
    /// direction. Nothing observable about the account changes here; only the bytes at rest do.</para>
    /// </summary>
    public void ReplaceProtectedTotpSecret(string protectedSecret)
    {
        if (string.IsNullOrWhiteSpace(protectedSecret))
        {
            throw new ArgumentException("Le secret du second facteur est obligatoire.", nameof(protectedSecret));
        }

        if (string.IsNullOrEmpty(ProtectedTotpSecret))
        {
            throw new InvalidOperationException("Ce compte ne porte aucun secret de second facteur à rechiffrer.");
        }

        ProtectedTotpSecret = protectedSecret;
    }

    /// <summary>
    /// Confirms the issued secret with a code generated from it, and binds the recovery codes shown once in the
    /// same response. Refuses a second enrolment — that is <c>totp_already_enrolled</c>.
    /// </summary>
    public void CompleteTotpEnrolment(IEnumerable<string> recoveryCodes)
    {
        if (string.IsNullOrEmpty(ProtectedTotpSecret))
        {
            throw new InvalidOperationException("Aucun secret n'a été émis pour ce compte.");
        }

        if (IsTotpEnrolled)
        {
            throw new InvalidOperationException("Le second facteur est déjà enrôlé pour ce compte.");
        }

        _recoveryCodes.Clear();
        foreach (var code in recoveryCodes)
        {
            _recoveryCodes.Add(new UserRecoveryCode(Id, code));
        }

        TotpEnrolledAt = DateTime.UtcNow;
        TotpEnrolmentStartedAt = null;
        TotpReenrolmentRequired = false;

        // The grant is spent by the thing it existed to allow. Leaving it open would let the next caller holding
        // the password alone replace the factor that was just established.
        RevokeTotpReplacementGrant();

        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Replaces every recovery code with a fresh set, leaving the enrolment itself intact.
    ///
    /// <para>Unlike <see cref="IssueTotpSecret"/> this does <b>not</b> bump <see cref="TokenVersion"/>: the
    /// authenticator has not changed, so no live session is any less trustworthy than it was a moment ago, and
    /// signing the user out of every device for regenerating their own codes would be a punishment for good
    /// hygiene.</para>
    /// </summary>
    public void ReplaceRecoveryCodes(IEnumerable<string> recoveryCodes)
    {
        if (!IsTotpEnrolled)
        {
            throw new InvalidOperationException("Le second facteur n'est pas enrôlé pour ce compte.");
        }

        _recoveryCodes.Clear();
        foreach (var code in recoveryCodes)
        {
            _recoveryCodes.Add(new UserRecoveryCode(Id, code));
        }

        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>
    /// Spends a recovery code if it matches an unused one, and reports whether it did.
    ///
    /// <para>⚠️ <b>The caller must persist the result whether or not the sign-in then completes.</b> A code that
    /// has been transmitted has been spent; treating it as unspent because the attempt failed for some other
    /// reason would let it be replayed, which is exactly what a single-use credential must not allow.</para>
    /// </summary>
    public bool ConsumeRecoveryCode(string presentedCode)
    {
        if (string.IsNullOrWhiteSpace(presentedCode))
        {
            return false;
        }

        var hash = UserRecoveryCode.Hash(presentedCode);
        var match = _recoveryCodes.FirstOrDefault(c => !c.IsUsed && c.CodeHash == hash);

        if (match is null)
        {
            return false;
        }

        match.Consume();
        UpdatedAt = DateTime.UtcNow;
        return true;
    }

    /// <summary>
    /// Removes the second factor entirely, secret and codes.
    ///
    /// <para>Bumps <see cref="TokenVersion"/>: the account's protection has been <i>reduced</i>, so every session
    /// established under the stronger rule is re-established under the weaker one deliberately rather than by
    /// inheritance. Whether an administrator may call this at all is the deployment's decision, not the
    /// entity's — see <c>DeploymentProfile.RequiresAdminSecondFactor</c>.</para>
    /// </summary>
    public void DisableTotp()
    {
        ClearTotp();
        TokenVersion++;
    }

    /// <summary>
    /// The holder turns their own second factor off from « Sécurité » (<c>sign-in-without-authenticator</c>,
    /// owner's call 2026-11-29: « if user wants to opt out, he just opts out »): no code is asked and
    /// <see cref="TokenVersion"/> is <b>not</b> bumped, so the session doing it — and the holder's other devices —
    /// stay signed in. <see cref="DisableTotp"/> keeps the bump for an administrator or the vendor clearing
    /// somebody else's factor.
    ///
    /// <para>⚠️ The caller must have loaded <see cref="RecoveryCodes"/>, as for <see cref="DisableTotp"/>.</para>
    /// </summary>
    public void OptOutOfTotp() => ClearTotp();

    private void ClearTotp()
    {
        ProtectedTotpSecret = null;
        TotpEnrolledAt = null;
        TotpEnrolmentStartedAt = null;
        _recoveryCodes.Clear();

        // An administrator or the vendor has settled this account's factor, so any window a redeemed code had
        // opened is moot — and the codes it was proven with are gone on the line above.
        RevokeTotpReplacementGrant();

        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>True for accounts that authenticate with a local email+password (Local mode).</summary>
    public bool IsLocalAccount() => PasswordHash != null;

    public bool IsLockedOut() => LockoutEnd.HasValue && LockoutEnd.Value > DateTime.UtcNow;

    /// <summary>Sets a new password hash and (optionally) forces a change at next login.</summary>
    public void SetPassword(string passwordHash, bool mustChangePassword = false)
    {
        if (string.IsNullOrWhiteSpace(passwordHash))
            throw new ArgumentException("Password hash is required.", nameof(passwordHash));

        PasswordHash = passwordHash;
        MustChangePassword = mustChangePassword;
        FailedLoginAttempts = 0;
        LockoutEnd = null;
        // Whoever held the old password could have read the pending QR; a new password must not confirm that copy.
        DiscardPendingTotpSecret();
        // AC-5.2: every existing token for this account stops working now. This is the single choke point
        // all four password paths go through — voluntary change, admin reset, offline CLI recovery, first set.
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>A secret issued but never confirmed goes; a confirmed factor is untouched.</summary>
    private void DiscardPendingTotpSecret()
    {
        if (IsTotpEnrolled || string.IsNullOrEmpty(ProtectedTotpSecret)) return;

        ProtectedTotpSecret = null;
        TotpEnrolmentStartedAt = null;
    }

    /// <summary>
    /// Re-stores the password under an upgraded hash format after a successful verification,
    /// without altering the forced-change flag or lockout state (unlike <see cref="SetPassword"/>).
    ///
    /// <para><b>Must not bump <see cref="TokenVersion"/>.</b> This runs <i>during a successful login</i>, so
    /// bumping here would invalidate the token that same login is about to issue — logging the user straight
    /// back out, on every sign-in whose stored hash needs upgrading. The password has not changed; only its
    /// storage format has, so no session should be revoked (AC-5.11).</para>
    /// </summary>
    public void UpgradePasswordHash(string passwordHash)
    {
        if (string.IsNullOrWhiteSpace(passwordHash))
            throw new ArgumentException("Password hash is required.", nameof(passwordHash));

        PasswordHash = passwordHash;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>Records a successful login: clears lockout state and stamps the login time.</summary>
    public void RecordSuccessfulLogin()
    {
        FailedLoginAttempts = 0;
        LockoutEnd = null;
        LastLoginAt = DateTime.UtcNow;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>Records a failed login; locks the account once the attempt threshold is crossed.</summary>
    public void RecordFailedLogin()
    {
        FailedLoginAttempts++;
        if (FailedLoginAttempts >= MaxFailedLoginAttempts)
        {
            LockoutEnd = DateTime.UtcNow.Add(LockoutDuration);
            FailedLoginAttempts = 0;
        }
        UpdatedAt = DateTime.UtcNow;
    }

    public void Deactivate()
    {
        IsActive = false;
        // AC-5.2: revoke the account's tokens outright rather than relying solely on the per-request
        // IsActive check, so the account is dead even on a path that does not reload it.
        TokenVersion++;
        UpdatedAt = DateTime.UtcNow;
    }

    public void Activate()
    {
        IsActive = true;
        UpdatedAt = DateTime.UtcNow;
    }

    public void ClearPasswordChangeRequirement()
    {
        MustChangePassword = false;
        UpdatedAt = DateTime.UtcNow;
    }

    public const int MaxSchemaFailures = 5;
    public static readonly TimeSpan SchemaLockDuration = TimeSpan.FromMinutes(15);

    /// <summary>Whether she clocks in at the borne: the admin's choice, else every secretary does.</summary>
    public bool IsAttendanceTracked => AttendanceTrackedOverride ?? IsSecretary();

    public bool HasAttendanceSchema => !string.IsNullOrEmpty(AttendanceSchemaHash);

    public bool IsSchemaLocked(DateTime nowUtc) => SchemaLockedUntilUtc is { } until && until > nowUtc;

    public void SetAttendanceSchema(string schemaHash)
    {
        if (string.IsNullOrWhiteSpace(schemaHash))
            throw new ArgumentException("Schema hash is required.", nameof(schemaHash));
        AttendanceSchemaHash = schemaHash;
        ClearSchemaFailures();
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>« Réinitialiser le schéma »: she draws a new one, and a lock from wrong attempts is lifted.</summary>
    public void ResetAttendanceSchema()
    {
        AttendanceSchemaHash = null;
        ClearSchemaFailures();
        UpdatedAt = DateTime.UtcNow;
    }

    public void SetAttendanceTracked(bool? tracked)
    {
        AttendanceTrackedOverride = tracked;
        UpdatedAt = DateTime.UtcNow;
    }

    /// <summary>One wrong schéma; the fifth locks the tile for 15 min. Returns true when this one locked it.</summary>
    public bool RegisterSchemaFailure(DateTime nowUtc)
    {
        SchemaFailedAttempts++;
        if (SchemaFailedAttempts < MaxSchemaFailures)
            return false;
        SchemaFailedAttempts = 0;
        SchemaLockedUntilUtc = nowUtc + SchemaLockDuration;
        return true;
    }

    public void ClearSchemaFailures()
    {
        SchemaFailedAttempts = 0;
        SchemaLockedUntilUtc = null;
    }

    public bool IsDoctor() => Role.Equals(RoleDoctor, StringComparison.OrdinalIgnoreCase);
    public bool IsSecretary() => Role.Equals(RoleSecretary, StringComparison.OrdinalIgnoreCase);
    public bool IsAdmin() => Role.Equals(RoleAdmin, StringComparison.OrdinalIgnoreCase);
    public bool IsManager() => Role.Equals(RoleManager, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Admin or gestionnaire: the people who run the cabinet (team, settings, catalogues, backup). The handler twin of
    /// the <c>AdminOrManager</c> policy. ⚠️ Not for the money screens, the journal or anything about an admin account —
    /// those stay on <see cref="IsAdmin"/>.
    /// </summary>
    public bool RunsTheClinic() => IsAdmin() || IsManager();
}
