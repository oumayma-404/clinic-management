using ClinicManagement.Domain.Enums;
using ClinicManagement.Infrastructure.Auth;
using Microsoft.Extensions.Configuration;

namespace ClinicManagement.Infrastructure.Deployment;

/// <summary>
/// The topologies this product can be deployed as: a clinic's own LAN server, the hosted backend, and a cabinet
/// PC mirroring one hosted clinic. Where the front door and the data live decides most of the difference.
/// </summary>
public enum DeploymentKind
{
    /// <summary>The clinic's own Windows PC serves the LAN: its data, its disk, its self-signed certificate.</summary>
    SelfHostedLan,

    /// <summary>One hosted backend serving many clinics, each running the desktop client, on the product's own accounts.</summary>
    HostedMultiTenant,

    /// <summary>« PC de secours »: a cabinet PC holding a live copy of ONE hosted clinic, taking over during a cut (<c>clinic-pc-copy</c>).</summary>
    ClinicRelay,

    /// <summary>demo.apexa.tn: a fictional cabinet anonymous visitors walk read-only, on its own database and keys (<c>demo-cabinet</c>).</summary>
    PublicDemo

    // ⚠️ There was a third kind, `CloudBrowser` — one hosted backend reached by a browser with Auth0 as the
    // identity provider — and it is **retired**, not merely unused. The product ships on its own accounts in both
    // remaining topologies, so an identity provider we neither own nor bill for had no deployment left to serve,
    // and every capability below had to keep answering for it: a third column in the matrix that no operator
    // could ever select. Auth0 went with it — the package, the providers, the management API and its no-op twin.
    //
    // What that leaves behind on purpose: `User.Auth0Sub` keeps its name. It is the *token subject*, written and
    // read by the local login path on every authenticated request, so the name is a legacy of where the column
    // came from and not a live dependency. Renaming it is 95 files and a column migration, which is a separate
    // decision from retiring a deployment kind.
}

/// <summary>
/// The resolved deployment profile: <b>one capability per question</b> the deployment has to answer.
///
/// <para><b>What this replaces.</b> <see cref="LocalAuthConfig.IsLocalMode"/> was a single boolean answering a
/// dozen unrelated questions at ~30 call sites — the login provider, the storage backend, the authorization
/// fallback, certificate self-signing, Windows-service hosting, migration timing, the HSTS default, the
/// connectivity probe, the YARP front door, the log path and every console verb's gate. Two profiles happened to
/// agree on all of them, so one flag was enough. A third does not, and under one flag it would get half of them
/// right <i>by accident</i>. Each site now asks what it actually means.</para>
///
/// <para><b>⚠️ This is deliberately NOT the pattern <c>LEARNINGS.md</c> warns about.</b> That lesson — « gate
/// mode-invariant guards on the mode flag, not a capability flag » — came from <c>httpsConfigured</c>, a value
/// derived from <i>configuration</i> (a cert path being present) that merely <i>correlated</i> with the mode, and
/// so silently changed Cloud behaviour when it was set. Every capability here is derived from the resolved
/// <see cref="Kind"/> and from nothing else: no operator setting can flip one without changing the profile
/// itself. <c>DeploymentProfileTests</c> asserts the two pre-existing kinds reproduce today's
/// <c>IsLocalMode</c> truth table exactly, which is what makes that more than a claim.</para>
/// </summary>
public sealed class DeploymentProfile
{
    /// <summary>Configuration key naming the profile explicitly; absent means « derive it from <c>Auth:Mode</c> ».</summary>
    public const string ProfileKey = "Deployment:Profile";

