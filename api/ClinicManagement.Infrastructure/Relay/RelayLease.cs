using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json;
using ClinicManagement.Application.Features.Relay;
using ClinicManagement.Domain.Services;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Relay;

/// <summary>What <c>.local/relay-lease.json</c> holds: the last ack this PC received, and whether it holds the saves.</summary>
public sealed record RelayLeaseState
{
    /// <summary>The id of the last ack received — echoed on every heartbeat, which is how the cloud's clock moves (D14).</summary>
    public long LastAckSeq { get; init; }

    /// <summary>Whether that ack said « armé »: the PC may take over after a cut only if it did (AC-3.8).</summary>
    public bool LastAckArmed { get; init; }

    /// <summary>When that ack arrived, on this PC's wall clock (used only across a restart, capped by uptime).</summary>
    public DateTime? LastAckReceivedAtUtc { get; init; }

    /// <summary>Since when this PC holds the cabinet's saves (D13); null while it follows the cloud.</summary>
    public DateTime? HoldingSinceUtc { get; init; }

    /// <summary>The ack the takeover happened under — the last word the cloud had sent.</summary>
    public long HoldingUnderAckSeq { get; init; }

    /// <summary>
    /// Since when this PC keeps work saved during a cut that never reached the cloud — set when the cloud took the
    /// cabinet back while this PC held it (AC-8.6). Cleared only by the return; until then nothing may erase this copy.
    /// </summary>
    public DateTime? UnreturnedSinceUtc { get; init; }

    // ---- the return (D18) ------------------------------------------------------------------------------------------

    /// <summary>The handback under way. A repeat of it is a no-op on the cloud; a new id once saves were taken again.</summary>
    public Guid? HandbackId { get; init; }

    /// <summary>While set, this PC refuses saves (AC-5.2): what it reads for the cloud must be all there is.</summary>
    public DateTime? HandbackStartedAtUtc { get; init; }

    /// <summary>The first attempt of this cut's return; reported, so admins and the vendor hear of one stuck 15 min (AC-5.9).</summary>
    public DateTime? ReturnFirstTriedAtUtc { get; init; }

    /// <summary>
    /// Phase 2: the cloud applied this handback and this PC stopped holding; it says so on every heartbeat until the cloud
    /// answers that it holds the cabinet's saves again.
    /// </summary>
    public Guid? ReturnedHandbackId { get; init; }

    /// <summary>
    /// D20: why the cloud stopped answering, as this PC judged it — <c>internet</c> (the box answers, the internet does
    /// not) or <c>cloud</c> (the internet answers, the cloud does not: EC-20). Meaningful only while holding.
    /// </summary>
    public string? CutCause { get; init; }

    // ---- the clock (D20b) ------------------------------------------------------------------------------------------

    /// <summary>When this PC last set Windows' clock from the cloud's, and by how many seconds it was off (EC-10).</summary>
    public DateTime? ClockCorrectedAtUtc { get; init; }

    public int? ClockCorrectedBySeconds { get; init; }

    /// <summary>
    /// D20b: the clock is wrong and this PC could not set it — said on every heartbeat, and the PC does not take over (FR-3:
    /// during a cut, dates must follow the cloud's time). Cleared by the first answer that finds the clock right.
    /// </summary>
    public string? ClockError { get; init; }
}

/// <summary>
/// The PC de secours's half of the write lease (<c>clinic-pc-copy</c> D13, D14): the last ack it received, and whether
/// it holds the cabinet's saves — in memory for the gate and the copy loop, on disk so a restart during a cut resumes in
/// charge (AC-3.11).
///
/// <para>⚠️ <b>Not in <c>relay-state.json</c>.</b> The copy loop rewrites that file from the copy it loaded at the start
/// of its tick, and the lease moves <i>during</i> a tick (a pulse, a takeover): saved there, it would be put back by the
/// tick's next save — and a PC that forgets it holds the cabinet's work would follow the cloud again over it. Here every
/// change is made under one lock, from memory, and written before it is true.</para>
///
/// <para>⚠️ An unreadable file reads as <b>holding</b>: forgetting would let the copy loop overwrite the cut's work,
/// while holding by mistake only keeps the cloud read-only until somebody looks.</para>
///
/// <para>Every heartbeat goes through <see cref="ExchangeAsync"/> — one at a time (the cloud refuses two concurrent
/// saves of one PC's row), bounded by <see cref="ExchangeTimeout"/>, and recorded: an ack resets the takeover clock on
/// the monotonic clock, and an exchange that brought none is what <see cref="RelayLeaseKeeper"/> needs before it may
/// conclude the cloud is gone rather than that this PC was busy.</para>
/// </summary>
public sealed class RelayLease
{
    public const string FileName = "relay-lease.json";

