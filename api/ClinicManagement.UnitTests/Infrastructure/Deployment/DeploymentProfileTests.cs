using System.Reflection;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Infrastructure.Auth;
using ClinicManagement.Infrastructure.Deployment;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Deployment;

/// <summary>
/// The deployment profile and its capability matrix (multi-tenant-cloud, US-1 / Part A).
///
/// <para><b>The load-bearing test is <see cref="Both_pre_existing_kinds_reproduce_the_old_IsLocalMode_truth_table"/></b>
/// (R-2). ~30 branches moved from one boolean to twelve named capabilities, and the only thing that makes that
/// safe is that the two profiles which already shipped answer every question exactly as they did. It asserts
/// against <see cref="LocalAuthConfig.IsLocalMode"/> <i>itself</i> rather than against a retyped table of
/// expected values, so it cannot drift from the boolean it replaced.</para>
///
/// <para><b>Why the explicit matrix as well.</b> <c>HostedMultiTenant</c> has no old-boolean counterpart — every
/// one of its twelve answers is a new decision, and a decision with no assertion behind it is a comment.
/// <see cref="Every_capability_is_covered_by_the_matrix"/> reflects over the type so a capability added later
/// cannot quietly escape the table, which is the same derived-guard discipline
/// <c>RealtimeResourceResolverTests</c> and <c>verify-schema</c> follow.</para>
/// </summary>
public class DeploymentProfileTests
{
    private static IConfiguration Configuration(params (string Key, string? Value)[] settings) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build();