    private DeploymentProfile(
        DeploymentKind kind,
        bool usesLocalAccounts,
        bool failClosedAuthz,
        bool enforcesTokenState,
        bool usesDiskStorage,
        bool selfHostsFrontDoor,
        bool selfSignsCertificate,
        bool runsAsWindowsService,
        bool defersMigrations,
        bool runsStartupBackfills,
        bool exposesTrustEndpoints,
        bool hasLocalDbTooling,
        bool exposesMetaOnboarding,
        bool allowsSelfRegistration,
        bool allowsPublicClinicSignup,
        bool allowsPasswordResetByEmail,
        bool invitesStaffByLink,
        bool servesPlatformConsole,
        bool requiresSubscription,
        bool backsUpItsOwnData,
        bool sellsVendorMessaging,
        bool requiresAdminSecondFactor,
        bool publishesChangeFeed,
        bool mirrorsCloudClinic,
        bool runsClinicJobs,
        bool dispatchesOutboxes,
        bool runsCutJobs,
        bool protectsKeyRingWithCertificate,
        bool refusesWrites,
        bool issuesDemoSessions,
        bool monitorsSidecarBackups)
    {
        Kind = kind;
        UsesLocalAccounts = usesLocalAccounts;
        FailClosedAuthz = failClosedAuthz;
        EnforcesTokenState = enforcesTokenState;
        UsesDiskStorage = usesDiskStorage;
        SelfHostsFrontDoor = selfHostsFrontDoor;
        SelfSignsCertificate = selfSignsCertificate;
        RunsAsWindowsService = runsAsWindowsService;
        DefersMigrations = defersMigrations;
        RunsStartupBackfills = runsStartupBackfills;
        ExposesTrustEndpoints = exposesTrustEndpoints;
        HasLocalDbTooling = hasLocalDbTooling;
        ExposesMetaOnboarding = exposesMetaOnboarding;
        AllowsSelfRegistration = allowsSelfRegistration;
        AllowsPublicClinicSignup = allowsPublicClinicSignup;
        AllowsPasswordResetByEmail = allowsPasswordResetByEmail;
        InvitesStaffByLink = invitesStaffByLink;
        ServesPlatformConsole = servesPlatformConsole;
        RequiresSubscription = requiresSubscription;
        BacksUpItsOwnData = backsUpItsOwnData;
        SellsVendorMessaging = sellsVendorMessaging;
        RequiresAdminSecondFactor = requiresAdminSecondFactor;
        PublishesChangeFeed = publishesChangeFeed;
        MirrorsCloudClinic = mirrorsCloudClinic;
        RunsClinicJobs = runsClinicJobs;
        DispatchesOutboxes = dispatchesOutboxes;
        RunsCutJobs = runsCutJobs;
        ProtectsKeyRingWithCertificate = protectsKeyRingWithCertificate;
        RefusesWrites = refusesWrites;
        IssuesDemoSessions = issuesDemoSessions;
        MonitorsSidecarBackups = monitorsSidecarBackups;
    }

    /// <summary>Which topology this install is.</summary>
    public DeploymentKind Kind { get; }

    /// <summary>The product issues its own email+password JWTs, rather than validating Auth0's.</summary>
    public bool UsesLocalAccounts { get; }

    /// <summary>Authorization installs a <c>FallbackPolicy = RequireAuthenticatedUser()</c>, so anonymous-by-omission cannot exist.</summary>
    public bool FailClosedAuthz { get; }

    /// <summary>Account state (deactivated, forced password change) is re-checked per request, because the app-issued JWT is stateless.</summary>
    public bool EnforcesTokenState { get; }

    /// <summary>Blobs live on the server's own disk rather than in MinIO.</summary>
    public bool UsesDiskStorage { get; }

    /// <summary>Kestrel is the single browser-facing endpoint and reverse-proxies the co-located Next server.</summary>
    public bool SelfHostsFrontDoor { get; }

    /// <summary>HTTPS trust material is self-generated into <c>.local/</c> on first boot; there is no public CA.</summary>
    public bool SelfSignsCertificate { get; }

    /// <summary>The process runs as an auto-starting Windows service, so every path it uses is install-relative and not CWD-relative.</summary>
    public bool RunsAsWindowsService { get; }

    /// <summary>Migrations run in a post-startup hosted service instead of inline, to stay inside the SCM's ~30 s start timeout.</summary>
    public bool DefersMigrations { get; }

    /// <summary>The inline startup block owes the per-clinic catalog seed and the clinic-admin backfill.</summary>
    public bool RunsStartupBackfills { get; }

    /// <summary>The LAN trust page and the server-side connectivity probe are served — both exist only for a clinic-hosted box.</summary>
    public bool ExposesTrustEndpoints { get; }

    /// <summary>PostgreSQL client tooling (<c>pg_dump</c>/<c>pg_restore</c>) is present, so the report and backup verbs can run.</summary>
    public bool HasLocalDbTooling { get; }

    /// <summary>Meta's WhatsApp Embedded Signup is reachable, so a clinic can connect its own WhatsApp Business account.</summary>
    public bool ExposesMetaOnboarding { get; }

    /// <summary>
    /// Staff may mint their own account by typing the clinic's join code (<c>POST /api/auth/register</c>).
    ///
    /// <para>⚠️ Deliberately <b>not</b> <see cref="UsesLocalAccounts"/>, which is what gated it before US-3 and is
    /// true in both account-owning profiles. The clinic code is <b>six characters</b> over a 36-symbol alphabet,
    /// shown on a settings screen and known to everyone who ever worked at the practice. On a LAN that is a gate,
    /// because reaching the endpoint at all means being inside the surgery; over the internet it is a password
    /// everybody has. Where this is false, an admin creates the account instead
    /// (<c>CreateClinicUserCommand</c>) and hands over a one-time password.</para>
    /// </summary>
    public bool AllowsSelfRegistration { get; }