    private const int ReadAttempts = 5;

    /// <summary>A heartbeat is a few hundred bytes: one not answered in this long is a cloud that is not answering.</summary>
    public static readonly TimeSpan ExchangeTimeout = TimeSpan.FromSeconds(15);

    /// <summary>A copy tick busy longer than this (a big radiograph, a re-seed) gets a heartbeat beside it.</summary>
    public static readonly TimeSpan PulseAfter = TimeSpan.FromSeconds(20);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private readonly string _path;
    private readonly IRelaySystemClock? _clock;
    private readonly Func<DateTime> _utcNow;
    private readonly Func<TimeSpan> _monotonic;
    private readonly TimeSpan _exchangeTimeout;
    private readonly object _gate = new();
    private bool _applying;
    private readonly SemaphoreSlim _exchange = new(1, 1);
    private RelayLeaseState _state;
    private TimeSpan? _lastAckAt;
    private TimeSpan? _lastExchangeAt;
    private bool _unansweredSinceAck;

    // The current run of unanswered exchanges, on both clocks: a gap longer than StreakGap between two of them (the PC
    // slept, or the process was paused) starts a new run — a failure from before a sleep says nothing about now.
    private TimeSpan? _streakStartMono;
    private TimeSpan? _lastFailMono;
    private DateTime? _lastFailWall;

    /// <summary>Two unanswered exchanges further apart than this are not one cut (heartbeats run every ~10 s).</summary>
    public static readonly TimeSpan StreakGap = TimeSpan.FromSeconds(60);

    /// <summary>How long the cloud must stay silent while this PC is AWAKE before the button is offered.</summary>
    public static readonly TimeSpan SilentAwakeFor = TimeSpan.FromSeconds(20);

    /// <summary>A press of « Travailler sur le PC de secours » older than this is forgotten (the keeper ticks every 5 s).</summary>
    public static readonly TimeSpan RequestValidFor = TimeSpan.FromSeconds(30);

    private volatile bool _offered;
    private TimeSpan? _requestedAt;

    /// <summary>The button may be shown: the copy is sound and ready, and the cloud is silent (set by the keeper).</summary>
    public bool TakeoverOffered => _offered && !IsHolding;

    internal void SetOffered(bool offered)
    {
        _offered = offered;
        if (!offered)
        {
            lock (_gate)
            {
                _requestedAt = null;
            }
        }
    }

    /// <summary>Somebody pressed the button: the keeper takes over on its next tick if it still may. False if not offered.</summary>
    public bool RequestTakeover()
    {
        lock (_gate)
        {
            if (!_offered || _state.HoldingSinceUtc is not null)
            {
                return false;
            }

            _requestedAt = _monotonic();
            return true;
        }
    }

    internal bool TakeTakeoverRequest()
    {
        lock (_gate)
        {
            var requested = _requestedAt is { } at && _monotonic() - at <= RequestValidFor;
            _requestedAt = null;
            return requested;
        }
    }

    /// <param name="clock">
    /// D20b: the machine clock this PC sets from the cloud's. ⚠️ Null means « never set it » — the default, so that no test
    /// and no tool can move a developer's clock; only the PC de secours's own registration passes the Windows one.
    /// </param>
    public RelayLease(
        string? localDir = null, Func<DateTime>? utcNow = null, Func<TimeSpan>? monotonic = null, TimeSpan? exchangeTimeout = null,
        IRelaySystemClock? clock = null)
    {
        _clock = clock;
        _path = Path.Combine(localDir ?? LocalInstallPaths.LocalDir, FileName);
        _utcNow = utcNow ?? (() => DateTime.UtcNow);
        _monotonic = monotonic ?? SinceProcessStart();
        _exchangeTimeout = exchangeTimeout ?? ExchangeTimeout;
        _state = Load(_path);
    }

    public RelayLeaseState Current
    {
        get
        {
            lock (_gate)
            {
                return _state;
            }
        }
    }

    /// <summary>This PC holds the cut — accepting saves, or handing them back (D18).</summary>
    public bool IsHolding => Current.HoldingSinceUtc is not null;