    /// <summary>
    /// The matrix, as data. Each entry is the capability's expected value per kind, in the order
    /// <c>SelfHostedLan</c>, <c>HostedMultiTenant</c>, <c>ClinicRelay</c>, <c>PublicDemo</c>.
    /// </summary>
    private static readonly Dictionary<string, (bool SelfHostedLan, bool HostedMultiTenant, bool ClinicRelay, bool PublicDemo)>
        ExpectedMatrix = new()
        {
            [nameof(DeploymentProfile.UsesLocalAccounts)] = (true, true, true, true),
            [nameof(DeploymentProfile.FailClosedAuthz)] = (true, true, true, true),
            [nameof(DeploymentProfile.EnforcesTokenState)] = (true, true, true, true),
            [nameof(DeploymentProfile.UsesDiskStorage)] = (true, false, true, false),
            [nameof(DeploymentProfile.SelfHostsFrontDoor)] = (true, false, true, false),
            [nameof(DeploymentProfile.SelfSignsCertificate)] = (true, false, true, false),
            [nameof(DeploymentProfile.RunsAsWindowsService)] = (true, false, true, false),
            [nameof(DeploymentProfile.DefersMigrations)] = (true, false, true, false),
            [nameof(DeploymentProfile.RunsStartupBackfills)] = (false, true, false, true),
            [nameof(DeploymentProfile.ExposesTrustEndpoints)] = (true, false, true, false),
            [nameof(DeploymentProfile.HasLocalDbTooling)] = (true, false, true, false),
            [nameof(DeploymentProfile.ExposesMetaOnboarding)] = (false, true, false, false),
            // US-3. ⚠️ The one capability where HostedMultiTenant parts company with SelfHostedLan while sharing
            // its login provider — so it is also the one the old `UsesLocalAccounts` guard on `register` got
            // wrong. R-2 still holds: the two shipped kinds answer exactly as IsLocalMode did.
            [nameof(DeploymentProfile.AllowsSelfRegistration)] = (true, false, false, false),
            // US-4, added by the multi-tenant-cloud author in parallel with Part 6. The row is here because
            // `DeploymentProfile.cs` could not be staged without their capability (their addition and Part 6's
            // `PermitsOsPush` land in one diff hunk), and a capability with no row fails the drift guard below.
            // The three values are read off `For(kind)` itself, not chosen here.
            // clinic-self-signup. The first capability true of HostedMultiTenant ALONE, which is what forced the
            // `hostedOnlyCapabilities` set in the R-2 test below — see the comment there.
            [nameof(DeploymentProfile.AllowsPublicClinicSignup)] = (false, true, false, false),
            // platform-console. The SECOND capability true of HostedMultiTenant alone, so it joins the
            // `hostedOnlyCapabilities` set below for the same reason AllowsPublicClinicSignup did.
            [nameof(DeploymentProfile.ServesPlatformConsole)] = (false, true, false, false),
            // Self-service password reset. Hosted-only: SelfHostedLan owns its accounts but is a surgery PC
            // with no SMTP credentials, so the capability would be present-and-broken. It joins
            // `hostedOnlyCapabilities` below for AllowsPublicClinicSignup's reason.
            [nameof(DeploymentProfile.AllowsPasswordResetByEmail)] = (false, true, false, false),
            // guided-first-days C: an e-mailed first-password link needs a mailbox and a public address — the
            // password reset's reason, so the same column.
            [nameof(DeploymentProfile.InvitesStaffByLink)] = (false, true, false, false),
            // clinic-subscription AC-7.1–7.3. The THIRD hosted-only capability: the two other kinds are ✗ for
            // their own reasons (the clinic's own disk; a topology that predates the arrangement), not by default.
            [nameof(DeploymentProfile.RequiresSubscription)] = (false, true, true, false),
            // Backup ownership. ⚠️ NOT a hosted-only capability and NOT inverted — it answers exactly as
            // `IsLocalMode` did, which is why it needs no entry in either set in the R-2 test below: the
            // application backs itself up on a clinic's own PC and nowhere else. Both ✗ are decisions with
            // reasons (an off-server sidecar already runs there, and one database holds every cabinet, so an
            // in-app `pg_dump` would be a cross-tenant read) — see the capability's own doc comment.
            [nameof(DeploymentProfile.BacksUpItsOwnData)] = (true, false, false, false),
            // vendor-whatsapp-messaging-quota FR-9. The FOURTH hosted-only capability, so it joins the
            // `hostedOnlyCapabilities` set below for the same reason the three before it did.
            [nameof(DeploymentProfile.SellsVendorMessaging)] = (false, true, false, false),
            // hosted-security-hardening FR-1.1. The FIFTH hosted-only capability, so it joins the
            // `hostedOnlyCapabilities` set below. Both ✗ are decisions: a LAN admin locked out has nobody to
            // call (AC-7 is unsatisfiable there).
            // sign-in-without-authenticator: the code is optional on every kind.
            [nameof(DeploymentProfile.RequiresAdminSecondFactor)] = (false, false, false, false),
            // clinic-pc-copy: the hosted side publishes the change log, the PC de secours follows it.
            [nameof(DeploymentProfile.PublishesChangeFeed)] = (false, true, false, false),
            [nameof(DeploymentProfile.MirrorsCloudClinic)] = (false, false, true, false),
            // A mirror runs neither the clinic jobs nor the outboxes: the cloud already does, once.
            [nameof(DeploymentProfile.RunsClinicJobs)] = (true, true, false, true),
            [nameof(DeploymentProfile.DispatchesOutboxes)] = (true, true, false, false),
            // Deviation 88: the PC de secours runs the cut's two jobs, gated by the write fence.
            [nameof(DeploymentProfile.RunsCutJobs)] = (false, false, true, false),
            // demo-cabinet: the hosted kinds keep their ring in a directory and encrypt it with a certificate.
            [nameof(DeploymentProfile.ProtectsKeyRingWithCertificate)] = (false, true, false, true),
            // demo-cabinet: the two capabilities the public demo alone holds.
            [nameof(DeploymentProfile.RefusesWrites)] = (false, false, false, true),
            [nameof(DeploymentProfile.IssuesDemoSessions)] = (false, false, false, true),
            // server-loss-recovery Part 3: the topology whose backup sidecars the API watches. ✗ on the LAN
            // because its in-app BackupJob already records and alerts; ✗ on a PC de secours, which runs none.
            [nameof(DeploymentProfile.MonitorsSidecarBackups)] = (false, true, false, false)
        };