    /// <summary>
    /// A visitor may create their own clinic and admin account from the public internet
    /// (<c>POST /api/auth/signup</c> + <c>/signup/verify</c>), with no operator action at all.
    ///
    /// <para><b>True only for <see cref="DeploymentKind.HostedMultiTenant"/></b>, and the ✗ is its own reason
    /// rather than a default. <see cref="DeploymentKind.SelfHostedLan"/> serves <b>one</b> clinic from a PC in
    /// that clinic's own surgery: a second clinic on it is not a topology, and first-run <c>setup</c> —
    /// loopback-gated, once — is how the one clinic gets created.</para>
    ///
    /// <para>⚠️ <b>This does not reopen what US-3 closed, and it is not
    /// <see cref="AllowsSelfRegistration"/>.</b> That capability is about <i>joining an existing clinic</i> with
    /// its six-character code — a shared password everyone who ever worked at the practice knows, which is a gate
    /// on a LAN and nothing on the internet — and it stays ✗ here. This one hands out no shared secret at all:
    /// the gate is a fresh 32-byte token delivered to an address the visitor has to control, single-use and
    /// expiring, and it creates a clinic with exactly one member rather than admitting a stranger to a clinic
    /// full of patient records.</para>
    /// </summary>
    public bool AllowsPublicClinicSignup { get; }

    /// <summary>
    /// A person who has forgotten their password may replace it themselves, behind a single-use token mailed to
    /// the address their account is registered under (<c>POST /api/auth/password-reset</c> + <c>/complete</c>).
    ///
    /// <para><b>True only for <see cref="DeploymentKind.HostedMultiTenant"/></b>, and the ✗ is an interesting
    /// one: <see cref="DeploymentKind.SelfHostedLan"/> owns its accounts, but it is a
    /// PC in a surgery with no SMTP credentials and frequently no internet at all, so the capability would be
    /// present-and-broken — a « Mot de passe oublié ? » link that always answers « impossible d'envoyer
    /// l'e-mail ». There the ways back are an administrator's reset and <c>reset-admin-password</c> on the machine
    /// in the room, and the login screen says so instead of offering a door that cannot open.</para>
    ///
    /// <para>⚠️ <b>This decides whether the door <i>may</i> exist; <c>ITransactionalEmailSender.IsConfigured</c>
    /// decides whether it can be walked through today.</b> Off means <b>absent</b> — 404 before the mediator, so
    /// the handler and its repository are never resolved — while a missing SMTP host on a profile that does have
    /// the capability is a French refusal the person can act on. Conflating the two would either 404 a
    /// misconfigured install (« the feature does not exist here », which is false) or advertise a link on a LAN
    /// install that can never send.</para>
    ///
    /// <para>⚠️ <b>It is served to the browser on <c>GET /api/auth/mode</c></b>, so the login screen picks its
    /// branch from the server rather than from <c>AUTH_MODE</c> — which reads <c>local</c> in both
    /// account-owning profiles and therefore cannot tell a LAN install from a hosted one. The same reason
    /// <see cref="AllowsPublicClinicSignup"/> is served there.</para>
    /// </summary>
    public bool AllowsPasswordResetByEmail { get; }

    /// <summary>
    /// A colleague's account is created with an <b>e-mailed link</b> to choose her own password, rather than with a
    /// temporary password the administrator copies and passes on (<c>guided-first-days</c> C).
    ///
    /// <para><b>True for <see cref="DeploymentKind.HostedMultiTenant"/> alone</b>, for <see cref="AllowsPasswordResetByEmail"/>'s
    /// reason: a cabinet's own PC has no mailbox and no public address a link could point at, so there the temporary
    /// password stays exactly as it was. Off means <b>absent</b> — the two anonymous invitation routes and « Renvoyer
    /// l'e-mail » 404 before the mediator.</para>
    /// </summary>
    public bool InvitesStaffByLink { get; }

    /// <summary>
    /// The vendor's private back-office exists on this deployment — a second identity population, a second Kestrel
    /// listener and exactly one cross-cabinet read (<c>platform-console</c> FR-2).
    ///
    /// <para><b>True for <see cref="DeploymentKind.HostedMultiTenant"/> alone</b>, and the ✗ is its own reason
    /// rather than a default. <see cref="DeploymentKind.SelfHostedLan"/> serves <b>one</b> cabinet from a PC in that
    /// cabinet's own surgery: there is no portfolio to run, and the vendor is not on that network.</para>
    ///
    /// <para>⚠️ <b>This decides whether the console <i>may</i> exist; <c>Console:Port</c> decides whether it is
    /// bound.</b> Off means <b>absent</b> — no listener, no reachable route, 404 — never present-and-refusing
    /// (AC-1.8), the same shape <c>Hosting:TrustPort = 0</c> already has. Keeping the port out of the capability is
    /// what preserves this class's own invariant that no operator setting can flip one.</para>
    /// </summary>
    public bool ServesPlatformConsole { get; }