    /// <summary>The gate's and the net's question: this PC takes the cabinet's saves right now.</summary>
    public bool AcceptsSaves => Current is { HoldingSinceUtc: not null, HandbackStartedAtUtc: null };

    /// <summary>D18: the cut's work is being read and sent; every save is refused until it lands or is given up.</summary>
    public bool IsHandingBack => Current is { HoldingSinceUtc: not null, HandbackStartedAtUtc: not null };

    public DateTime? HoldingSinceUtc => Current.HoldingSinceUtc;

    /// <summary>
    /// This copy holds work the cloud never received — while holding, or after the cloud took the cabinet back. Erasing
    /// it or pairing over it would lose that work for good, so both refuse (AC-7.3: it is « À reprendre »).
    /// </summary>
    public bool HoldsUnreturnedWork => Current is { } state && (state.HoldingSinceUtc is not null || state.UnreturnedSinceUtc is not null);

    /// <summary>An exchange since the last ack brought no ack — the cloud was asked and did not answer.</summary>
    public bool UnansweredSinceLastAck
    {
        get
        {
            lock (_gate)
            {
                return _unansweredSinceAck;
            }
        }
    }

    /// <summary>
    /// The cloud has been asked and silent for <see cref="SilentAwakeFor"/> of this PC's awake time, the last time only
    /// moments ago. False after a sleep until the cloud has been asked again — and for 45 s more if it still does not
    /// answer (prod, 2026-10-12: a laptop woke after 14 h and took the saves before its Wi-Fi had reconnected).
    /// </summary>
    public bool SilentLongEnoughAwake
    {
        get
        {
            lock (_gate)
            {
                if (!_unansweredSinceAck || _streakStartMono is not { } start || _lastFailMono is not { } lastMono
                    || _lastFailWall is not { } lastWall)
                {
                    return false;
                }

                var mono = _monotonic();
                var recent = mono - lastMono <= StreakGap && _utcNow() - lastWall <= StreakGap;
                return recent && lastMono - start >= SilentAwakeFor - StreakSlack;
            }
        }
    }

    // A run is measured between its first and last failure; heartbeats are ~10 s apart, so allow one interval.
    private static readonly TimeSpan StreakSlack = TimeSpan.FromSeconds(10);

    /// <summary>The lease's monotonic clock — never moved by a wall-clock correction (D20b), so intervals stay true.</summary>
    public TimeSpan Monotonic => _monotonic();

    /// <summary>How long since an exchange last started; null before the first.</summary>
    public TimeSpan? SinceLastExchange
    {
        get
        {
            lock (_gate)
            {
                return _lastExchangeAt is { } at ? _monotonic() - at : null;
            }
        }
    }

    /// <summary>How long since the last ack arrived, never over-counted (<see cref="ClinicWriteLease.SinceLastAckReceived"/>).</summary>
    public TimeSpan SinceLastAckReceived()
    {
        lock (_gate)
        {
            var now = _monotonic();
            return ClinicWriteLease.SinceLastAckReceived(
                _utcNow(), _state.LastAckReceivedAtUtc, _lastAckAt is { } at ? now - at : null, now);
        }
    }

    /// <summary>One heartbeat, alone and bounded; its ack (or the lack of one) is recorded before the caller sees it.</summary>
    public async Task<RelayCall<RelayHeartbeatAck>> ExchangeAsync(
        Func<CancellationToken, Task<RelayCall<RelayHeartbeatAck>>> heartbeat, CancellationToken cancellationToken)
    {
        await _exchange.WaitAsync(cancellationToken);
        try
        {
            TimeSpan sentAt;
            lock (_gate)
            {
                sentAt = _monotonic();
                _lastExchangeAt = sentAt;
            }

            RelayCall<RelayHeartbeatAck> call;
            using (var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                bounded.CancelAfter(_exchangeTimeout);
                try
                {
                    call = await heartbeat(bounded.Token);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    call = new RelayCall<RelayHeartbeatAck>(RelayCallStatus.Unreachable, null, "Le cloud n'a pas répondu à temps.");
                }
            }

            if (call.IsOk)
            {
                if (call.Value!.AckSeq > 0)
                {
                    Received(call.Value.AckSeq, call.Value.Armed);
                }

                KeepClock(call.Value.CloudTimeUtc, _monotonic() - sentAt);
            }
            else if (call.Status is not (RelayCallStatus.Released or RelayCallStatus.Unknown))
            {
                lock (_gate)
                {
                    _unansweredSinceAck = true;
                    var mono = _monotonic();
                    var wall = _utcNow();
                    if (_lastFailMono is not { } lastMono || _lastFailWall is not { } lastWall
                        || mono - lastMono > StreakGap || wall - lastWall > StreakGap)
                    {
                        _streakStartMono = mono;
                    }

                    _lastFailMono = mono;
                    _lastFailWall = wall;
                }
            }

            return call;
        }
        finally
        {
            _exchange.Release();
        }
    }

