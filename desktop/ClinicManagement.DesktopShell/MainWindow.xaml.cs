using System;
using System.Windows;
using System.Windows.Input;
using ClinicManagement.DesktopShell.Camera;
using Microsoft.Web.WebView2.Core;

namespace ClinicManagement.DesktopShell;

/// <summary>
/// The thin WebView2 client shell. It stores the clinic server address once (AC-2.2), lets the user
/// change it later without reinstalling (AC-2.3), navigates to the Kestrel HTTPS front door
/// (plan Decision #2 — never the internal Next web port), and renders a friendly, recoverable screen
/// when the server is unreachable instead of a blank page or raw browser error (AC-2.4).
/// </summary>
public partial class MainWindow : Window
{
    private ServerConfig _config = new();
    private bool _coreReady;

    /// <summary>
    /// The navigation we cancelled ourselves to hand it to Windows or to the browser.
    ///
    /// <para>⚠️ A cancelled navigation still raises <c>NavigationCompleted</c>, with <c>IsSuccess == false</c>.
    /// Without this it is the unreachable panel all over again — the very thing
    /// <see cref="ExternalNavigation"/> was added to stop.</para>
    /// </summary>
    private ulong? _cancelledNavigationId;

    /// <summary>
    /// The clinic app's own document navigation — the only one whose failure means « the server cannot be
    /// reached ».
    ///
    /// <para>⚠️ <c>CoreWebView2NavigationCompletedEventArgs</c> carries <b>no URI</b>, only a navigation id, so
    /// which navigation failed can only be known by remembering it from <c>NavigationStarting</c>. That absence
    /// is precisely how the handler came to blame <c>_config.BaseUrl</c> for every failure, including the ones
    /// that never addressed it.</para>
    /// </summary>
    private ulong? _clinicDocumentNavigationId;

    /// <summary>
    /// Set when the navigation in flight turned out to be a download.
    ///
    /// <para>⚠️ <b>A download is reported as a FAILED navigation</b> — WebView2 raises <c>DownloadStarting</c>
    /// and then completes the navigation with <c>IsSuccess == false</c> and
    /// <c>WebErrorStatus.ConnectionAborted</c>, the same status a dead server produces, for a request that went
    /// to the clinic's own origin and succeeded. Exporting a CSV, saving an ordonnance PDF or pulling a
    /// patient's radiograph would each have shown « Impossible de joindre le serveur du cabinet ». A single flag
    /// is enough because it is read on the UI thread, in the completion that follows the download that set
    /// it.</para>
    /// </summary>
    private bool _navigationBecameDownload;

    /// <summary>The newest release the server knows of — what a dismissal is remembered against.</summary>
    private string _latestKnownVersion = string.Empty;

    /// <summary>
    /// The update that is downloaded and waiting, or <c>null</c>. Held because applying it is a separate act the
    /// user asks for — see <c>ShellUpdater.ApplyAndRestart</c>.
    /// </summary>
    private Velopack.UpdateInfo? _stagedUpdate;

    /// <summary>
    /// Guards the update path against re-entry — a timer tick landing on a download already in progress, or a
    /// second press of the wall's button.
    ///
    /// <para>⚠️ There is deliberately no download URL and no expected hash held here any more. Velopack derives
    /// the feed from the server address the shell is already using and verifies each package's checksum itself,
    /// so a URL and a digest carried alongside would be a second authority over facts it already owns — and the
    /// kind that goes stale silently.</para>
    /// </summary>
    private bool _updateInProgress;

    /// <summary>
    /// The version whose notice the user hid. Per version rather than a bare bool, so dismissing today's notice
    /// does not silently suppress the next release's — and deliberately not persisted: a reminder once per
    /// session is the point.
    /// </summary>
    private string _noticeDismissedForVersion = string.Empty;

    /// <summary>The camera import (camera-photo-import, since 1.8): its messages, its watcher, its notices.</summary>
    private readonly CameraBridge _camera;

    public MainWindow()
    {
        InitializeComponent();
        FitToWorkArea();
        _camera = new CameraBridge(
            this, () => _coreReady ? WebView.CoreWebView2 : null, IsClinicPage, DeliverRelayResultAsync);
        Closed += (_, _) => _camera.Dispose();
        ShellNotifications.Listen(OpenStaffChatFromNotification, _camera.OpenFromNotification);
    }

    /// <summary>
    /// Size and place the window inside the primary monitor's work area, before it is ever shown.
    ///
    /// <para>⚠️ The XAML asks for 1280×820 and used to ask for <c>CenterScreen</c>, which centres that size on the
    /// screen <b>whether or not it fits</b>. On a 1366×768 laptop at 150% scaling the work area is ~910×470 DIP, so
    /// centring gave <c>Top = -175</c>: the title bar — and with it the close, agrandir and réduire buttons — sat
    /// above the top of the screen. The window could not be closed, moved or resized by mouse, and a clinic that
    /// had just installed the client was locked into that one view. Clamping the size first and the position
    /// second is what guarantees the caption lands on screen.</para>
    ///
    /// <para>The minimums are clamped too: a <c>MinHeight</c> larger than the work area would re-impose the very
    /// size the clamp above just removed, and WPF applies it silently.</para>
    /// </summary>
    private void FitToWorkArea()
    {
        // The arithmetic lives in `WindowPlacement` so it can be asserted without a window — see that type's note.
        // Reading `SystemParameters.WorkArea` is all this method keeps, and all six values come from one answer so
        // the tested result and the assigned one cannot drift apart.
        if (WindowPlacement.Fit(Width, Height, MinWidth, MinHeight, SystemParameters.WorkArea) is not { } placement)
        {
            return;
        }

        MinWidth = placement.MinWidth;
        MinHeight = placement.MinHeight;
        Width = placement.Width;
        Height = placement.Height;
        Left = placement.Left;
        Top = placement.Top;
    }

    /// <summary>
    /// The earliest point at which the window has an HWND, which the DWM chrome attributes need.
    ///
    /// <para>
    /// Windows' own preference is the starting theme and the *only* time it is consulted: no page has loaded, so
    /// there is no web app to ask. From the first navigation on, <see cref="ApplyReportedTheme"/> takes over.
    /// Doing this before <c>Loaded</c> is what keeps a dark-mode PC from flashing a white caption on launch.
    /// </para>
    /// </summary>
    private void Window_SourceInitialized(object? sender, EventArgs e)
    {
        WindowTheme.Apply(this, WindowTheme.ResolveOsPreference());
        WindowTheme.Reapply(this);
    }

    private async void Window_Loaded(object sender, RoutedEventArgs e)
    {
        _config = ServerConfigStore.Load();

        if (!await EnsureWebViewAsync())
        {
            return; // WebView2 runtime missing — the unreachable screen already explains it.
        }

        if (_config.IsConfigured)
        {
            NavigateToServer();
        }
        else
        {
            ShowModeChoice();
        }
    }

    /// <summary>Initialises the WebView2 core once. Surfaces a friendly screen if the runtime is missing.</summary>
    private async System.Threading.Tasks.Task<bool> EnsureWebViewAsync()
    {
        if (_coreReady)
        {
            return true;
        }

        try
        {
            // WebView2's DEFAULT user-data folder is created next to the .exe. For an installed app that
            // lives under %ProgramFiles%, a standard (non-admin) user can't write there, so
            // EnsureCoreWebView2Async() fails with E_ACCESSDENIED (0x80070005). Point it at a per-user
            // writable folder instead so the shell works for any user without elevation.
            var userDataFolder = System.IO.Path.Combine(
                ShellProfile.Local,
                "ClinicManagement", "WebView2");
            System.IO.Directory.CreateDirectory(userDataFolder);

            // The chat's tone must ring after a restart, before anybody has pressed anything (staff-chat R-9).
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            var env = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null, userDataFolder: userDataFolder, options: options);
            await WebView.EnsureCoreWebView2Async(env);

            WebView.CoreWebView2.WebMessageReceived += WebView_WebMessageReceived;
            WebView.CoreWebView2.ContextMenuRequested += WebView_ContextMenuRequested;
            // Anything that is not a page of this clinic's server leaves the WebView — the rule both mobile
            // shells have had since Part 4 and this one never got. See `ExternalNavigation`.
            WebView.CoreWebView2.NavigationStarting += WebView_NavigationStarting;
            WebView.CoreWebView2.NewWindowRequested += WebView_NewWindowRequested;
            WebView.CoreWebView2.DownloadStarting += WebView_DownloadStarting;
            // « Dicter » in the fiche de soins (features/seance-dictation): the microphone, for the clinic's own pages only.
            WebView.CoreWebView2.PermissionRequested += WebView_PermissionRequested;
            // clinic-pc-copy Part 3: the PC de secours's self-signed certificate, accepted by its fingerprint only.
            WebView.CoreWebView2.ServerCertificateErrorDetected += WebView_ServerCertificateErrorDetected;
            await WebView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(ThemeReporterScript);
            // The shell's first bridge (clinic-file-vault). Injected here rather than composed into the theme
            // script: they answer to different things, and a page that breaks one must keep the other.
            await WebView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                VaultBridge.Script(ClientRequirements.InstalledVersion));