    /// <summary>
    /// A cabinet's right to <b>record new work</b> is a dated entitlement here: 30 free days, then read-only until
    /// the vendor records a payment (<c>clinic-subscription</c> FR-11, AC-7.1–7.3).
    ///
    /// <para><b>True only for <see cref="DeploymentKind.HostedMultiTenant"/></b> — the one topology we host, bill
    /// and can be owed money for. On <see cref="DeploymentKind.SelfHostedLan"/> the data is on the clinic's own PC
    /// and refusing writes would hold their patient records hostage on hardware we do not own.</para>
    ///
    /// <para>⚠️ <b>Decided by the kind and by nothing an operator can set</b> (AC-7.3), which is why it is a
    /// capability here rather than a <c>Subscription:Enabled</c> key. <c>TrialDays</c> and the prices <i>are</i>
    /// configuration and live on <c>ISubscriptionPolicy</c>/<c>ISubscriptionPricing</c>; the split is
    /// <see cref="PermitsOsPush"/>'s, and for the same reason — a flag config can flip is the
    /// <c>httpsConfigured</c> trap the class note above says every capability here avoids.</para>
    ///
    /// <para>Where this is false the entitlement still <i>exists</i> — created <b>open-ended</b>, so FR-13's « no
    /// cabinet without one » holds in both topologies while nothing can ever expire in one of them.</para>
    /// </summary>
    public bool RequiresSubscription { get; }

    /// <summary>
    /// The <b>application</b> backs its own database up — « Sauvegarder maintenant », the hourly
    /// <c>BackupJob</c>, the schedule on the clinic and the staleness alert. Where this is false, protecting the
    /// data is the <i>host's</i> job and the product says so rather than offering a button.
    ///
    /// <para><b>True for <see cref="DeploymentKind.SelfHostedLan"/> alone</b>, and the ✗ on the two hosted kinds is
    /// a decision with two independent reasons behind it, not a default.</para>
    ///
    /// <para><b>(1) There is a real backup there already, and it is better.</b> <c>deploy/docker-compose.prod.yml</c>
    /// runs a <c>backup</c> sidecar on <c>postgres:16-alpine</c> that dumps the database, archives the object store
    /// and pushes both <b>off-server</b> through rclone on a schedule. An in-app dump onto the same host is strictly
    /// weaker than what is already running.</para>
    ///
    /// <para><b>(2) On a shared database an in-app backup is a cross-tenant read.</b> <c>pg_dump</c> takes
    /// <c>--dbname</c> and has no tenant predicate — the whole point of <see cref="DeploymentKind.HostedMultiTenant"/>
    /// is that every cabinet's rows live in one database behind the query filters — so « Dr X clicks Sauvegarder »
    /// would dump <b>every other practice's patients</b>. Nothing today could exfiltrate it (there is no download
    /// endpoint, and the file lands on a disk only the operator can reach), which is exactly why this must be a
    /// capability rather than a comment: the day somebody adds « télécharger la sauvegarde » to that screen, the
    /// leak arrives with it.</para>
    ///
    /// <para>⚠️ <b>What a clinic can still do is unaffected</b>, and that distinction is the whole design: every
    /// <b>CSV export</b> and every PDF stays exactly as it was on all three kinds, because those are per-clinic
    /// reads that go through the tenant filter. « A cabinet can always take its own data out » is served by those,
    /// not by <c>pg_dump</c>.</para>
    ///
    /// <para>⚠️ <b>Derived from the kind, like every capability here.</b> There is deliberately no
    /// <c>Backup:Enabled</c> — a key able to flip this would let a hosted deployment be configured into offering
    /// one cabinet a dump of all the others.</para>
    /// </summary>
    public bool BacksUpItsOwnData { get; }

    /// <summary>
    /// The <b>vendor</b> buys this deployment's WhatsApp messaging capacity centrally and allocates each cabinet a
    /// monthly allowance of reminder messages (<c>vendor-whatsapp-messaging-quota</c> FR-9).
    ///
    /// <para><b>True only for <see cref="DeploymentKind.HostedMultiTenant"/></b>, and the ✗ is its own reason
    /// rather than a default. On <see cref="DeploymentKind.SelfHostedLan"/> the practice owns the machine, the
    /// Meta account and the bill: metering somebody else's WhatsApp spend from their own PC is not a service, and
    /// there is no vendor credit line behind it to meter.</para>
    ///
    /// <para>⚠️ <b>Derived from the kind and from nothing an operator can set</b> (FR-9), like every capability
    /// here. Whether the deployment's own <b>Meta credentials</b> are present is a separate question with a
    /// separate answer — it lives on <c>IVendorMessagingAvailability</c>, which is
    /// <see cref="PermitsOsPush"/>'s split and exists for the same reason: a <c>Messaging:*</c> key able to flip
    /// this would be the <c>httpsConfigured</c> trap the class note above says every capability avoids.</para>
    ///
    /// <para>Where this is false every surface of the feature is <b>absent</b> — no section, no notifications, no
    /// enforcement, no scheduled work, endpoints answering as though they do not exist — and the existing WhatsApp
    /// behaviour is byte-for-byte unchanged (EC-16).</para>
    /// </summary>
    public bool SellsVendorMessaging { get; }