    /// <summary>
    /// D20b (FR-3, EC-10): an answer says what time the cloud has. More than 30 s apart on a quick answer, Windows' clock
    /// is set to the cloud's — the server reads its wall clock in hundreds of places (dates, the caisse's day, the
    /// authenticator codes), so the one clock is corrected rather than each reader. Cannot set it: said, and no takeover.
    /// The lease's own timings run on the monotonic clock, so moving the wall clock moves none of them.
    /// </summary>
    private void KeepClock(DateTime cloudUtc, TimeSpan roundTrip)
    {
        if (cloudUtc == default || RelayClockRules.Offset(cloudUtc, _utcNow(), roundTrip) is not { } offset)
        {
            return;
        }

        if (!RelayClockRules.IsWrong(offset))
        {
            lock (_gate)
            {
                if (_state.ClockError is not null)
                {
                    Write(_state with { ClockError = null });
                }
            }

            return;
        }

        if (_clock is null)
        {
            return;
        }

        var seconds = (int)Math.Round(offset.TotalSeconds);
        var off = Application.Features.Relay.RelayLabels.ClockOffset(seconds);
        if (_clock.TrySet(_utcNow() + offset, out var error))
        {
            lock (_gate)
            {
                Write(_state with { ClockCorrectedAtUtc = _utcNow(), ClockCorrectedBySeconds = seconds, ClockError = null });
            }

            return;
        }

        lock (_gate)
        {
            Write(_state with
            {
                ClockError = $"L'horloge de ce PC est fausse de {off} et il ne peut pas la remettre à l'heure du cloud : {error}",
            });
        }
    }

    /// <summary>D20: records why the cloud is silent — said on every screen of the PC while it holds (AC-3.4).</summary>
    public void RecordCutCause(string cause)
    {
        lock (_gate)
        {
            if (_state.CutCause != cause)
            {
                Write(_state with { CutCause = cause });
            }
        }
    }

    /// <summary>Takes the cabinet's saves. Written to disk before it is true in memory, so no write is accepted unrecorded.</summary>
    /// <summary>
    /// Review finding 13: a copy write (catch-up batch, re-seed) is running. A takeover waits for it, and no copy write
    /// starts once this PC holds — so the cloud's rows never overwrite what the cabinet saves here during a cut.
    /// </summary>
    public bool IsApplying
    {
        get
        {
            lock (_gate)
            {
                return _applying;
            }
        }
    }