    private static IEnumerable<PropertyInfo> Capabilities() =>
        typeof(DeploymentProfile)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.PropertyType == typeof(bool));

    private static bool Read(DeploymentProfile profile, string capability) =>
        (bool)typeof(DeploymentProfile).GetProperty(capability)!.GetValue(profile)!;

    // ---- R-2: the two shipped profiles are byte-identical ------------------------------------------

    /// <summary>
    /// [R-2] Every capability of the two pre-existing kinds equals what <c>IsLocalMode</c> answered — directly
    /// for the ten questions that were true in Local, negated for the two that were true in Cloud. Asserting
    /// against the live boolean is the point: a table of expected values here would be a second copy of the
    /// answer and could agree with a mistake.
    /// </summary>
    /// <remarks>
    /// ⚠️ This was a <c>[Theory]</c> over <c>"Local"</c> and <c>"Cloud"</c> — the two kinds that predated
    /// <c>HostedMultiTenant</c>. The Cloud half asserted that <c>CloudBrowser</c> answered every capability as
    /// the old <c>IsLocalMode</c> boolean's negation, and it is gone because the kind is: with Auth0 retired,
    /// <c>Auth:Mode = Cloud</c> no longer resolves to anything. What survives is the half that still has a
    /// subject, kept rather than deleted because <c>LocalAuthConfig.IsLocalMode</c> is still the derivation an
    /// absent <c>Deployment:Profile</c> uses, so « the LAN profile answers exactly as that boolean did » remains
    /// a real statement about live code.
    /// </remarks>
    [Theory]
    [InlineData("Local")]
    public void Both_pre_existing_kinds_reproduce_the_old_IsLocalMode_truth_table(string authMode)
    {
        var configuration = Configuration(("Auth:Mode", authMode));
        var wasLocal = LocalAuthConfig.IsLocalMode(configuration);
        var profile = DeploymentProfile.Resolve(configuration);

        // The two capabilities that answered the other way round: a hosted deployment owes the startup
        // backfills and can reach Meta's onboarding, and neither is true of a clinic's own PC.
        var invertedCapabilities = new[]
        {
            nameof(DeploymentProfile.RunsStartupBackfills),
            nameof(DeploymentProfile.ExposesMetaOnboarding)
        };

        // ⚠️ Capabilities true of `HostedMultiTenant` and of **neither** shipped kind. They are `false` here
        // whatever `wasLocal` says, so they are neither `wasLocal` nor its negation and the loop below cannot
        // express them.
        //
        // This is *more* faithful to R-2 rather than a dodge of it. R-2 is « both shipped profiles behave exactly
        // as before », and a capability the third kind alone holds is precisely a capability that changes neither
        // of them — asserting `false` for both is the strongest statement available, and it is exactly what the
        // contract asks. The alternative (giving one of the shipped kinds a value so the old shape still fits)
        // would be changing a profile to satisfy a test.
        var hostedOnlyCapabilities = new[]
        {
            nameof(DeploymentProfile.AllowsPublicClinicSignup),
            nameof(DeploymentProfile.AllowsPasswordResetByEmail),
            nameof(DeploymentProfile.InvitesStaffByLink),
            nameof(DeploymentProfile.ServesPlatformConsole),
            nameof(DeploymentProfile.RequiresSubscription),
            nameof(DeploymentProfile.SellsVendorMessaging),
            // False on every kind since sign-in-without-authenticator (the code is optional), so false here too.
            nameof(DeploymentProfile.RequiresAdminSecondFactor),
            // clinic-pc-copy: false on the LAN server too — one is the hosted side's, the other the PC de secours's.
            nameof(DeploymentProfile.PublishesChangeFeed),
            nameof(DeploymentProfile.MirrorsCloudClinic),
            nameof(DeploymentProfile.RunsCutJobs),
            // demo-cabinet: false on the LAN server — DPAPI protects its ring, and it is never the demo.
            nameof(DeploymentProfile.ProtectsKeyRingWithCertificate),
            nameof(DeploymentProfile.RefusesWrites),
            nameof(DeploymentProfile.IssuesDemoSessions),
            nameof(DeploymentProfile.MonitorsSidecarBackups)
        };

        foreach (var capability in Capabilities())
        {
            if (hostedOnlyCapabilities.Contains(capability.Name))
            {
                Assert.False(Read(profile, capability.Name));
                continue;
            }

            var expected = invertedCapabilities.Contains(capability.Name) ? !wasLocal : wasLocal;

            Assert.Equal(expected, Read(profile, capability.Name));
        }
    }

    [Theory]
    [InlineData("Local", DeploymentKind.SelfHostedLan)]
    [InlineData("local", DeploymentKind.SelfHostedLan)]
    public void An_absent_profile_key_derives_the_kind_from_Auth_Mode(string? authMode, DeploymentKind expected)
    {
        var profile = DeploymentProfile.Resolve(Configuration(("Auth:Mode", authMode)));

        Assert.Equal(expected, profile.Kind);
    }

    /// <summary>
    /// ⚠️ The other half of that derivation used to answer <c>CloudBrowser</c> — for <c>Auth:Mode = Cloud</c>,
    /// for an empty value and for an absent one. That kind is retired with Auth0, so there is no longer a
    /// second answer to fall back TO, and the two surviving profiles disagree about local accounts, storage,
    /// the authorization fallback, subscriptions and the second factor. Guessing between them is not a default,
    /// it is a coin flip over a clinic's records — so it throws, and the message says the kind is gone.
    /// </summary>
    [Theory]
    [InlineData("Cloud")]
    [InlineData("")]
    [InlineData(null)]
    public void An_absent_profile_key_with_a_non_local_auth_mode_refuses_rather_than_guessing(string? authMode)
    {
        var ex = Assert.Throws<InvalidOperationException>(
            () => DeploymentProfile.Resolve(Configuration(("Auth:Mode", authMode))));

        Assert.Contains(DeploymentProfile.ProfileKey, ex.Message);
    }

    // ---- The matrix, including the kind that is new ------------------------------------------------

    [Theory]
    [InlineData(DeploymentKind.SelfHostedLan)]
    [InlineData(DeploymentKind.HostedMultiTenant)]
    [InlineData(DeploymentKind.ClinicRelay)]
    [InlineData(DeploymentKind.PublicDemo)]
    public void Each_kind_answers_every_capability_as_the_matrix_says(DeploymentKind kind)
    {
        var profile = DeploymentProfile.For(kind);

        Assert.Equal(kind, profile.Kind);

        foreach (var (capability, expected) in ExpectedMatrix)
        {
            var wanted = kind switch
            {
                DeploymentKind.SelfHostedLan => expected.SelfHostedLan,
                DeploymentKind.HostedMultiTenant => expected.HostedMultiTenant,
                DeploymentKind.ClinicRelay => expected.ClinicRelay,
                DeploymentKind.PublicDemo => expected.PublicDemo,
                _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null)
            };

            Assert.Equal(wanted, Read(profile, capability));
        }
    }

    /// <summary>
    /// [clinic-pc-copy] Every member of the enum resolves a profile and a push answer: a fourth kind with no arm
    /// would otherwise reach production through a <c>_ =&gt; throw</c> at startup, not through this suite.
    /// </summary>
    [Fact]
    public void Every_kind_resolves_a_profile_and_answers_every_question()
    {
        var kinds = Enum.GetValues<DeploymentKind>();

        Assert.True(kinds.Length >= 3);
        foreach (var kind in kinds)
        {
            var profile = DeploymentProfile.Resolve(Configuration((DeploymentProfile.ProfileKey, kind.ToString())));

            Assert.Equal(kind, profile.Kind);
            foreach (var platform in Enum.GetValues<DevicePlatform>())
            {
                _ = profile.PermitsOsPush(platform);
            }
        }
    }

    /// <summary>
    /// A drift guard on the matrix above: a capability added to <see cref="DeploymentProfile"/> without a row
    /// here would otherwise be shipped with nothing asserting its three answers.
    /// </summary>
    [Fact]
    public void Every_capability_is_covered_by_the_matrix()
    {
        var declared = Capabilities().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal);

        Assert.Equal(
            ExpectedMatrix.Keys.OrderBy(n => n, StringComparer.Ordinal),
            declared);
    }

    // ---- Resolving the explicit key ---------------------------------------------------------------

    [Theory]
    [InlineData("SelfHostedLan", DeploymentKind.SelfHostedLan)]
    [InlineData("HostedMultiTenant", DeploymentKind.HostedMultiTenant)]
    [InlineData("hostedmultitenant", DeploymentKind.HostedMultiTenant)]
    [InlineData("  HostedMultiTenant  ", DeploymentKind.HostedMultiTenant)]
    [InlineData("ClinicRelay", DeploymentKind.ClinicRelay)]
    [InlineData("PublicDemo", DeploymentKind.PublicDemo)]
    public void An_explicit_profile_key_wins(string configured, DeploymentKind expected)
    {
        // Auth:Mode says the opposite on purpose: the explicit key is the authority once it is present.
        var profile = DeploymentProfile.Resolve(Configuration(
            (DeploymentProfile.ProfileKey, configured),
            ("Auth:Mode", "Cloud")));

        Assert.Equal(expected, profile.Kind);
    }

    [Fact]
    public void The_hosted_profile_keeps_local_accounts_without_any_of_the_local_hosting_machinery()
    {
        var profile = DeploymentProfile.Resolve(Configuration(
            (DeploymentProfile.ProfileKey, nameof(DeploymentKind.HostedMultiTenant))));

        // « the second deployment's infrastructure with the first's authentication » — the whole plan in one line.
        Assert.True(profile.UsesLocalAccounts);
        Assert.True(profile.FailClosedAuthz);
        Assert.True(profile.EnforcesTokenState);
        Assert.False(profile.SelfHostsFrontDoor);
        Assert.False(profile.SelfSignsCertificate);
        Assert.False(profile.RunsAsWindowsService);
        Assert.False(profile.UsesDiskStorage);
    }

    // ---- Per-platform OS push (mobile-native-shells Part 6) ---------------------------------------

    /// <summary>
    /// [FR-10] The Kind half of the push capability, per platform and per kind.
    ///
    /// <para>It is a <b>method</b> rather than a <c>bool</c> property, so it is deliberately outside
    /// <see cref="ExpectedMatrix"/> and outside the R-2 truth-table test above — and it has to be: its answer is
    /// <c>false</c> for <c>SelfHostedLan</c>, where <c>IsLocalMode</c> was <c>true</c>, so a property would have
    /// broken that assertion on arrival. This theory is its matrix.</para>
    /// </summary>
    [Theory]
    [InlineData(DeploymentKind.SelfHostedLan, DevicePlatform.Android, false)]
    [InlineData(DeploymentKind.SelfHostedLan, DevicePlatform.Ios, false)]
    [InlineData(DeploymentKind.HostedMultiTenant, DevicePlatform.Android, true)]
    [InlineData(DeploymentKind.HostedMultiTenant, DevicePlatform.Ios, true)]
    [InlineData(DeploymentKind.ClinicRelay, DevicePlatform.Android, false)]
    [InlineData(DeploymentKind.ClinicRelay, DevicePlatform.Ios, false)]
    [InlineData(DeploymentKind.PublicDemo, DevicePlatform.Android, false)]
    [InlineData(DeploymentKind.PublicDemo, DevicePlatform.Ios, false)]
    public void Each_kind_answers_whether_it_permits_os_push_per_platform(
        DeploymentKind kind, DevicePlatform platform, bool expected)
    {
        Assert.Equal(expected, DeploymentProfile.For(kind).PermitsOsPush(platform));
    }

    /// <summary>
    /// [R-4] The boundary the whole split exists to protect: <c>SelfHostedLan</c> stays ✗ <b>whatever</b> an
    /// operator configures.
    ///
    /// <para>This is <c>LEARNINGS :45</c>'s <c>httpsConfigured</c> trap — a value derived from configuration that
    /// merely <i>correlated</i> with the mode, and so silently changed the other mode's behaviour once it was set.
    /// Push credentials are the first thing this product configures that a capability could have been tempted to
    /// read, so the credentials half lives in <c>IOsPushAvailability</c> and this method never sees it. Asserted by
    /// resolving a profile with the keys <b>present</b> and checking the answer has not moved.</para>
    /// </summary>
    [Fact]
    public void A_self_hosted_lan_install_permits_no_push_however_it_is_configured()
    {
        var profile = DeploymentProfile.Resolve(Configuration(
            (DeploymentProfile.ProfileKey, nameof(DeploymentKind.SelfHostedLan)),
            ("Push:Fcm:ProjectId", "clinic-push"),
            ("Push:Fcm:ServiceAccountKey", "a-real-looking-key"),
            ("Push:Apns:BundleId", "tn.cabinet.clinic"),
            ("Push:Apns:PrivateKey", "a-real-looking-key")));

        Assert.False(profile.PermitsOsPush(DevicePlatform.Android));
        Assert.False(profile.PermitsOsPush(DevicePlatform.Ios));
    }

    // ---- Vendor-purchased messaging (vendor-whatsapp-messaging-quota Part 0) -----------------------

    /// <summary>
    /// [FR-9] The same boundary as the push test above, for the 18th capability: no <c>Messaging:*</c> or
    /// <c>Meta:*</c> key moves the answer on the two kinds that do not sell messaging.
    ///
    /// <para>Asserted by resolving each profile with every relevant key <b>present and plausible</b> — a value that
    /// would be tempting to read. The credentials half deliberately lives on
    /// <c>IVendorMessagingAvailability</c> instead, so this method never sees it.</para>
    /// </summary>
    [Theory]
    [InlineData(nameof(DeploymentKind.SelfHostedLan))]
    [InlineData(nameof(DeploymentKind.ClinicRelay))]
    [InlineData(nameof(DeploymentKind.PublicDemo))]
    public void A_deployment_that_does_not_sell_messaging_still_does_not_however_it_is_configured(string kind)
    {
        var profile = DeploymentProfile.Resolve(Configuration(
            (DeploymentProfile.ProfileKey, kind),
            ("Messaging:DefaultMessagesPerMonth", "500"),
            ("Messaging:ContactEmail", "forfaits@example.tn"),
            ("Messaging:ContactPhone", "+216 71 000 000"),
            ("Meta:AppId", "an-app-id"),
            ("Meta:AppSecret", "a-real-looking-secret")));

        Assert.False(profile.SellsVendorMessaging);
    }

    /// <summary>
    /// An unrecognised value throws instead of falling back. Falling back would hand a hosted deployment Auth0
    /// login and no local accounts — silently, on a typo — which is the failure this key exists to prevent.
    /// </summary>
    [Theory]
    [InlineData("Hosted")]
    [InlineData("SelfHosted")]
    [InlineData("hosted-multi-tenant")]
    public void An_unrecognised_profile_key_fails_loud(string configured)
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            DeploymentProfile.Resolve(Configuration((DeploymentProfile.ProfileKey, configured))));

        Assert.Contains(DeploymentProfile.ProfileKey, exception.Message);
        // The message must name the valid values — an operator reading it should not need this source file.
        Assert.Contains(nameof(DeploymentKind.HostedMultiTenant), exception.Message);
    }
}