    /// <summary>
    /// A clinic <b>administrator</b> must present a second factor to obtain a session, and must enrol one before
    /// they can obtain their first (<c>hosted-security-hardening</c> FR-1.1–FR-1.3).
    ///
    /// <para>⚠️ <b>False on every profile since <c>sign-in-without-authenticator</c></b> (owner, 2026-11-28): the code
    /// is optional — off by default, switched on in « Sécurité », kept by whoever already enrolled, droppable there.
    /// Forcing it on the hosted administrators lost cabinets at the QR step. The capability stays rather than being
    /// deleted so turning the requirement back on for one kind is a one-line, reviewed change.</para>
    ///
    /// <para><b><see cref="DeploymentKind.SelfHostedLan"/> ✗ — an administrator locked out with no vendor to call
    /// is worse than the threat.</b> That deployment is one practice's own PC on its own network: reaching the
    /// login form at all means standing in the surgery, and there is nobody to ring when the phone holding the
    /// authenticator is lost or replaced. The three ways back this feature ships all assume somebody else — a
    /// second administrator, or the vendor running a console verb — and on a single-dentist LAN install neither
    /// exists. AC-7 (« no practice is ever locked out of its own records by a control introduced here ») is
    /// therefore unsatisfiable there, which is what decides it.</para>
    ///
    /// <para>⚠️ <b>This is the requirement, not the capability to enrol.</b> A doctor or secretary on any
    /// deployment may enrol voluntarily from « Sécurité » — that surface is unconditional. What this decides is
    /// whether an <i>administrator</i> is refused a session without one, and consequently whether such an
    /// administrator is allowed to <i>disable</i> theirs: an unconditional refusal to disable would strand a
    /// voluntarily-enrolled admin on the two profiles this is ✗ for, which is a control with no way out.</para>
    /// </summary>
    public bool RequiresAdminSecondFactor { get; }

    /// <summary>Saves of a clinic paired with a PC de secours append to its change log, and <c>/api/relay/*</c> serves it.</summary>
    public bool PublishesChangeFeed { get; }

    /// <summary>This install is a PC de secours: it follows one cloud clinic and accepts staff writes only while it holds the lease.</summary>
    public bool MirrorsCloudClinic { get; }

    /// <summary>The recurring jobs that write clinic rows (appointment progress, rent, stock expiry, recovery points…) run here.</summary>
    public bool RunsClinicJobs { get; }

    /// <summary>The reminder outbox and OS push are sent from here; a mirror never sends what the cloud already sends.</summary>
    public bool DispatchesOutboxes { get; }

    /// <summary>
    /// The jobs a cut needs — the agenda's progress and the monthly dépenses — are registered on this PC de secours
    /// (<c>clinic-pc-copy</c> deviation 88). ⚠️ They act only while this PC holds the cabinet's saves:
    /// <c>IClinicWriteFence</c> refuses otherwise, and both jobs ask it per cabinet. What they write joins the cut's
    /// own log and goes back with the return.
    /// </summary>
    public bool RunsCutJobs { get; }

    /// <summary>The Data Protection key ring lives in a directory and must be encrypted with a configured certificate (FR-3.1).</summary>
    public bool ProtectsKeyRingWithCertificate { get; }

    /// <summary>The public demo: every request that would change stored data is refused with <c>demo_read_only</c>.</summary>
    public bool RefusesWrites { get; }

    /// <summary>The public demo: an anonymous visitor may open a short session as the demo dentist (<c>POST /api/auth/demo-session</c>).</summary>
    public bool IssuesDemoSessions { get; }

    /// <summary>
    /// The host's off-site copies are made by sidecars the application never calls — the nightly <c>backup</c>
    /// service and the WAL-G stream — and the API <b>watches their outcome</b>: it reads the status file the nightly
    /// run writes and PostgreSQL's archiver statistics, shows them on the vendor console and e-mails the console's
    /// accounts every morning one of them is not healthy (<c>server-loss-recovery</c> Part 3).
    ///
    /// <para><b>True for <see cref="DeploymentKind.HostedMultiTenant"/> alone.</b> It is the topology that runs
    /// those sidecars, and it is where a silent failure cost something: the nightly run aborted for 33 nights with
    /// its only record a <c>docker logs</c> line, so no copy of any patient file left the server in that time.
    /// <see cref="DeploymentKind.SelfHostedLan"/> ✗ because its backup is the in-app <c>BackupJob</c>
    /// (<see cref="BacksUpItsOwnData"/>), which already records every run and raises its own stale alert; there is
    /// no sidecar there to watch.</para>
    ///
    /// <para>⚠️ <b>Not <c>!BacksUpItsOwnData</c></b>, though it answers the same today: « the application does not
    /// back itself up » and « the application reads a sidecar's report » are two facts, and a topology with neither
    /// (a host backing up by its own means) would be told by the inverted flag to watch a file nobody writes.</para>
    /// </summary>
    public bool MonitorsSidecarBackups { get; }