    /// <summary>False when this PC holds the cabinet's saves (or another write runs): the cloud's rows must not apply.</summary>
    public bool TryBeginApply()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is not null || _applying)
            {
                return false;
            }

            _applying = true;
            return true;
        }
    }

    public void EndApply()
    {
        lock (_gate)
        {
            _applying = false;
        }
    }

    /// <returns>True when this PC holds the cabinet's saves afterwards; false while a copy write is still running.</returns>
    public bool TakeOver()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is not null)
            {
                return true;
            }

            if (_applying)
            {
                return false;
            }

            // A return still awaiting the cloud's word is moot: this new cut is what the next return will release.
            Write(_state with { HoldingSinceUtc = _utcNow(), HoldingUnderAckSeq = _state.LastAckSeq, ReturnedHandbackId = null, CutCause = null });
            return true;
        }
    }

    /// <summary>
    /// Stops accepting the cabinet's saves because the cloud took it back (retired, lost, promoted) — the work saved here
    /// meanwhile is kept, and marked as never returned. The return proper (D18) arrives in a later slice.
    /// </summary>
    public void End()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is not { } since)
            {
                return;
            }

            Write(_state with
            {
                HoldingSinceUtc = null,
                HoldingUnderAckSeq = 0,
                UnreturnedSinceUtc = _state.UnreturnedSinceUtc ?? since,
                HandbackId = null,
                HandbackStartedAtUtc = null,
                ReturnFirstTriedAtUtc = null,
            });
        }
    }

    /// <summary>
    /// D18: from now this PC refuses saves while it reads the cut and sends it. Returns the handback's id — the same one
    /// after a restart mid-way (nothing was saved meanwhile), a new one once saves were taken again.
    /// </summary>
    public Guid BeginHandback()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is null)
            {
                throw new InvalidOperationException("Ce PC de secours ne tient aucune coupure à rendre.");
            }

            if (_state.HandbackStartedAtUtc is not null && _state.HandbackId is { } running)
            {
                return running;
            }

            var id = _state.HandbackId ?? Guid.NewGuid();
            var now = _utcNow();
            Write(_state with { HandbackId = id, HandbackStartedAtUtc = now, ReturnFirstTriedAtUtc = _state.ReturnFirstTriedAtUtc ?? now });
            return id;
        }
    }

    /// <summary>
    /// The return did not land: saves are taken again (AC-5.9). The id is dropped, so the next attempt cannot be mistaken
    /// for this one — the cloud may have applied it, and what is saved from now must travel too.
    /// </summary>
    public void AbortHandback()
    {
        lock (_gate)
        {
            if (_state.HandbackStartedAtUtc is null && _state.HandbackId is null)
            {
                return;
            }

            Write(_state with { HandbackId = null, HandbackStartedAtUtc = null });
        }
    }

    /// <summary>The return cannot even start (the cloud runs another build): counted as stuck from now (AC-5.9).</summary>
    public void MarkReturnBlocked()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is not null && _state.ReturnFirstTriedAtUtc is null)
            {
                Write(_state with { ReturnFirstTriedAtUtc = _utcNow() });
            }
        }
    }

    /// <summary>
    /// D18 phase 1 landed: the cloud holds the cut. This PC stops holding — and keeps saying which handback it was until
    /// the cloud confirms it took the saves back (phase 2).
    /// </summary>
    public void CompleteReturn(Guid handbackId)
    {
        lock (_gate)
        {
            Write(_state with
            {
                HoldingSinceUtc = null,
                HoldingUnderAckSeq = 0,
                UnreturnedSinceUtc = null,
                HandbackId = null,
                HandbackStartedAtUtc = null,
                ReturnFirstTriedAtUtc = null,
                ReturnedHandbackId = handbackId,
            });
        }
    }

    /// <summary>
    /// The cloud says the cut this PC holds was already taken back, and the cut holds no work (the caller read it): there
    /// is nothing to return, so this PC stops holding and copies again. Only from « handing back », so no save landed
    /// between that read and this.
    /// </summary>
    public void DropStaleCut(Guid handbackId)
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is null || _state.HandbackId != handbackId || _state.HandbackStartedAtUtc is null)
            {
                return;
            }

            Write(_state with
            {
                HoldingSinceUtc = null,
                HoldingUnderAckSeq = 0,
                HandbackId = null,
                HandbackStartedAtUtc = null,
                ReturnFirstTriedAtUtc = null,
                CutCause = null,
            });
        }
    }

    /// <summary>US-7: the overruled cut's work is listed « À reprendre » on the cloud — nothing here is unreturned any more.</summary>
    public void ForgetUnreturned()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is null && _state.UnreturnedSinceUtc is not null)
            {
                Write(_state with { UnreturnedSinceUtc = null });
            }
        }
    }

    /// <summary>Phase 2 confirmed: the cloud holds the cabinet's saves again.</summary>
    public void ForgetReturned(Guid handbackId)
    {
        lock (_gate)
        {
            if (_state.ReturnedHandbackId == handbackId)
            {
                Write(_state with { ReturnedHandbackId = null });
            }
        }
    }

    /// <summary>A new pairing starts unarmed, under no ack. Refused while this copy holds work the cloud never received.</summary>
    public void ResetForNewPairing()
    {
        lock (_gate)
        {
            if (_state.HoldingSinceUtc is not null || _state.UnreturnedSinceUtc is not null)
            {
                throw new InvalidOperationException(RelayRefusals.CutWorkKept);
            }

            Write(new RelayLeaseState());
            _lastAckAt = null;
            _unansweredSinceAck = false;
            _streakStartMono = _lastFailMono = null;
            _lastFailWall = null;
        }
    }

    private void Received(long seq, bool armed)
    {
        lock (_gate)
        {
            Write(_state with { LastAckSeq = seq, LastAckArmed = armed, LastAckReceivedAtUtc = _utcNow() });
            _lastAckAt = _monotonic();
            _unansweredSinceAck = false;
            _streakStartMono = _lastFailMono = null;
            _lastFailWall = null;
        }
    }

    private void Write(RelayLeaseState next)
    {
        AtomicFile.Write(_path, JsonSerializer.Serialize(next, Json));
        _state = next;
    }

    private static Func<TimeSpan> SinceProcessStart()
    {
        var start = Stopwatch.GetTimestamp();
        return () => Stopwatch.GetElapsedTime(start);
    }

    private static RelayLeaseState Load(string path)
    {
        if (!File.Exists(path))
        {
            return new RelayLeaseState();
        }

        // A file held for a moment (an antivirus scanning it at service start) is read again before it counts as unreadable:
        // « unreadable » means « holding since 1970 », and that stopped one cabinet's copy for 13 days (2026-11-16).
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return JsonSerializer.Deserialize<RelayLeaseState>(File.ReadAllText(path), Json) ?? Unreadable();
            }
            catch (IOException) when (attempt < ReadAttempts)
            {
                Thread.Sleep(50 * attempt);
            }
            catch (Exception ex) when (ex is JsonException or IOException)
            {
                return Unreadable();
            }
        }

        static RelayLeaseState Unreadable() => new() { HoldingSinceUtc = DateTime.UnixEpoch };
    }
}