            _coreReady = true;
            return true;
        }
        catch (Exception ex)
        {
            ShowUnreachable(
                "Le composant « Microsoft Edge WebView2 Runtime » n'a pas pu démarrer. " +
                "Vérifiez qu'il est installé sur ce poste.\n\n" + ex.Message);
            return false;
        }
    }

    private async void NavigateToServer()
    {
        if (!_config.IsConfigured)
        {
            ShowServerConfig();
            return;
        }

        ShowConnecting();

        // An address typed with no port does not yet name a server: 5001 is a clinic's own PC and 443 is a hosted
        // deployment, and only the server can say which this is. Resolved once and persisted, so this costs a
        // probe the first time an address is used and nothing on every launch after it.
        if (!_config.PortIsExplicit)
        {
            var resolved = await ServerProbe.ResolveAsync(_config);
            if (!_coreReady)
            {
                return; // The window closed while probing.
            }

            _config = resolved;
            ServerConfigStore.Save(_config);
            ShowConnecting(); // Re-render: the target line was showing the unresolved port.
        }

        // What this server requires of a client, read natively BEFORE the app is loaded — the desktop twin of the
        // mobile shells' launch probe. Until this existed the WPF shell was outside the version floor entirely:
        // it sends no X-Client-Version through a bridge it does not have, and the middleware reads a missing
        // header as "a browser, accept it".
        var requirements = await ClientRequirements.FetchAsync(_config.BaseUrl);
        if (!_coreReady)
        {
            return; // The window closed while probing.
        }

        // Null means the server said nothing readable — offline, an older server with no such route, a malformed
        // body. That must mean "no floor", never "refuse": a shell that will not start because a probe failed is
        // worse than anything it could prevent.
        if (requirements is not null)
        {

            if (ClientRequirements.IsOlderThan(ClientRequirements.InstalledVersion, requirements.MinimumShellVersion))
            {
                // Below the floor: every /api call would be refused with 426, so loading the app would show a
                // clinic a screen where nothing works. Refuse here instead, with somewhere to go.
                ShowUpdateRequired(requirements.MinimumShellVersion);
                return;
            }

            ShowUpdateNoticeIfNewer(requirements.CurrentShellVersion);
        }

        RefreshRelayOffer();

        // Navigate() (rather than setting Source) forces a fresh request even when the URL is unchanged,
        // so "Réessayer" and "Recharger" actually re-attempt the connection.
        WebView.CoreWebView2.Navigate(_config.BaseUrl);
    }

    /// <summary>
    /// A newer build exists but this one still works, so this is a strip and not a wall. Dismissal is remembered
    /// per version: hiding it must not hide the *next* release too.
    /// </summary>
    private void ShowUpdateNoticeIfNewer(string currentShellVersion)
    {
        var installed = ClientRequirements.InstalledVersion;
        _latestKnownVersion = currentShellVersion;
        if (!ClientRequirements.IsOlderThan(installed, currentShellVersion)
            || string.Equals(_noticeDismissedForVersion, currentShellVersion, StringComparison.Ordinal))
        {
            UpdateNoticeBar.Visibility = Visibility.Collapsed;
            return;
        }

        UpdateNoticeText.Text =
            $"Une nouvelle version ({currentShellVersion}) est disponible. Vous utilisez la version {installed}.";
        // ⚠️ No button: the update is fetched and staged in the background (CheckForUpdate) and applied on the
        // next launch. A « télécharger » control here would be a second, manual mechanism beside the automatic
        // one, and the two would disagree about what has already been downloaded.
        UpdateNoticeDownloadButton.Visibility = Visibility.Collapsed;
        UpdateNoticeBar.Visibility = Visibility.Visible;
    }

    /// <summary>
    /// Decides, before anything is loaded, whether this navigation belongs to the shell at all.
    ///
    /// <para>⚠️ Top-level only — <c>CoreWebView2.NavigationStarting</c> does not fire for subframes
    /// (<c>FrameNavigationStarting</c> does, and is deliberately not handled). A cross-origin iframe is the
    /// page's own business, and opening a browser window for one would be a window the user never asked for.</para>
    /// </summary>
    private void WebView_NavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        switch (ExternalNavigation.DispositionFor(e.Uri, _config))
        {
            case NavigationDisposition.HandToOperatingSystem:
                e.Cancel = true;
                _cancelledNavigationId = e.NavigationId;
                if (!ExternalNavigation.Launch(e.Uri))
                {
                    // A PC with no softphone or no mail client is ordinary, so this is a statement and not an
                    // error: the number is on screen behind this box, which is what the user needs to dial it.
                    MessageBox.Show(
                        this,
                        $"Windows n'a pas d'application pour ouvrir « {e.Uri} ».\n\n"
                        + "Installez une application de téléphonie ou de messagerie, ou utilisez le numéro "
                        + "affiché à l'écran.",
                        "Impossible d'ouvrir ce lien",
                        MessageBoxButton.OK,
                        MessageBoxImage.Information);
                }
                break;

            case NavigationDisposition.OpenInBrowser:
                e.Cancel = true;
                _cancelledNavigationId = e.NavigationId;
                if (!ExternalNavigation.Launch(e.Uri))
                {
                    MessageBox.Show(
                        this,
                        $"Impossible d'ouvrir « {e.Uri} » dans votre navigateur.",
                        "Impossible d'ouvrir ce lien",
                        MessageBoxButton.OK,
                        MessageBoxImage.Information);
                }
                break;

            case NavigationDisposition.LoadInShell:
                // Remembered so the completion handler can tell the clinic app's own document from everything
                // else that navigates. `blob:`/`data:`/`about:` land here too and must NOT claim the id: a
                // failed file preview is not an unreachable server either.
                if (ExternalNavigation.IsClinicDocument(e.Uri, _config))
                {
                    _clinicDocumentNavigationId = e.NavigationId;
                    _navigatingToPc = Uri.TryCreate(e.Uri, UriKind.Absolute, out var target)
                                      && RelaySwitch.IsPcOrigin(target, RelaySwitch.Current);
                }
                break;
        }
    }

    /// <summary>
    /// A <c>target="_blank"</c> or <c>window.open</c> whose target is not ours — « Contacter par WhatsApp »
    /// (<c>wa.me</c>) is the one the product actually opens.
    ///
    /// <para>⚠️ <b>Same-origin and <c>about:blank</c> popups are deliberately left alone.</b> WebView2's default
    /// popup keeps the shell's own profile, and that profile is where the session cookie lives — handing a page
    /// of our own app to the default browser would land the user on a login screen instead of the document they
    /// asked to open.</para>
    /// </summary>
    private void WebView_NewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        var disposition = ExternalNavigation.DispositionFor(e.Uri, _config);
        if (disposition is NavigationDisposition.LoadInShell)
        {
            return;
        }

        // Handled even if the launch fails: letting the WebView open a foreign origin in a chrome-less popup
        // with no address bar and no way back is the worse of the two outcomes.
        e.Handled = true;
        ExternalNavigation.Launch(e.Uri);
    }

    /// <summary>
    /// The microphone, granted to the clinic's own pages (the dictation of a séance) and refused to anything else.
    ///
    /// <para>⚠️ Only <see cref="CoreWebView2PermissionKind.Microphone"/> is decided here; every other kind keeps
    /// WebView2's own prompt, exactly as before. Windows' own privacy switch still applies on top: when it is off,
    /// <c>getUserMedia</c> fails and the page says so.</para>
    /// </summary>
    private void WebView_PermissionRequested(object? sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        if (e.PermissionKind != CoreWebView2PermissionKind.Microphone)
        {
            return;
        }

        e.State = ExternalNavigation.IsClinicDocument(e.Uri, _config)
            ? CoreWebView2PermissionState.Allow
            : CoreWebView2PermissionState.Deny;
    }

    /// <summary>Records that the navigation in flight is a download. See <see cref="_navigationBecameDownload"/>.</summary>
    private void WebView_DownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        _navigationBecameDownload = true;
        // Not cancelled and not otherwise touched: the shell keeps WebView2's own download UI and its default
        // folder. This handler exists only so the aborted navigation behind a download cannot be read as an
        // outage.
    }

    private void WebView_NavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (e.IsSuccess)
        {
            FollowRelayAfterSuccess();
            ShowWebView();
            // ⚠️ On EVERY successful navigation, unlike the once-per-session archive check: a reload gets a new
            // document, and the handle was posted to the old one. A page with no coffre cannot file a study.
            VaultBridge.Deliver(WebView.CoreWebView2, _config);
            RunArchiveCopyIfDue();
            StartFileMirrorIfEnabled();
            StartUpdateChecks();

            // Last, after the five above: the watcher, the originals the server has not written down, the copy.
            if (IsClinicPage(WebView.CoreWebView2.Source))
            {
                _camera.OnClinicPageLoaded();
            }
        }
        else if (IsClinicServerUnreachable(e))
        {
            FollowRelayAfterFailure(e.WebErrorStatus);
        }
    }

    /// <summary>
    /// Whether a failed navigation actually says the clinic's server cannot be reached.
    ///
    /// <para>⚠️ <b>This used to be « any failure at all », and that is the whole defect.</b> The panel it gates
    /// replaces the entire application and offers « Réessayer » / « Changer de serveur », so raising it is a
    /// claim that the server is down — but <c>NavigationCompleted</c> reports a failure for at least four things
    /// that say nothing of the kind: a <c>tel:</c> or <c>mailto:</c> link (no scheme a WebView can complete), a
    /// navigation we cancelled on purpose, a request that turned into a download, and any navigation superseded
    /// by the next one. Production, 2026-09-11: a phone link on the patient file took the app down and named a
    /// server that was answering <c>/health</c> with 200 at that moment.</para>
    ///
    /// <para>The test is therefore positive and narrow — <b>the clinic app's own document, and nothing
    /// else</b> — rather than a list of failures to forgive, so the next kind of navigation this app grows
    /// cannot quietly re-acquire the panel.</para>
    /// </summary>
    private bool IsClinicServerUnreachable(CoreWebView2NavigationCompletedEventArgs e)
    {
        if (_cancelledNavigationId == e.NavigationId)
        {
            _cancelledNavigationId = null;
            return false; // We stopped this one ourselves — it is already open in Windows or in the browser.
        }

        if (_navigationBecameDownload)
        {
            _navigationBecameDownload = false;
            return false;
        }

        // Superseded, or stopped by the page: never an outage. A clinic navigating while the app is still
        // loading produces this, and the panel would be a lie on a server that is answering.
        if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
        {
            return false;
        }

        return _clinicDocumentNavigationId == e.NavigationId;
    }

    // ---- Following the web app's theme ----------------------------------------------------------

    /// <summary>
    /// Injected into every top-level document before its own scripts run; reports the resolved theme and every
    /// later change to it.
    ///
    /// <para>
    /// ⚠️ **It watches a class rather than asking once.** The theme is next-themes with <c>attribute="class"</c>,
    /// so the truth is a <c>dark</c> class on <c>&lt;html&gt;</c> — written by a pre-hydration script that has not
    /// necessarily run when this one does, and rewritten whenever the user changes the setting inside the app or
    /// the OS preference moves under <c>system</c>. A single read at navigation-completed would be correct on the
    /// login page and stale for the rest of the session.
    /// </para>
    /// <para>
    /// ⚠️ Top frame only. This script runs in every frame including iframes, and a themeless iframe reporting
    /// « light » would fight the page containing it.
    /// </para>
    /// <para>
    /// Everything is wrapped: a page that somehow breaks this must lose the chrome tint, never its own scripts.
    /// </para>
    /// </summary>
    private const string ThemeReporterScript = """
        (function () {
          try {
            if (window.top !== window) { return; }
            var last = null;
            var report = function () {
              var dark = document.documentElement.classList.contains('dark');
              if (dark === last) { return; }
              last = dark;
              window.chrome.webview.postMessage(dark ? 'theme:dark' : 'theme:light');
            };
            new MutationObserver(report).observe(document.documentElement, {
              attributes: true,
              attributeFilter: ['class'],
            });
            report();
            document.addEventListener('DOMContentLoaded', report);
          } catch (e) { /* chrome tint only — never the page's problem */ }
        })();
        """;

    private void WebView_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        // TryGetWebMessageAsString throws if the page posted a non-string (any script on the page may post here).
        string message;
        try
        {
            message = e.TryGetWebMessageAsString();
        }
        catch (ArgumentException)
        {
            return;
        }

        switch (message)
        {
            case "theme:dark":
                WindowTheme.Apply(this, dark: true);
                break;
            case "theme:light":
                WindowTheme.Apply(this, dark: false);
                break;
            default:
                // `identity:<id>` — the page's inactivity lock asking Windows to confirm the device owner.
                if (message.StartsWith(IdentityRequestPrefix, StringComparison.Ordinal))
                {
                    ConfirmIdentityAsync(message[IdentityRequestPrefix.Length..]);
                }
                // `relay-facts:<id>` / `relay-install:<id>:<json>` — the PC de secours offer (clinic-pc-copy).
                else if (message.StartsWith(RelayFactsPrefix, StringComparison.Ordinal))
                {
                    AnswerRelayFactsAsync(e.Source, message[RelayFactsPrefix.Length..]);
                }
                else if (message.StartsWith(RelayInstallPrefix, StringComparison.Ordinal))
                {
                    RunRelayInstallAsync(e.Source, message[RelayInstallPrefix.Length..]);
                }
                // `relay-probe:<id>:<json>` — AC-6.2: does this device reach a silent PC de secours?
                else if (message.StartsWith(RelayProbePrefix, StringComparison.Ordinal))
                {
                    AnswerRelayProbeAsync(e.Source, message[RelayProbePrefix.Length..]);
                }
                // `relay-prepare:<id>:<json>` / `relay-switch:<id>` — Part 3: a session prepared on the PC, and the move.
                else if (message.StartsWith(RelayPreparePrefix, StringComparison.Ordinal))
                {
                    AnswerRelayPrepareAsync(e.Source, message[RelayPreparePrefix.Length..]);
                }
                else if (message.StartsWith(RelaySwitchPrefix, StringComparison.Ordinal))
                {
                    AnswerRelaySwitchAsync(e.Source, message[RelaySwitchPrefix.Length..]);
                }
                // `carry-draft:<json>` / `carry-take:<id>` — D23: an open form survives a switch of server.
                else if (message.StartsWith(CarryDraftPrefix, StringComparison.Ordinal))
                {
                    if (IsClinicPage(e.Source))
                    {
                        _carriedDraft.Carry(message[CarryDraftPrefix.Length..], DateTime.UtcNow);
                    }
                }
                else if (message.StartsWith(CarryTakePrefix, StringComparison.Ordinal))
                {
                    AnswerCarryTakeAsync(e.Source, message[CarryTakePrefix.Length..]);
                }
                // `camera-*` — the camera import (camera-photo-import, since 1.8). CameraBridge checks the origin.
                else if (message.StartsWith(CameraBridge.Prefix, StringComparison.Ordinal))
                {
                    _camera.TryHandle(message, e.Source);
                }
                // `notify:<json>` — staff-chat: a chat message while this window is not in front.
                else if (message.StartsWith(NotifyPrefix, StringComparison.Ordinal))
                {
                    if (IsClinicPage(e.Source) && !IsActive
                        && ShellNotifyMessage.TryParse(message[NotifyPrefix.Length..]) is { } notice)
                    {
                        ShellNotifications.Show(this, notice);
                    }
                }
                break;
        }
    }

    private const string NotifyPrefix = "notify:";

    /// <summary>A click on a chat notification: the window comes forward and the page opens that conversation.</summary>
    private async void OpenStaffChatFromNotification(string conversation)
    {
        ShellNotifications.BringForward(this);
        var key = System.Text.Json.JsonSerializer.Serialize(conversation);
        // After a restart the page is still loading: give it up to thirty seconds to register its handler.
        for (var attempt = 0; attempt < 30; attempt++)
        {
            try
            {
                if (_coreReady && IsClinicPage(WebView.CoreWebView2.Source))
                {
                    var opened = await WebView.CoreWebView2.ExecuteScriptAsync(
                        $"typeof window.__clinicShellOpenStaffChat === 'function' ? (window.__clinicShellOpenStaffChat({key}), true) : false");
                    if (opened == "true")
                    {
                        return;
                    }
                }
            }
            catch
            {
                // The page is navigating; try again.
            }

            await System.Threading.Tasks.Task.Delay(1000);
        }
    }

    private const string IdentityRequestPrefix = "identity:";
    private const string RelayFactsPrefix = "relay-facts:";
    private const string RelayInstallPrefix = "relay-install:";
    private const string RelayProbePrefix = "relay-probe:";
    private const string RelayPreparePrefix = "relay-prepare:";
    private const string RelaySwitchPrefix = "relay-switch:";
    private const string CarryDraftPrefix = "carry-draft:";
    private const string CarryTakePrefix = "carry-take:";

    /// <summary>D23: the one form state this window carries across a switch of server.</summary>
    private readonly CarriedDraftSlot _carriedDraft = new();

    /// <summary>The cloud's own page, or the PC de secours's — the only two that may hand over or take a form.</summary>
    private bool IsClinicPage(string? source) =>
        VaultBridge.IsExpectedOrigin(source, _config)
        || (Uri.TryCreate(source, UriKind.Absolute, out var page) && RelaySwitch.IsPcOrigin(page, RelaySwitch.Current));

    /// <summary><c>takeCarriedDraft()</c>: the held form state, once — then forgotten.</summary>
    private async void AnswerCarryTakeAsync(string? source, string requestId)
    {
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        var draft = IsClinicPage(source) ? _carriedDraft.Take(DateTime.UtcNow) : null;
        await DeliverRelayResultAsync(requestId, draft);
    }

    // ---- Following the PC de secours (clinic-pc-copy Part 3) ------------------------------------------------

    /// <summary>The clinic document now loading is the PC de secours's — its failure sends the window back to the cloud.</summary>
    private bool _navigatingToPc;

    /// <summary>The window shows the PC de secours: it goes back to the cloud once the PC no longer holds.</summary>
    private bool _onPc;

    /// <summary>Since when the cloud has been unreachable with a PC that does not hold yet (AC-3.3, then AC-3.8).</summary>
    private DateTime? _cloudLostAtUtc;

    private System.Windows.Threading.DispatcherTimer? _relayTimer;
    private static readonly TimeSpan RelayRetryInterval = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan RelayBackCheckInterval = TimeSpan.FromSeconds(20);

    /// <summary>Accepts the PC's own certificate and nothing else — never a blanket « ignore certificate errors ».</summary>
    private void WebView_ServerCertificateErrorDetected(object? sender, CoreWebView2ServerCertificateErrorDetectedEventArgs e)
    {
        try
        {
            if (Uri.TryCreate(e.RequestUri, UriKind.Absolute, out var uri)
                && RelaySwitch.Current is { } pc && RelaySwitch.IsPcOrigin(uri, pc)
                && RelayProbe.IsThePcsCertificate(e.ServerCertificate?.ToX509Certificate2()?.RawData, pc.Fingerprint))
            {
                e.Action = CoreWebView2ServerCertificateErrorAction.AlwaysAllow;
            }
        }
        catch
        {
            // Anything unreadable stays refused — WebView2's default.
        }
    }

    private void FollowRelayAfterSuccess()
    {
        _onPc = _navigatingToPc;
        _cloudLostAtUtc = null;
        StopOfferPoll();
        StartRelayTimer(_onPc ? RelayBackCheckInterval : null);
    }

    /// <summary>
    /// The clinic's document did not load. From the PC: back to the cloud. From the cloud: if the PC holds the cabinet's
    /// saves, move there (already signed in, D22); if it answers without holding, say it is about to (AC-3.3) or that it
    /// was not ready (AC-3.8), and try again every few seconds.
    /// </summary>
    private async void FollowRelayAfterFailure(CoreWebView2WebErrorStatus status)
    {
        var detail = $"Adresse : {_config.BaseUrl}\nDétail : {status}\n\n"
                     + "Vérifiez que le serveur est allumé et connecté au réseau, puis réessayez.";
        try
        {
            if (_navigatingToPc)
            {
                _navigatingToPc = false;
                _onPc = false;
                WebView.CoreWebView2.Navigate(_config.BaseUrl);
                return;
            }

            if (RelaySwitch.Current is not { } pc)
            {
                ShowUnreachable(detail);
                return;
            }

            await ShowCutAsync(pc, detail);
        }
        catch
        {
            ShowUnreachable(detail);
        }
    }

    /// <summary>
    /// The cloud is gone and a PC de secours was prepared: move there if it holds; otherwise the cut panel — when the PC
    /// will be available, then « Travailler sur le PC de secours » — kept current IN PLACE every few seconds (no reload),
    /// and the cloud tried again every 10 s. Shared by a page that failed to load and an open page that lost the cloud.
    /// </summary>
    private async System.Threading.Tasks.Task ShowCutAsync(RelaySwitch.Target pc, string detail)
    {
        _cloudLostAtUtc ??= DateTime.UtcNow;
        var holding = await RelaySwitch.HoldingAsync(pc);
        if (holding is null && await FindMovedPcAsync(pc) is { } moved)
        {
            pc = moved;
            holding = await RelaySwitch.HoldingAsync(pc);
        }

        if (holding == true)
        {
            StopOfferPoll();
            _navigatingToPc = true;
            WebView.CoreWebView2.Navigate(pc.Origin + "/");
            return;
        }

        if (holding == false)
        {
            ShowUnreachable(WaitingText());
            TakeOverButton.Visibility = RelaySwitch.LastCanTakeOver ? Visibility.Visible : Visibility.Collapsed;
            StartOfferPoll();
        }
        else
        {
            ShowUnreachable(detail);
        }

        StartRelayTimer(null);
    }

    private string WaitingText() => RelaySwitch.WaitingLine(RelaySwitch.LastArmed, RelaySwitch.LastCanTakeOver,
        _cloudLostAtUtc is { } lost ? RelaySwitch.SecondsLeft(lost, DateTime.UtcNow) : 0);

    private System.Windows.Threading.DispatcherTimer? _offerTimer;
    private static readonly TimeSpan OfferPollInterval = TimeSpan.FromSeconds(3);

    /// <summary>While the cut panel is up: ask the PC every 3 s, update the countdown and show the button the moment it is offered.</summary>
    private void StartOfferPoll()
    {
        if (_offerTimer is { IsEnabled: true })
        {
            return;
        }

        _offerTimer = new System.Windows.Threading.DispatcherTimer { Interval = OfferPollInterval };
        _offerTimer.Tick += async (_, _) =>
        {
            if (UnreachablePanel.Visibility != Visibility.Visible || _onPc || RelaySwitch.Current is not { } pc)
            {
                StopOfferPoll();
                return;
            }

            try
            {
                var holding = await RelaySwitch.HoldingAsync(pc);
                if (holding == true)
                {
                    StopOfferPoll();
                    _navigatingToPc = true;
                    WebView.CoreWebView2.Navigate(pc.Origin + "/");
                }
                else if (holding == false && TakeOverButton.IsEnabled)
                {
                    UnreachableDetail.Text = WaitingText();
                    TakeOverButton.Visibility = RelaySwitch.LastCanTakeOver ? Visibility.Visible : Visibility.Collapsed;
                }
            }
            catch
            {
                // The next tick asks again.
            }
        };
        _offerTimer.Start();
    }

    private void StopOfferPoll()
    {
        _offerTimer?.Stop();
        _offerTimer = null;
    }

    /// <summary>One timer: on the PC, « does it still hold? »; while the cloud is unreachable, try it again.</summary>
    private void StartRelayTimer(TimeSpan? backCheck)
    {
        _relayTimer?.Stop();
        if (RelaySwitch.Current is null || (backCheck is null && _cloudLostAtUtc is null))
        {
            return;
        }

        _relayTimer = new System.Windows.Threading.DispatcherTimer { Interval = backCheck ?? RelayRetryInterval };
        _relayTimer.Tick += async (_, _) =>
        {
            try
            {
                if (_onPc)
                {
                    if (RelaySwitch.Current is { } pc && await RelaySwitch.HoldingAsync(pc) != true)
                    {
                        _relayTimer?.Stop();
                        _onPc = false;
                        WebView.CoreWebView2.Navigate(_config.BaseUrl);
                    }
                }
                else if (_cloudLostAtUtc is not null)
                {
                    _relayTimer?.Stop();
                    WebView.CoreWebView2.Navigate(_config.BaseUrl);
                }
            }
            catch
            {
                // The next tick asks again.
            }
        };
        _relayTimer.Start();
    }

    /// <summary>
    /// <c>relayPrepare()</c> (D22): trade the cloud's ticket on the PC through its certificate, write the session into this
    /// WebView's cookie for the PC, and remember where the PC is. Only for the cloud's own page.
    /// </summary>
    private async void AnswerRelayPrepareAsync(string? source, string payload)
    {
        var separator = payload.IndexOf(':');
        var requestId = separator > 0 ? payload[..separator] : payload;
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        var prepared = false;
        try
        {
            if (VaultBridge.IsExpectedOrigin(source, _config) && separator > 0
                && RelaySwitch.ParsePrepare(payload[(separator + 1)..]) is { } request
                && await RelaySwitch.TradeAsync(request) is { } traded)
            {
                WriteRelaySession(traded.Target, traded.Session);
                RelaySwitch.Save(traded.Target);
                prepared = true;
            }
        }
        catch
        {
            // False: the page tries again tomorrow.
        }

        await DeliverRelayResultAsync(requestId, prepared);
    }

    /// <summary>
    /// D21: the PC no longer answers at the address the app knew — look for it on the cabinet's network. When found
    /// (through its pinned certificate), the prepared session is moved to the new address and the new address kept.
    /// </summary>
    private async System.Threading.Tasks.Task<RelaySwitch.Target?> FindMovedPcAsync(RelaySwitch.Target pc)
    {
        // On the PC de secours itself, with no network at all (a power cut, Wi-Fi off), its own copy answers on
        // 127.0.0.1 — recognised by its certificate, like any other address. Elsewhere this simply fails.
        var local = pc with { Address = "127.0.0.1" };
        var moved = pc.Address != local.Address && await RelaySwitch.HoldingAsync(local) is not null
            ? local
            : await RelayDiscovery.FindAsync(pc);
        if (moved is null || moved.Address == pc.Address)
        {
            return null;
        }

        try
        {
            var cookies = WebView.CoreWebView2.CookieManager;
            foreach (var old in await cookies.GetCookiesAsync(pc.Origin))
            {
                if (old.Name is not (RelaySwitch.SessionCookie or RelaySwitch.MustChangeCookie))
                {
                    continue;
                }

                var copy = cookies.CreateCookie(old.Name, old.Value, moved.Address, "/");
                copy.IsSecure = true;
                copy.IsHttpOnly = true;
                copy.SameSite = CoreWebView2CookieSameSiteKind.Lax;
                if (!old.IsSession)
                {
                    copy.Expires = old.Expires;
                }

                cookies.AddOrUpdateCookie(copy);
                cookies.DeleteCookie(old);
            }
        }
        catch
        {
            // The move still happens; the PC then asks for a sign-in instead of opening on the prepared session.
        }

        RelaySwitch.Save(moved);
        return moved;
    }

    /// <summary>The PC's session cookie, as its own sign-in route writes it — one holder: the shell never refreshes it.</summary>
    private void WriteRelaySession(RelaySwitch.Target target, RelaySwitch.Session session)
    {
        var cookies = WebView.CoreWebView2.CookieManager;
        var cookie = cookies.CreateCookie(RelaySwitch.SessionCookie, session.Credential, target.Address, "/");
        cookie.IsSecure = true;
        cookie.IsHttpOnly = true;
        cookie.SameSite = CoreWebView2CookieSameSiteKind.Lax;
        if (session.ExpiresAtUtc is { } expires)
        {
            cookie.Expires = expires.ToLocalTime();
        }

        cookies.AddOrUpdateCookie(cookie);

        if (session.MustChangePassword)
        {
            var mustChange = cookies.CreateCookie(RelaySwitch.MustChangeCookie, "1", target.Address, "/");
            mustChange.IsSecure = true;
            mustChange.IsHttpOnly = true;
            mustChange.SameSite = CoreWebView2CookieSameSiteKind.Lax;
            cookies.AddOrUpdateCookie(mustChange);
        }
        else
        {
            cookies.DeleteCookies(RelaySwitch.MustChangeCookie, target.Origin);
        }
    }

    /// <summary><c>relaySwitch()</c>: the cloud says the cabinet works on the PC — move there if the PC says it holds.</summary>
    private async void AnswerRelaySwitchAsync(string? source, string requestId)
    {
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        var moved = false;
        try
        {
            var pc = VaultBridge.IsExpectedOrigin(source, _config) ? RelaySwitch.Current : null;
            if (pc is not null && await RelaySwitch.HoldingAsync(pc) is null && await FindMovedPcAsync(pc) is { } found)
            {
                pc = found;
            }

            if (pc is not null && await RelaySwitch.HoldingAsync(pc) == true)
            {
                _navigatingToPc = true;
                WebView.CoreWebView2.Navigate(pc.Origin + "/");
                moved = true;
            }
            // The open page lost the cloud (Wi-Fi off, a request with no reply): if the cloud really does not answer,
            // show the cut at once — the countdown, then the button — instead of the page's « Impossible de joindre ».
            else if (pc is not null && !await RelaySwitch.CloudAnswersAsync(_config.BaseUrl))
            {
                await ShowCutAsync(pc, $"Adresse : {_config.BaseUrl}");
                moved = true;
            }
        }
        catch
        {
            // False: the page asks again.
        }

        await DeliverRelayResultAsync(requestId, moved);
    }

    // ---- The PC de secours (clinic-pc-copy AC-1.1–1.13) -----------------------------------------------

    /// <summary>
    /// Whether the configured server offers a PC de secours — read once per connection from <c>/api/auth/mode</c>, so
    /// the menu item is absent on a clinic's own server, where it could only lead to « non disponible ».
    /// </summary>
    private bool _offersRelay;

    /// <summary>
    /// Answers <c>relayHostFacts()</c>. ⚠️ Only for the configured server's own page: these facts are about this
    /// machine, and nothing else the WebView might hold has any business asking. Read off the UI thread — the
    /// encryption fallback can take seconds.
    /// </summary>
    private async void AnswerRelayFactsAsync(string? source, string requestId)
    {
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        object? answer = null;
        try
        {
            if (VaultBridge.IsExpectedOrigin(source, _config))
            {
                var facts = await System.Threading.Tasks.Task.Run(RelayHost.Read);
                answer = new
                {
                    machineName = facts.MachineName,
                    hasBattery = facts.HasBattery,
                    diskEncrypted = facts.DiskEncrypted,
                    freeBytes = facts.FreeBytes,
                };
            }
        }
        catch
        {
            // Null facts: the page does not make the offer.
        }

        await DeliverRelayResultAsync(requestId, answer);
    }

    /// <summary>
    /// Runs <c>installRelay()</c>: download, verify, one Windows permission prompt, then the installer alone. Deliberately
    /// <c>async void</c> like <see cref="ConfirmIdentityAsync"/>, and wrapped for the same reason — it outlives the
    /// message that started it by minutes.
    /// </summary>
    private async void RunRelayInstallAsync(string? source, string payload)
    {
        var separator = payload.IndexOf(':');
        var requestId = separator > 0 ? payload[..separator] : payload;
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        RelayInstaller.Outcome outcome;
        try
        {
            if (!VaultBridge.IsExpectedOrigin(source, _config) || separator < 0)
            {
                outcome = new RelayInstaller.Outcome(RelayInstaller.Failed, "Cette page ne peut pas installer le PC de secours.");
            }
            else
            {
                using var request = System.Text.Json.JsonDocument.Parse(payload[(separator + 1)..]);
                var root = request.RootElement;
                var code = root.TryGetProperty("code", out var c) && c.ValueKind == System.Text.Json.JsonValueKind.String
                    ? c.GetString() ?? string.Empty
                    : string.Empty;
                var needBytes = root.TryGetProperty("needBytes", out var n) && n.TryGetInt64(out var bytes) ? bytes : 0;
                outcome = await RelayInstaller.InstallAsync(_config, code, needBytes);
            }
        }
        catch
        {
            outcome = new RelayInstaller.Outcome(
                RelayInstaller.Failed, "L'installation du PC de secours n'a pas pu démarrer sur ce PC. Réessayez.");
        }

        await DeliverRelayResultAsync(requestId, new { outcome = outcome.Kind, sentence = outcome.Sentence });
    }

    /// <summary>
    /// Answers <c>relayProbe()</c> (AC-6.2). ⚠️ Only for the configured server's own page, and only toward what
    /// <see cref="RelayProbe.Parse"/> accepts — private addresses and the PC's pinned certificate.
    /// </summary>
    private async void AnswerRelayProbeAsync(string? source, string payload)
    {
        var separator = payload.IndexOf(':');
        var requestId = separator > 0 ? payload[..separator] : payload;
        if (!RelayInstaller.IsRequestId(requestId))
        {
            return;
        }

        object? answer = null;
        try
        {
            if (VaultBridge.IsExpectedOrigin(source, _config) && separator > 0
                && RelayProbe.Parse(payload[(separator + 1)..]) is { } request)
            {
                var result = await RelayProbe.RunAsync(request);
                answer = new { reached = result.Reached, gateways = result.Gateways };
            }
        }
        catch
        {
            // Null: the page sends no report.
        }

        await DeliverRelayResultAsync(requestId, answer);
    }

    /// <summary>
    /// Hands an answer back by request id. ⚠️ The id is interpolated only after <see cref="RelayInstaller.IsRequestId"/>
    /// accepted it, and the value is JSON this file serialised — valid JavaScript, nothing from the page.
    /// </summary>
    private async System.Threading.Tasks.Task DeliverRelayResultAsync(string requestId, object? value)
    {
        try
        {
            var json = System.Text.Json.JsonSerializer.Serialize(value);
            await WebView.CoreWebView2.ExecuteScriptAsync(
                $"window.__clinicShellDeliverRelayResult && window.__clinicShellDeliverRelayResult('{requestId}', {json})");
        }
        catch
        {
            // The page navigated away, or the WebView is gone; the script's own timeout resolves the promise.
        }
    }

    /// <summary>
    /// « Installer le PC de secours ici… » (AC-1.5): the page that asks for an admin's email, password and code, so
    /// the reception PC can be chosen while a secretary is signed in. Navigated by the page's own location, so an
    /// open form's « quitter la page ? » guard still gets its say.
    /// </summary>
    private async void OpenRelayInstallPage()
    {
        try
        {
            await WebView.CoreWebView2.ExecuteScriptAsync("window.location.assign('/pc-de-secours')");
        }
        catch
        {
            WebView.CoreWebView2.Navigate(_config.BaseUrl + "/pc-de-secours");
        }
    }

    private async void RefreshRelayOffer()
    {
        _offersRelay = await RelayInstaller.ServerOffersRelayAsync(_config.BaseUrl);
    }

    /// <summary>
    /// Runs the Windows Hello prompt for one <c>confirmIdentity()</c> call and hands the outcome back.
    ///
    /// <para>⚠️ <b>Deliberately <c>async void</c>, and deliberately not awaited by the message handler.</b> The
    /// handler runs on the UI thread and the prompt is modal for as long as the user takes; awaiting it there
    /// would block every other message — including the theme reports the page sends — behind a dialog. The whole
    /// body is wrapped, because an unhandled exception out of an <c>async void</c> takes the process down, and
    /// this one runs while the app is showing a lock screen over a patient's record.</para>
    ///
    /// <para>⚠️ <b>The id is echoed back verbatim and is safe to interpolate</b> only because the injected script
    /// generates it (<c>'i' + counter</c>) and nothing else can reach this branch. It is quoted anyway, and
    /// nothing from the page is placed in the outcome slot — that value is one of four literals this file
    /// controls.</para>
    /// </summary>
    private async void ConfirmIdentityAsync(string requestId)
    {
        var outcome = "unavailable";

        try
        {
            var handle = new System.Windows.Interop.WindowInteropHelper(this).Handle;
            outcome = await IdentityGate.ConfirmAsync(handle);
        }
        catch
        {
            // Falls through with "unavailable" — the contract's answer for a shell that cannot ask.
        }

        try
        {
            await WebView.CoreWebView2.ExecuteScriptAsync(
                $"window.__clinicShellDeliverIdentityResult && window.__clinicShellDeliverIdentityResult('{requestId}', '{outcome}')");
        }
        catch
        {
            // The page navigated away, or the WebView is gone. The script's own timeout resolves the promise.
        }
    }

    /// <summary>
    /// The two commands that used to be the « Serveur » menu, now on the page's own right-click menu.
    ///
    /// <para>
    /// They are prepended, above a separator: the WebView's stock entries (Retour, Recharger, Inspecter…) are the
    /// page's, and these two are the *shell's*. Burying them under the browser's own list would make the only way
    /// to reach a different server the hardest thing in the window to find.
    /// </para>
    /// </summary>
    private void WebView_ContextMenuRequested(object? sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        var environment = WebView.CoreWebView2.Environment;

        var reload = environment.CreateContextMenuItem(
            "Recharger", iconStream: null, CoreWebView2ContextMenuItemKind.Command);
        // Not the page's own reload: this re-probes the port and re-reads the server's version floor, which is
        // what makes "Recharger" a fix for a server that has just come back up.
        reload.CustomItemSelected += async (_, _) =>
        {
            if (await EnsureWebViewAsync())
            {
                NavigateToServer();
            }
        };

        var changeServer = environment.CreateContextMenuItem(
            "Changer de serveur…", iconStream: null, CoreWebView2ContextMenuItemKind.Command);
        changeServer.CustomItemSelected += (_, _) => ShowServerConfig();

        // clinic-archive-auto-copy. Here rather than in the app's own Paramètres because the folder and the
        // schedule are facts about THIS machine, which a web page can neither pick nor know.
        var archiveCopy = environment.CreateContextMenuItem(
            "Copie automatique de l'archive…", iconStream: null, CoreWebView2ContextMenuItemKind.Command);
        archiveCopy.CustomItemSelected += (_, _) => ShowArchiveCopySettings();

        var separator = environment.CreateContextMenuItem(
            string.Empty, iconStream: null, CoreWebView2ContextMenuItemKind.Separator);

        var position = 0;
        e.MenuItems.Insert(position++, reload);
        e.MenuItems.Insert(position++, changeServer);
        e.MenuItems.Insert(position++, archiveCopy);

        // clinic-pc-copy AC-1.5 — on any PC, whoever is signed in; absent where the server offers no PC de secours.
        if (_offersRelay)
        {
            var installRelay = environment.CreateContextMenuItem(
                "Installer le PC de secours ici…", iconStream: null, CoreWebView2ContextMenuItemKind.Command);
            installRelay.CustomItemSelected += (_, _) => OpenRelayInstallPage();
            e.MenuItems.Insert(position++, installRelay);
        }

        e.MenuItems.Insert(position, separator);
    }

    // ---- Automatic archive copy (clinic-archive-auto-copy) --------------------------------------

    private bool _archiveCopyChecked;

    private void ShowArchiveCopySettings()
    {
        new ArchiveCopyWindow(_config) { Owner = this }.ShowDialog();
    }

    /// <summary>
    /// Takes a copy if one is owed, on the first successful load of this session.
    ///
    /// <para>⚠️ <b>Fire-and-forget, and silent on failure by design.</b> It runs behind a clinic's day; a modal
    /// or a toast about a backup would interrupt a consultation for something nobody asked for right then. A
    /// failure is surfaced where it can be acted on — « Copie automatique de l'archive… », which shows the
    /// outcome of a copy run there — and the server keeps nagging through « aucune archive n'est sortie »
    /// until one actually lands, so a silently failing schedule cannot look healthy.</para>
    ///
    /// <para>⚠️ <b>Once per session</b> (`_archiveCopyChecked`): every reload and every in-app navigation raises
    /// `NavigationCompleted`, and re-entering here would start a second multi-gigabyte download over the first.</para>
    /// </summary>
    private void RunArchiveCopyIfDue()
    {
        if (_archiveCopyChecked)
        {
            return;
        }

        _archiveCopyChecked = true;

        var settings = ArchiveCopySettingsStore.Load();
        if (!settings.IsConfigured)
        {
            return; // AC-10 — absent, not broken.
        }

        var newest = ArchiveCopyService.NewestCopyUtc(settings.Folder);
        var archiveDue = settings.IsDue(newest, DateTime.UtcNow);

        _ = System.Threading.Tasks.Task.Run(async () =>
        {
            string? token = null;

            if (archiveDue)
            {
                var archive = new ArchiveCopyService(_config, settings);
                await archive.CopyNowAsync();

                // Reused so one session does not spend two grant→token exchanges: that endpoint is on the archive
                // limiter (three in ten minutes) and a single pass legitimately does two things.
                token = archive.LastToken;
            }

            // ⚠️ Runs whether or not the archive was due, and that asymmetry is the design. The archive is a full
            // snapshot rebuilt whole, so taking one every session would be absurd; the coffre copy is incremental
            // and normally copies nothing, and its whole value is that a study filed this morning is on a second
            // disk before the day ends rather than up to a week later.
            await new VaultCopyService(_config, settings).CopyNowAsync(token);
        });
    }

    // ---- Browsable file mirror (patient-file-mirror) --------------------------------------------

    /// <summary>
    /// How often the mirror looks for new files while the app is open.
    ///
    /// <para>⚠️ <b>Minutes, where the archive's cadence is days</b>, and the difference is the feature: the
    /// archive is a full snapshot rebuilt whole, so taking one hourly would be absurd, while the mirror fetches
    /// only what it does not already have — normally nothing. A doctor who scans a panoramique at 10:00 has it on
    /// this machine before lunch, which the archive alone could never do.</para>
    /// </summary>
    private static readonly TimeSpan MirrorInterval = TimeSpan.FromMinutes(30);

    /// <summary>
    /// How often a running shell re-asks the server whether a newer build exists.
    ///
    /// <para>⚠️ <b>Because a launch-time probe is not enough for a machine nobody restarts.</b> The check used to
    /// happen only on connect — launch, « Recharger », « Réessayer » — so a PC left running Monday to Friday never
    /// noticed a release published on Tuesday. A practice does not reboot its reception machine to find out about
    /// updates.</para>
    ///
    /// <para>⚠️ <b>Thirty minutes, matching the file mirror in this same file — and it started at two hours,
    /// which was wrong for a reason worth recording.</b> The reasoning was « a release happens a few times a year,
    /// so being current within the working day is enough ». True, and it still made the feature feel broken: a
    /// release published three minutes after somebody opened the app was then invisible for the rest of the
    /// morning, which is indistinguishable from an updater that does not work. The check is one small JSON GET
    /// against the clinic's own server; there is nothing to be stingy with.</para>
    /// </summary>
    private static readonly TimeSpan UpdateCheckInterval = TimeSpan.FromMinutes(30);

    private System.Windows.Threading.DispatcherTimer? _updateTimer;

    /// <summary>Guards a tick starting while a previous check is still in flight on a slow link.</summary>
    private int _updateCheckRunning;

    private System.Windows.Threading.DispatcherTimer? _mirrorTimer;

    /// <summary>Guards against a second run starting while a first is still walking a large cabinet.</summary>
    private int _mirrorRunning;

    /// <summary>
    /// Starts the mirror's own schedule, once per session, on the first successful load.
    ///
    /// <para>⚠️ <b>A repeating timer rather than a once-per-session run</b>, unlike the archive above: the whole
    /// point is to be current within the day, and a machine left open from Monday to Friday would otherwise
    /// mirror once on Monday. It is cheap to repeat — a tick that finds nothing new is one paged read.</para>
    ///
    /// <para>⚠️ Silent, and fire-and-forget, for exactly the reason the archive copy is (see above): it runs
    /// behind a clinic's day. The settings window is where an outcome is shown, on demand.</para>
    /// </summary>
    private void StartFileMirrorIfEnabled()
    {
        if (_mirrorTimer != null)
        {
            return;
        }

        _mirrorTimer = new System.Windows.Threading.DispatcherTimer { Interval = MirrorInterval };
        _mirrorTimer.Tick += (_, _) => RunFileMirror();
        _mirrorTimer.Start();

        RunFileMirror();
    }

    private void RunFileMirror()
    {
        // Re-read every tick rather than capturing at start-up: the user may have ticked the box, changed the
        // folder or pasted a new key in the settings window since, and a captured copy would ignore all three.
        var settings = ArchiveCopySettingsStore.Load();
        if (!settings.IsConfigured || !settings.MirrorFiles)
        {
            return; // AC-9 — absent, not idle.
        }

        // A first mirror of a real cabinet can outlast the interval by hours; letting the timer stack runs would
        // have several passes fetching the same files into the same `.part` paths.
        if (System.Threading.Interlocked.Exchange(ref _mirrorRunning, 1) == 1)
        {
            return;
        }

        _ = System.Threading.Tasks.Task.Run(async () =>
        {
            try
            {
                await new FileMirrorService(_config, settings).MirrorNowAsync();
            }
            finally
            {
                System.Threading.Interlocked.Exchange(ref _mirrorRunning, 0);
            }
        });
    }

    // ---- View-state switching -------------------------------------------------------------------

    private void ShowWebView()
    {
        WebView.Visibility = Visibility.Visible;
        ConnectingPanel.Visibility = Visibility.Collapsed;
        ServerConfigPanel.Visibility = Visibility.Collapsed;
        UnreachablePanel.Visibility = Visibility.Collapsed;
        UpdateRequiredPanel.Visibility = Visibility.Collapsed;
        ModeChoicePanel.Visibility = Visibility.Collapsed;
    }

    private void ShowConnecting()
    {
        ConnectingTarget.Text = _config.BaseUrl;
        ConnectingPanel.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        ServerConfigPanel.Visibility = Visibility.Collapsed;
        UnreachablePanel.Visibility = Visibility.Collapsed;
        UpdateRequiredPanel.Visibility = Visibility.Collapsed;
        ModeChoicePanel.Visibility = Visibility.Collapsed;
    }

    /// <summary>The first screen a new install shows: APEXA Cloud only. Nothing is written until it is pressed.</summary>
    private void ShowModeChoice()
    {
        ModeChoicePanel.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        ConnectingPanel.Visibility = Visibility.Collapsed;
        ServerConfigPanel.Visibility = Visibility.Collapsed;
        UnreachablePanel.Visibility = Visibility.Collapsed;
        UpdateRequiredPanel.Visibility = Visibility.Collapsed;
        ChooseHostedButton.Focus();
    }

    private void ShowServerConfig()
    {
        ServerAddressTextBox.Text = _config.IsConfigured ? _config.DisplayAddress : string.Empty;
        ServerConfigError.Visibility = Visibility.Collapsed;
        // Always reachable now: the chooser is behind this panel even on a first run, so there IS somewhere to
        // go back to. Only the word changes -- « Retour » to the fork, « Annuler » to the app already running.
        ServerConfigCancelButton.Visibility = Visibility.Visible;
        ServerConfigCancelButton.Content = _config.IsConfigured ? "Annuler" : "Retour";

        UpdateServerAddressHint(); // an already-configured IP must be advised about on the way IN, not only on edit.

        ServerConfigPanel.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        ConnectingPanel.Visibility = Visibility.Collapsed;
        UnreachablePanel.Visibility = Visibility.Collapsed;
        UpdateRequiredPanel.Visibility = Visibility.Collapsed;
        ModeChoicePanel.Visibility = Visibility.Collapsed;
        ServerAddressTextBox.Focus();
    }

    private void ServerAddressTextBox_TextChanged(object sender, System.Windows.Controls.TextChangedEventArgs e) =>
        UpdateServerAddressHint();

    /// <summary>
    /// Shows the « une adresse IP peut changer » advisory while what is typed parses to a LAN IPv4 literal.
    /// Never blocks the save — see <see cref="ServerConfigStore.IsIpLiteral"/> for why an IP stays a legitimate
    /// answer. It runs through <see cref="ServerConfigStore.ParseAddress"/> rather than testing the raw text, so
    /// « https://192.168.1.10:5001 » is recognised as the same mistake as « 192.168.1.10 ».
    /// </summary>
    private void UpdateServerAddressHint()
    {
        // Fires from TextChanged, which WPF raises while the control tree is still being built.
        if (ServerAddressHint is null)
        {
            return;
        }

        var host = ServerConfigStore.ParseAddress(ServerAddressTextBox.Text).Host;
        ServerAddressHint.Visibility = ServerConfigStore.IsIpLiteral(host)
            ? Visibility.Visible
            : Visibility.Collapsed;
    }

    private void ShowUnreachable(string detail)
    {
        TakeOverButton.Visibility = Visibility.Collapsed;
        UnreachableDetail.Text = detail;
        UnreachablePanel.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        ConnectingPanel.Visibility = Visibility.Collapsed;
        ServerConfigPanel.Visibility = Visibility.Collapsed;
        UpdateRequiredPanel.Visibility = Visibility.Collapsed;
        ModeChoicePanel.Visibility = Visibility.Collapsed;
    }

    // ---- Event handlers -------------------------------------------------------------------------

    /// <summary>« APEXA Cloud » -- the address is ours to know, so it is not asked for.</summary>
    private void ChooseHosted_Click(object sender, RoutedEventArgs e)
    {
        _config = ServerConfig.Hosted();
        ServerConfigStore.Save(_config);
        NavigateToServer();
    }

    /// <summary>« Travailler sur le PC de secours » (manual takeover): the PC takes over, then the window moves there.</summary>
    private async void TakeOver_Click(object sender, RoutedEventArgs e)
    {
        if (RelaySwitch.Current is not { } pc)
        {
            return;
        }

        TakeOverButton.IsEnabled = false;
        try
        {
            if (await RelaySwitch.TakeOverAsync(pc))
            {
                _navigatingToPc = true;
                WebView.CoreWebView2.Navigate(pc.Origin + "/");
                return;
            }

            UnreachableDetail.Text = "Le PC de secours n'a pas pu prendre le relais. Réessayez dans quelques secondes.";
        }
        finally
        {
            TakeOverButton.IsEnabled = true;
        }
    }

    private async void Retry_Click(object sender, RoutedEventArgs e)
    {
        if (await EnsureWebViewAsync())
        {
            NavigateToServer();
        }
    }

    private void ServerConfigSave_Click(object sender, RoutedEventArgs e) => SaveServerAddress();

    private void ServerAddressTextBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            SaveServerAddress();
        }
    }

    private void ServerConfigCancel_Click(object sender, RoutedEventArgs e)
    {
        if (_config.IsConfigured)
        {
            NavigateToServer();
        }
        else
        {
            ShowModeChoice();
        }
    }

    private void SaveServerAddress()
    {
        var parsed = ServerConfigStore.ParseAddress(ServerAddressTextBox.Text);
        if (!parsed.IsConfigured)
        {
            ServerConfigError.Text = "Veuillez saisir une adresse de serveur valide.";
            ServerConfigError.Visibility = Visibility.Visible;
            return;
        }

        _config = parsed;
        ServerConfigStore.Save(_config);
        NavigateToServer();
    }

    /// <summary>
    /// This build is below the server's floor. Shown INSTEAD of the app, never over it: loading a page whose
    /// every request returns 426 hands a clinic a screen where nothing works and no reason why.
    /// </summary>
    private void ShowUpdateRequired(string minimumVersion)
    {
        UpdateNoticeBar.Visibility = Visibility.Collapsed; // The wall replaces the strip; both at once is noise.
        UpdateRequiredDetail.Text =
            $"Ce poste utilise la version {ClientRequirements.InstalledVersion}. "
            + $"Le serveur exige au minimum la version {minimumVersion}."
            + Environment.NewLine + Environment.NewLine
            + "Installez la nouvelle version du client pour continuer.";
        // ⚠️ Always offered now. It used to be hidden unless an operator had configured a download URL — which
        // meant the one screen a stranded shell can act on could come up with no action at all. The feed is the
        // server this shell just spoke to, so there is always something to try, and a failure says so in words.
        UpdateRequiredDownloadButton.Visibility = Visibility.Visible;

        UpdateRequiredPanel.Visibility = Visibility.Visible;
        WebView.Visibility = Visibility.Collapsed;
        ConnectingPanel.Visibility = Visibility.Collapsed;
        ServerConfigPanel.Visibility = Visibility.Collapsed;
        UnreachablePanel.Visibility = Visibility.Collapsed;
        ModeChoicePanel.Visibility = Visibility.Collapsed;
    }

    /// <summary>
    /// The wall's own recovery: a shell below the floor updates itself and comes back — no UAC prompt, nothing to
    /// install by hand.
    ///
    /// <para>⚠️ <b>This is the one place a restart is right.</b> Below the floor every <c>/api</c> call returns
    /// 426, so the app behind this screen does not work: there is no consultation to interrupt, and staging for
    /// « the next launch » would strand somebody who has just been told to update. Everywhere else the staged
    /// update waits, silently.</para>
    ///
    /// <para>⚠️ On failure it says so and keeps the button, rather than closing anything: the alternative to a
    /// retry on this screen is an operator visit.</para>
    /// </summary>
    private async void DownloadUpdate_Click(object sender, RoutedEventArgs e)
    {
        if (_updateInProgress)
        {
            return;
        }

        _updateInProgress = true;
        UpdateRequiredDownloadButton.IsEnabled = false;
        var original = UpdateRequiredDetail.Text;

        try
        {
            var progress = new Progress<int>(p => UpdateRequiredDetail.Text = $"Téléchargement… {p} %");
            if (await ShellUpdater.DownloadAndRestartAsync(_config.BaseUrl, progress))
            {
                return; // The process is being replaced; nothing after this runs.
            }

            UpdateRequiredDetail.Text =
                "La mise à jour n'a pas pu être récupérée depuis le serveur du cabinet. " +
                "Vérifiez votre connexion, puis réessayez.";
        }
        catch (Exception)
        {
            UpdateRequiredDetail.Text = original;
        }
        finally
        {
            _updateInProgress = false;
            UpdateRequiredDownloadButton.IsEnabled = true;
        }
    }

    /// <summary>
    /// Starts the periodic « is there a newer build? » check, once per session, and runs one straight away.
    ///
    /// <para>⚠️ <b>It only ever raises the strip, never the wall.</b> A shell that was above the floor when it
    /// started stays running: taking the app away mid-consultation because an operator moved a number is worse
    /// than anything the floor protects against, and the floor is enforced per request server-side anyway.</para>
    /// </summary>
    private void StartUpdateChecks()
    {
        if (_updateTimer != null)
        {
            return;
        }

        _updateTimer = new System.Windows.Threading.DispatcherTimer { Interval = UpdateCheckInterval };
        _updateTimer.Tick += (_, _) => CheckForUpdate();
        _updateTimer.Start();

        CheckForUpdate();
    }

    /// <summary>
    /// Fetches and stages a newer build, silently. The only thing this ever puts on screen is the one line saying
    /// a new version is ready — and even that has no action, because there is nothing for anybody to do.
    /// </summary>
    private async void CheckForUpdate()
    {
        if (_updateInProgress || System.Threading.Interlocked.Exchange(ref _updateCheckRunning, 1) == 1)
        {
            return;
        }

        try
        {
            _updateInProgress = true;

            var outcome = await ShellUpdater.CheckAndStageAsync(_config.BaseUrl);
            if (outcome?.StagedVersion is null || !_coreReady)
            {
                return;
            }

            _stagedUpdate = outcome.Info;
            ShowUpdateStaged(outcome.StagedVersion);
        }
        catch (Exception)
        {
            // See ShellUpdater: every failure here means « not today », never a dialog.
        }
        finally
        {
            _updateInProgress = false;
            System.Threading.Interlocked.Exchange(ref _updateCheckRunning, 0);
        }
    }

    /// <summary>
    /// Says a newer version is downloaded and will be running next time.
    ///
    /// <para>⚠️ <b>No action, and that is the point.</b> Velopack applies a staged update on the next launch
    /// (<c>SetAutoApplyOnStartup</c>, `App.xaml.cs`), so there is nothing to press. A button here would offer to
    /// restart the app in the middle of an appointment to deliver something the user gets for free by closing it
    /// at the end of the day.</para>
    ///
    /// <para>⚠️ The dismissal stays per version, so hiding this cannot suppress the next release's.</para>
    /// </summary>
    private void ShowUpdateStaged(string version)
    {
        _latestKnownVersion = version;
        if (_noticeDismissedForVersion == version)
        {
            return;
        }

        UpdateNoticeText.Text =
            $"La version {version} est prête à être installée. APEXA redémarrera — terminez ce que vous faites, " +
            "puis installez-la quand cela vous convient.";
        UpdateNoticeDownloadButton.Visibility = Visibility.Visible;
        UpdateNoticeBar.Visibility = Visibility.Visible;
    }

    /// <summary>
    /// « Installer et redémarrer » — the user's decision, not ours.
    ///
    /// <para>⚠️ The download already happened, silently, so this is only the swap-and-restart. It is deliberately
    /// the ONLY thing that replaces a running APEXA outside the version wall: an update applied on somebody's
    /// behalf mid-appointment is the interruption this product avoids everywhere else.</para>
    ///
    /// <para>⚠️ Nothing after <c>ApplyAndRestart</c> runs when it succeeds — the process is replaced. A failure
    /// leaves the strip and the button as they were, because a staged update stays staged and retrying costs
    /// nothing.</para>
    /// </summary>
    private void InstallUpdate_Click(object sender, RoutedEventArgs e)
    {
        if (_stagedUpdate is null || _updateInProgress)
        {
            return;
        }

        _updateInProgress = true;
        UpdateNoticeDownloadButton.IsEnabled = false;
        UpdateNoticeText.Text = "Installation…";

        if (ShellUpdater.ApplyAndRestart(_stagedUpdate))
        {
            return; // The process is being replaced.
        }

        _updateInProgress = false;
        UpdateNoticeDownloadButton.IsEnabled = true;
        UpdateNoticeText.Text =
            "L'installation n'a pas pu démarrer. La mise à jour reste téléchargée — vous pouvez réessayer.";
    }

    private void DismissUpdateNotice_Click(object sender, RoutedEventArgs e)
    {
        _noticeDismissedForVersion = _latestKnownVersion;
        UpdateNoticeBar.Visibility = Visibility.Collapsed;
    }
}