    /// <summary>
    /// May this topology deliver OS push to <paramref name="platform"/> at all? (spec FR-10, AC-51/AC-52.)
    ///
    /// <para><b>Per-platform, not one boolean</b>, because a deployment with a Firebase project and no Apple key
    /// can push to half its devices — and that half-configured install is the likely one, not the exotic one.</para>
    ///
    /// <para>⚠️ <b>This is the <i>Kind</i> half only, and the split is the whole point.</b> Whether credentials are
    /// present is configuration, and answering that here would make this the first capability an operator setting
    /// can flip — exactly the <c>httpsConfigured</c> shape the class note above says every capability avoids. The
    /// <c>AND</c> lives in <c>IOsPushAvailability</c>, so <see cref="DeploymentKind.SelfHostedLan"/> stays ✗
    /// <i>whatever</i> is configured: it has no store-distributed app to register a device, and a clinic PC on a
    /// LAN has no egress guarantee to reach FCM or APNs with.</para>
    ///
    /// <para>A method rather than a property on purpose: the <c>bool</c> properties above are the capability
    /// matrix <c>DeploymentProfileTests</c> reflects over and asserts equal to the old <c>IsLocalMode</c> truth
    /// table, and this answer is <c>false</c> for Local — it belongs beside them, not among them.</para>
    /// </summary>
    public bool PermitsOsPush(DevicePlatform platform) => Kind switch
    {
        DeploymentKind.SelfHostedLan => false,
        DeploymentKind.HostedMultiTenant => true,
        // The cloud pushes to the cabinet's phones; a second sender would notify every event twice.
        DeploymentKind.ClinicRelay => false,
        // Nothing leaves a demo, and no visitor's phone is registered to it.
        DeploymentKind.PublicDemo => false,
        _ => throw new ArgumentOutOfRangeException(nameof(platform), Kind, "Unhandled deployment kind.")
    };

    /// <summary>
    /// Resolves the profile from configuration.
    ///
    /// <para><c>Deployment:Profile</c> names it explicitly, and <see cref="DeploymentKind.HostedMultiTenant"/>
    /// always must — <c>deploy/docker-compose.hosted.yml</c> sets it. When the key is <b>absent</b> the profile
    /// falls back to <see cref="DeploymentKind.SelfHostedLan"/>, but <b>only for <c>Auth:Mode = Local</c></b>,
    /// which is what a clinic's own PC has always run.</para>
    ///
    /// <para>⚠️ <b>Any other <c>Auth:Mode</c> with no profile named now throws</b>, where it used to resolve to
    /// <c>CloudBrowser</c>. That kind is retired, so the old fallback has no answer left — and inventing one
    /// would be the exact failure this key exists to prevent: the two surviving profiles disagree about local
    /// accounts, storage, the authorization fallback, subscriptions and the second factor, so guessing between
    /// them is not a default, it is a coin flip over a clinic's records. An operator who reaches this message is
    /// carrying a config written for a deployment kind that no longer exists, and the message says so.</para>
    /// </summary>
    public static DeploymentProfile Resolve(IConfiguration configuration)
    {
        var configured = configuration[ProfileKey];

        if (string.IsNullOrWhiteSpace(configured))
        {
            if (LocalAuthConfig.IsLocalMode(configuration))
            {
                return For(DeploymentKind.SelfHostedLan);
            }

            throw new InvalidOperationException(
                $"{ProfileKey} is not set and Auth:Mode is not 'Local', which used to resolve to the retired "
                + "CloudBrowser (Auth0) profile. Auth0 is no longer part of this product. Set "
                + $"{ProfileKey} to one of: " + string.Join(", ", Enum.GetNames<DeploymentKind>())
                + " — or set Auth:Mode=Local for a clinic's own LAN install.");
        }

        if (!Enum.TryParse<DeploymentKind>(configured.Trim(), ignoreCase: true, out var kind))
        {
            throw new InvalidOperationException(
                $"{ProfileKey} = '{configured}' is not a known deployment profile. Use one of: "
                + string.Join(", ", Enum.GetNames<DeploymentKind>())
                + ". (CloudBrowser was retired along with Auth0.)");
        }

        return For(kind);
    }