/// <summary>Whether the cabinet's internet box answers this PC (AC-6.6): a PC cut off from it must never take over.</summary>
public interface IRelayBoxProbe
{
    Task<bool> AnswersAsync(CancellationToken cancellationToken);
}

/// <summary>
/// The box is the default gateway of an adapter that is up. It answers when it replies to a ping, or when a TCP
/// connection to it is accepted or actively refused — a refusal is an answer too, and some boxes drop pings. No gateway
/// at all (cable out, Wi-Fi lost) is « no ».
/// </summary>
public sealed class GatewayBoxProbe : IRelayBoxProbe
{
    private static readonly TimeSpan PingTimeout = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromMilliseconds(800);
    private static readonly int[] Ports = { 80, 443, 53 };

    private readonly ILogger _logger;

    public GatewayBoxProbe(ILogger logger)
    {
        _logger = logger;
    }

    public async Task<bool> AnswersAsync(CancellationToken cancellationToken)
    {
        var gateways = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(n => n.GetIPProperties().GatewayAddresses.Select(g => g.Address))
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !a.Equals(IPAddress.Any))
            .Distinct()
            .ToList();

        foreach (var gateway in gateways)
        {
            if (await PingsAsync(gateway) || await AcceptsOrRefusesAsync(gateway, cancellationToken))
            {
                return true;
            }
        }

        _logger.LogWarning("PC de secours: the cabinet's box does not answer ({Count} gateway(s)).", gateways.Count);
        return false;
    }

    private static async Task<bool> PingsAsync(IPAddress gateway)
    {
        try
        {
            using var ping = new Ping();
            return (await ping.SendPingAsync(gateway, (int)PingTimeout.TotalMilliseconds)).Status == IPStatus.Success;
        }
        catch (Exception ex) when (ex is PingException or PlatformNotSupportedException or InvalidOperationException
                                       or UnauthorizedAccessException)
        {
            // A ping that cannot be sent at all (no ping utility, no raw-socket right) is not « no box »: the TCP check
            // below still runs. Escaping here failed the whole takeover decision — found by relay-roundtrip (D26).
            return false;
        }
    }

    private static async Task<bool> AcceptsOrRefusesAsync(IPAddress gateway, CancellationToken cancellationToken)
    {
        foreach (var port in Ports)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(ConnectTimeout);
            using var client = new TcpClient(AddressFamily.InterNetwork);
            try
            {
                await client.ConnectAsync(gateway, port, timeout.Token);
                return true;
            }
            catch (SocketException ex) when (ex.SocketErrorCode == SocketError.ConnectionRefused)
            {
                return true;
            }
            catch (Exception ex) when (ex is SocketException or OperationCanceledException)
            {
                if (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
            }
        }

        return false;
    }
}