    /// <summary>
    /// The capability matrix. <b>The two pre-existing kinds reproduce today's <c>IsLocalMode</c> truth table
    /// exactly</b> — that is the contract that makes this refactor safe to land, and
    /// <c>DeploymentProfileTests</c> holds it.
    /// </summary>
    public static DeploymentProfile For(DeploymentKind kind) => kind switch
    {
        DeploymentKind.SelfHostedLan => new DeploymentProfile(
            kind,
            usesLocalAccounts: true,
            failClosedAuthz: true,
            enforcesTokenState: true,
            usesDiskStorage: true,
            selfHostsFrontDoor: true,
            selfSignsCertificate: true,
            runsAsWindowsService: true,
            defersMigrations: true,
            // False because the work is DEFERRED, not because the profile does not owe it: DeferredStartupService
            // runs the same backfills after the host has bound, so the SCM's start timeout is not spent on them.
            // ⚠️ THIS FLAG NAMES A CODE PATH, NOT A SET OF OBLIGATIONS, and reading it as the second is how two
            // backfills went missing here — the admin one for a release, then the Google-token one (a LAN clinic's
            // calendar push stopped silently). The note that used to sit here said the admin backfill was
            // deliberately absent, and it stayed after that was fixed, so the next reader was told a gap was
            // intentional when it was not. StartupBackfillCoverageTests compares the two paths' call sets, which
            // is the only thing that makes the sentence above true rather than aspirational.
            runsStartupBackfills: false,
            exposesTrustEndpoints: true,
            hasLocalDbTooling: true,
            exposesMetaOnboarding: false,
            allowsSelfRegistration: true,
            // One clinic per install too, so there is no clinic #2 for a public door to create; first-run
            // `setup` (loopback-gated, once) is how the one clinic comes into being.
            allowsPublicClinicSignup: false,
            // A PC in a surgery, with no SMTP credentials and often no internet: the capability would be
            // present-and-broken. The ways back here are an administrator's reset and `reset-admin-password` on
            // that same machine, and the login screen names them rather than offering a door that cannot open.
            allowsPasswordResetByEmail: false,
            invitesStaffByLink: false,
            // No portfolio to run — one cabinet per install — and the vendor is not on that surgery's network.
            servesPlatformConsole: false,
            // The data is on the practice's own PC. Refusing writes there would hold their patient records
            // hostage on hardware we neither own nor host.
            requiresSubscription: false,
            // One clinic per database on hardware nobody else administers: an in-app dump is the only backup
            // this topology can have, and it is the topology the whole feature was written for.
            backsUpItsOwnData: true,
            // The practice owns the machine, the Meta account and the bill. There is no vendor credit line here
            // to meter, and metering their own spend from their own PC is not a service.
            sellsVendorMessaging: false,
            // An admin locked out here has nobody to call: every way back this feature ships needs a second
            // admin or the vendor, and a single-dentist LAN install has neither.
            requiresAdminSecondFactor: false,
            publishesChangeFeed: false,
            mirrorsCloudClinic: false,
            runsClinicJobs: true,
            dispatchesOutboxes: true,
            runsCutJobs: false,
            // Machine-scoped DPAPI protects the ring on the clinic's own Windows box.
            protectsKeyRingWithCertificate: false,
            refusesWrites: false,
            issuesDemoSessions: false,
            // No sidecar to watch: the in-app BackupJob above records its own runs and raises its own alert.
            monitorsSidecarBackups: false),

        DeploymentKind.HostedMultiTenant => new DeploymentProfile(
            kind,
            usesLocalAccounts: true,
            failClosedAuthz: true,
            enforcesTokenState: true,
            usesDiskStorage: false,
            selfHostsFrontDoor: false,
            selfSignsCertificate: false,
            runsAsWindowsService: false,
            // Not a Windows service, so no SCM start timeout to stay inside — but the backfills are still owed.
            defersMigrations: false,
            runsStartupBackfills: true,
            exposesTrustEndpoints: false,
            hasLocalDbTooling: false,
            exposesMetaOnboarding: true,
            // The only capability where HostedMultiTenant differs from SelfHostedLan while sharing its login
            // provider: an operator provisions the clinic and its admin creates the staff (US-3).
            allowsSelfRegistration: false,
            // The one profile this door exists for: many clinics, our own accounts, and no operator standing by
            // to run `provision-clinic` for each arrival.
            allowsPublicClinicSignup: true,
            // Our own accounts, reached over the internet, with SMTP already configured for the signup
            // verification this profile alone sends — and the one topology where a locked-out sole administrator
            // has nobody in the building to ask.
            allowsPasswordResetByEmail: true,
            invitesStaffByLink: true,
            // The one topology with a portfolio to administer: many cabinets, one backend, one vendor behind it.
            servesPlatformConsole: true,
            // The only topology we host and bill: 30 free days, then read-only until a payment is recorded.
            requiresSubscription: true,
            // The `backup` sidecar already dumps this deployment off-server on a schedule — and one database
            // holds every cabinet, so an in-app `pg_dump` would hand one practice all the others.
            backsUpItsOwnData: false,
            // The one topology we host and bill, so the one where the vendor's own WhatsApp credit line is what
            // the cabinets' reminders are spent from.
            sellsVendorMessaging: true,
            // sign-in-without-authenticator (owner, 2026-11-28): the code is optional — off by default, switched on
            // in « Sécurité ». Forcing it lost cabinets at the QR step (2 of 12 self-serve trials).
            requiresAdminSecondFactor: false,
            // The one topology whose clinics can have a PC de secours to follow them.
            publishesChangeFeed: true,
            mirrorsCloudClinic: false,
            runsClinicJobs: true,
            dispatchesOutboxes: true,
            runsCutJobs: false,
            protectsKeyRingWithCertificate: true,
            refusesWrites: false,
            issuesDemoSessions: false,
            // The topology that runs the backup + pitr sidecars — and where their failure went unnoticed for 33
            // nights. The API reads their outcome and tells the vendor.
            monitorsSidecarBackups: true),

        // A cabinet PC built from the LAN server bundle, holding a copy of one cloud clinic (clinic-pc-copy).
        DeploymentKind.ClinicRelay => new DeploymentProfile(
            kind,
            usesLocalAccounts: true,
            failClosedAuthz: true,
            enforcesTokenState: true,
            usesDiskStorage: true,
            selfHostsFrontDoor: true,
            selfSignsCertificate: true,
            runsAsWindowsService: true,
            defersMigrations: true,
            runsStartupBackfills: false,
            exposesTrustEndpoints: true,
            hasLocalDbTooling: true,
            exposesMetaOnboarding: false,
            // Accounts are the cloud's (FR-11): a PC that minted its own would hand back users the cloud never made.
            allowsSelfRegistration: false,
            allowsPublicClinicSignup: false,
            allowsPasswordResetByEmail: false,
            invitesStaffByLink: false,
            servesPlatformConsole: false,
            // The mirrored entitlement still applies during a cut, capped at 7 days past its end (FR-4).
            requiresSubscription: true,
            // It IS the copy; the Windows app's weekly archive pull keeps running beside it (FR-12).
            backsUpItsOwnData: false,
            sellsVendorMessaging: false,
            // Same accounts as the cloud, so the same rule: optional.
            requiresAdminSecondFactor: false,
            publishesChangeFeed: false,
            mirrorsCloudClinic: true,
            // The cloud runs them; the PC runs only the cut's two, and only while it holds the lease (below).
            runsClinicJobs: false,
            dispatchesOutboxes: false,
            runsCutJobs: true,
            // A Windows service like the LAN server: DPAPI, no certificate.
            protectsKeyRingWithCertificate: false,
            refusesWrites: false,
            issuesDemoSessions: false,
            // No sidecar on a cabinet PC: the cloud's host runs them and the cloud's API watches them.
            monitorsSidecarBackups: false),

        // demo.apexa.tn: the hosted images, a fictional cabinet, anonymous visitors, nothing saved (demo-cabinet).
        DeploymentKind.PublicDemo => new DeploymentProfile(
            kind,
            usesLocalAccounts: true,
            failClosedAuthz: true,
            enforcesTokenState: true,
            // Hosted storage, in a bucket of its own.
            usesDiskStorage: false,
            selfHostsFrontDoor: false,
            selfSignsCertificate: false,
            runsAsWindowsService: false,
            // Deferred startup takes a pg_dump before migrating; the demo is rebuilt every night instead.
            defersMigrations: false,
            runsStartupBackfills: true,
            exposesTrustEndpoints: false,
            hasLocalDbTooling: false,
            exposesMetaOnboarding: false,
            allowsSelfRegistration: false,
            // Visitors create their own cabinet on app.apexa.tn, never here.
            allowsPublicClinicSignup: false,
            allowsPasswordResetByEmail: false,
            // Nobody is added to the demo cabinet: it refuses every write.
            invitesStaffByLink: false,
            servesPlatformConsole: false,
            requiresSubscription: false,
            // Nothing in it is worth keeping: the cabinet is rebuilt every night.
            backsUpItsOwnData: false,
            sellsVendorMessaging: false,
            // Every visitor is the demo dentist, and nobody holds an authenticator for her.
            requiresAdminSecondFactor: false,
            publishesChangeFeed: false,
            mirrorsCloudClinic: false,
            // The agenda must move with the clock (« En cours », « Séance passée ») or « today » looks frozen.
            runsClinicJobs: true,
            // No SMS, WhatsApp, e-mail or push ever leaves a demo.
            dispatchesOutboxes: false,
            runsCutJobs: false,
            protectsKeyRingWithCertificate: true,
            refusesWrites: true,
            issuesDemoSessions: true,
            // No backup or pitr sidecar runs beside the demo: it is rebuilt every night.
            monitorsSidecarBackups: false),

        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "Unhandled deployment kind.")
    };
}