/// <summary>
/// The PC's takeover, every few seconds (<c>clinic-pc-copy</c> FR-3, D13). ⚠️ <b>Never on its own</b> (owner,
/// 2026-10-12): it OFFERS « Travailler sur le PC de secours » when the copy is seeded and not stopped, the last ack said
/// « armé », the clock is right, and the cloud has been asked and silent for <see cref="RelayLease.SilentAwakeFor"/>
/// of awake time — box or no box (a power cut darkens the box too). It takes over only once somebody pressed it.
///
/// <para>⚠️ « Asked and not answered, while awake » is what a clock alone cannot give: a laptop that slept 14 h has an
/// old ack without the cloud being gone (prod, 2026-10-12, when the takeover was still automatic).</para>
/// </summary>
public sealed class RelayLeaseKeeper
{
    private readonly RelayLease _lease;
    private readonly RelayFollowerStateStore _states;
    private readonly IRelayBoxProbe _box;
    private readonly ILogger _logger;

    /// <summary>D20: while holding, the cause of the cut is judged again this often — the internet may return before the cloud.</summary>
    public static readonly TimeSpan CauseEvery = TimeSpan.FromSeconds(30);

    private readonly Application.Common.Interfaces.IInternetProbe? _internet;
    private TimeSpan? _causeCheckedAt;

    public RelayLeaseKeeper(
        RelayLease lease, RelayFollowerStateStore states, IRelayBoxProbe box, ILogger logger,
        Application.Common.Interfaces.IInternetProbe? internet = null)
    {
        _lease = lease;
        _states = states;
        _box = box;
        _logger = logger;
        _internet = internet;
    }

    /// <summary>
    /// D20 (AC-3.4, EC-20): the box answered (that is why this PC holds) — so if the public internet answers too, it is the
    /// cloud that is down, « Le cloud est injoignable »; otherwise « Internet coupé ».
    /// </summary>
    private async Task JudgeCauseAsync(CancellationToken cancellationToken)
    {
        if (_internet is null)
        {
            return;
        }

        _causeCheckedAt = _lease.Monotonic;
        try
        {
            var cause = await _internet.IsInternetReachableAsync(cancellationToken) ? RelayCutCauses.Cloud : RelayCutCauses.Internet;
            _lease.RecordCutCause(cause);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "PC de secours: the cause of the cut could not be judged.");
        }
    }

    /// <summary>One decision; true when this PC took the cabinet's saves just now.</summary>
    public async Task<bool> TickAsync(CancellationToken cancellationToken)
    {
        var state = _states.Load();

        if (_lease.IsHolding)
        {
            // Timed on the monotonic clock: D20b may move Windows' clock by hours while this PC holds.
            if (!_lease.IsHandingBack && (_causeCheckedAt is not { } at || _lease.Monotonic - at >= CauseEvery))
            {
                await JudgeCauseAsync(cancellationToken);
            }

            // The cloud took the cabinet back while this PC held it (« Retirer », « perdu ou volé », a promotion): the
            // cut's work stays here, readable by the administrators, and this PC stops accepting saves. The return
            // proper arrives with D18.
            if (state.Released || state.ErasedAtUtc is not null)
            {
                _logger.LogWarning("PC de secours: released while holding the cabinet's saves; it stops accepting them.");
                _lease.End();
            }

            return false;
        }

        var ack = _lease.Current;
        // D20b: a PC whose clock is wrong and stays wrong never takes over — its dates would not be the cloud's.
        var offered = !state.Released && state.ErasedAtUtc is null && state.RowsSeeded && state.StoppedReason is null
                      && ack.ClockError is null && ack.LastAckArmed && ack.LastAckReceivedAtUtc is not null
                      && _lease.UnansweredSinceLastAck && _lease.SilentLongEnoughAwake && !_lease.IsApplying;
        _lease.SetOffered(offered);
        if (!offered || !_lease.TakeTakeoverRequest())
        {
            return false;
        }

        var since = _lease.SinceLastAckReceived();
        if (!_lease.TakeOver())
        {
            _logger.LogWarning("PC de secours: the takeover waits for a copy write still running; press again in a moment.");
            return false;
        }

        await JudgeCauseAsync(cancellationToken);
        _logger.LogWarning(
            "PC de secours: « Travailler sur le PC de secours » pressed, {Seconds} s after the cloud's last answer — this PC now holds the cabinet's saves.",
            (int)since.TotalSeconds);
        return true;
    }
}

/// <summary>D20: the two causes of a cut a PC de secours tells apart (<see cref="RelayLeaseState.CutCause"/>).</summary>
public static class RelayCutCauses
{
    public const string Internet = "internet";
    public const string Cloud = "cloud";
}
