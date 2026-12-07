using ClinicManagement.API.BackgroundJobs;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Api;

/// <summary>
/// The minutely pass that moves a visit to « En cours » once its own slot has begun.
///
/// <para><b>Every instant here is a fixed literal.</b> The whole behaviour is a clock boundary, which is why the
/// job takes « now » as a parameter — a fixture built from <c>DateTime.UtcNow</c> agrees with a clock-reading
/// implementation by construction and additionally passes or fails depending on when the suite runs
/// (<c>ClinicClockTests</c>' standing lesson).</para>
///
/// <para><b>The selection itself is the repository's</b>, and half of it is SQL, so this class holds what the
/// repository cannot: that the pass asks for the right window, only ever moves a visit <i>forward</i>, saves and
/// broadcasts per clinic, and survives one clinic failing. The window predicate is proven separately by
/// <c>AppointmentProgressQueryTranslationTests</c>.</para>
/// </summary>
public class AppointmentProgressJobTests
{
    private static readonly DateTime Now = new(2026, 8, 14, 14, 16, 0, DateTimeKind.Utc);
    private static readonly Guid ClinicA = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid ClinicB = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    /// <summary>The user's own case: booked 14:00→15:00, and it is 14:16.</summary>
    private static Appointment RunningNow(Guid clinicId) =>
        new(Guid.NewGuid(), clinicId, Guid.NewGuid(), null,
            new DateTime(2026, 8, 14, 14, 0, 0, DateTimeKind.Utc), TimeSpan.FromHours(1));

    private sealed class Harness
    {
        public Mock<IAppointmentRepository> Appointments { get; } = new();
        public Mock<IDentalRecordRepository> DentalRecords { get; } = new();
        public Mock<IUnitOfWork> UnitOfWork { get; } = new();
        public Mock<IRealtimeNotifier> Realtime { get; } = new();
        public Mock<IAuditActorProvider> AuditActor { get; } = new();

        // The real scope, not a mock: `UseSystemWide` is the declaration the query filters refuse without, and a
        // mock would accept a job that never made it.
        public TenantScope TenantScope { get; } = new(NullLogger<TenantScope>.Instance);

        public TimeSpan? LongestVisitAskedFor { get; private set; }

        public ClinicManagement.UnitTests.Common.TestFence Fence { get; set; } = ClinicManagement.UnitTests.Common.TestFence.None;

        public Harness(params Appointment[] running)
        {
            Appointments
                .Setup(r => r.GetRunningNotStartedAsync(Now, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
                .Callback<DateTime, TimeSpan, CancellationToken>((_, window, _) => LongestVisitAskedFor = window)
                .ReturnsAsync(running);
        }

        public AppointmentProgressJob Job() => new(
            Appointments.Object,
            DentalRecords.Object,
            UnitOfWork.Object,
            Realtime.Object,
            AuditActor.Object,
            TenantScope,
            Fence,
            DemoBuilds,
            NullLogger<AppointmentProgressJob>.Instance);

        public DemoCabinetBuilds DemoBuilds { get; } = new();
    }

    // ── The end-of-séance pass ──────────────────────────────────────────────────────────────────────────────

    private static readonly DateTime AfterTheSlot = new(2026, 8, 14, 15, 5, 0, DateTimeKind.Utc);

    /// <summary>A 14:00→15:00 visit, read at 15:05 — the slot has ended and nobody has closed it.</summary>
    private static Appointment Elapsed(Guid clinicId, Guid? patientId, AppointmentStatus status = AppointmentStatus.InProgress)
    {
        var appointment = new Appointment(
            Guid.NewGuid(), clinicId, patientId, null,
            new DateTime(2026, 8, 14, 14, 0, 0, DateTimeKind.Utc), TimeSpan.FromHours(1));
        if (status == AppointmentStatus.InProgress)
        {
            appointment.Start();
        }

        return appointment;
    }

    private static Harness ClosingHarness(params Appointment[] elapsed)
    {
        var harness = new Harness();
        harness.Appointments
            .Setup(r => r.GetElapsedOpenAsync(AfterTheSlot, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(elapsed);
        harness.DentalRecords
            .Setup(r => r.GetAppointmentLinksAsync(
                It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<(Guid, Guid, decimal)>());
        return harness;
    }

    private static void HasFiche(Harness harness, Guid clinicId, params Appointment[] documented) =>
        harness.DentalRecords
            .Setup(r => r.GetAppointmentLinksAsync(
                clinicId, It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(documented.Select(a => (a.Id, Guid.NewGuid(), 80m)).ToList());

    // A visit nobody documented keeps its presence question open: « Séance passée », as before this feature.
    [Fact]
    public async Task A_Visit_Without_A_Fiche_Becomes_Seance_Passee()
    {
        var visit = Elapsed(ClinicA, Guid.NewGuid());
        var harness = ClosingHarness(visit);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        Assert.Equal(AppointmentStatus.AwaitingClosure, visit.Status);
    }

    // The headline of `seance-au-fauteuil`: a fiche filled DURING the séance no longer closes the visit on its first
    // save, so the end of the séance is where it becomes « Terminé » — the fiche already answered « venu ? ».
    [Fact]
    public async Task A_Visit_With_A_Fiche_Becomes_Termine_At_The_End_Of_Its_Seance()
    {
        var documented = Elapsed(ClinicA, Guid.NewGuid());
        var undocumented = Elapsed(ClinicA, Guid.NewGuid());
        var harness = ClosingHarness(documented, undocumented);
        HasFiche(harness, ClinicA, documented);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        Assert.Equal(AppointmentStatus.Completed, documented.Status);
        Assert.Equal(AppointmentStatus.AwaitingClosure, undocumented.Status);
        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicA, "appointments", It.IsAny<CancellationToken>()), Times.Once);
    }

    // A « créneau occupé » has no patient and nobody to ask about; it closes outright, fiche or not.
    [Fact]
    public async Task A_Blocked_Slot_Is_Closed_Without_Asking_For_Fiches()
    {
        var blocked = Elapsed(ClinicA, patientId: null);
        var harness = ClosingHarness(blocked);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        Assert.Equal(AppointmentStatus.Completed, blocked.Status);
        harness.DentalRecords.Verify(
            r => r.GetAppointmentLinksAsync(
                It.IsAny<Guid>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    // One fiche read per clinic per pass, scoped to that clinic and bounded by its visits — never one per visit.
    [Fact]
    public async Task Fiches_Are_Read_Once_Per_Clinic_For_That_Clinics_Visits()
    {
        var a1 = Elapsed(ClinicA, Guid.NewGuid());
        var a2 = Elapsed(ClinicA, Guid.NewGuid());
        var b1 = Elapsed(ClinicB, Guid.NewGuid());
        var harness = ClosingHarness(a1, a2, b1);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        harness.DentalRecords.Verify(
            r => r.GetAppointmentLinksAsync(
                ClinicA,
                It.Is<IReadOnlyCollection<Guid>>(ids => ids.Count == 2 && ids.Contains(a1.Id) && ids.Contains(a2.Id)),
                It.IsAny<CancellationToken>()),
            Times.Once);
        harness.DentalRecords.Verify(
            r => r.GetAppointmentLinksAsync(
                ClinicB,
                It.Is<IReadOnlyCollection<Guid>>(ids => ids.Count == 1 && ids.Contains(b1.Id)),
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    // [demo-cabinet FR-6] A demo cabinet being built is left alone — its past visits are the seed's to close, and a
    // tick racing it fails the fiche's own completion. The others go on, and the cabinet is reached once it is built.
    [Fact]
    public async Task A_Demo_Cabinet_Being_Built_Is_Skipped_Until_It_Is_Built()
    {
        var building = RunningNow(ClinicA);
        var other = RunningNow(ClinicB);
        var harness = new Harness(building, other);

        using (harness.DemoBuilds.Begin(ClinicA))
        {
            await harness.Job().StartRunningAppointments(Now);
        }

        Assert.Equal(AppointmentStatus.Scheduled, building.Status);
        Assert.Equal(AppointmentStatus.InProgress, other.Status);
        Assert.False(harness.DemoBuilds.IsBuilding(ClinicA));

        await harness.Job().StartRunningAppointments(Now);
        Assert.Equal(AppointmentStatus.InProgress, building.Status);
    }

    // [clinic-pc-copy D15] A cabinet whose saves belong to its PC de secours is skipped before anything is touched —
    // the save would be refused, and the rows it left tracked would then fail every later cabinet's. The others go on.
    [Fact]
    public async Task A_Cabinet_On_Its_Pc_De_Secours_Is_Skipped_And_The_Others_Are_Not()
    {
        var fenced = RunningNow(ClinicA);
        var other = RunningNow(ClinicB);
        var harness = new Harness(fenced, other) { Fence = ClinicManagement.UnitTests.Common.TestFence.Of(ClinicA) };

        await harness.Job().StartRunningAppointments(Now);

        Assert.Equal(AppointmentStatus.Scheduled, fenced.Status);
        Assert.Equal(AppointmentStatus.InProgress, other.Status);
        Assert.Contains(ClinicA, harness.Fence.Asked);
        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // The headline: a visit whose slot contains this minute is started.
    [Fact]
    public async Task A_Visit_Whose_Slot_Has_Begun_Is_Moved_To_In_Progress()
    {
        var appointment = RunningNow(ClinicA);
        var harness = new Harness(appointment);

        await harness.Job().StartRunningAppointments(Now);

        Assert.Equal(AppointmentStatus.InProgress, appointment.Status);
        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    // The window is asked for with a real span. A zero or default would silently return nothing every tick, which
    // is indistinguishable from « no visit is running » on every screen.
    [Fact]
    public async Task The_Pass_Asks_For_A_Window_Wide_Enough_To_Hold_A_Visit()
    {
        var harness = new Harness();

        await harness.Job().StartRunningAppointments(Now);

        Assert.NotNull(harness.LongestVisitAskedFor);
        Assert.True(harness.LongestVisitAskedFor >= TimeSpan.FromHours(8));
    }

    // [US-2][R-1] Appointment is clinic-filtered and this pass covers every clinic. Without the declaration it
    // reads nothing anywhere and logs a clean run.
    [Fact]
    public async Task The_Pass_Declares_A_Cross_Clinic_Scope()
    {
        var harness = new Harness();

        await harness.Job().StartRunningAppointments(Now);

        Assert.Equal(TenantScopeKind.SystemWide, harness.TenantScope.Kind);
        Assert.False(string.IsNullOrWhiteSpace(harness.TenantScope.SystemWideReason));
    }

    // [I6] …and names itself, or every row it writes reads « Tâche automatique » with no clue which pass wrote it.
    [Fact]
    public async Task The_Pass_Names_Itself_As_The_Audit_Actor()
    {
        var harness = new Harness();

        await harness.Job().StartRunningAppointments(Now);

        harness.AuditActor.Verify(a => a.RunAs(nameof(AppointmentProgressJob)), Times.Once);
    }

    // A status the domain refuses is skipped rather than thrown through. The repository predicate already
    // excludes these, so this is the guard on the two staying in agreement — a widened read must not take the
    // whole clinic's batch down with an InvalidOperationException.
    [Theory]
    [InlineData(AppointmentStatus.Completed)]
    [InlineData(AppointmentStatus.Cancelled)]
    [InlineData(AppointmentStatus.NoShow)]
    public async Task A_Visit_The_Domain_Will_Not_Start_Is_Skipped_Rather_Than_Thrown_Through(AppointmentStatus status)
    {
        var appointment = RunningNow(ClinicA);
        switch (status)
        {
            case AppointmentStatus.Completed: appointment.Complete(); break;
            case AppointmentStatus.Cancelled: appointment.Cancel("motif"); break;
            case AppointmentStatus.NoShow: appointment.MarkAsNoShow(); break;
        }

        var harness = new Harness(appointment);

        await harness.Job().StartRunningAppointments(Now);

        Assert.Equal(status, appointment.Status);
        // Nothing changed, so nothing is saved and no browser is told to refetch over a no-op.
        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    // An already-started visit is left alone — `Start()` is a no-op there, and saving anyway would write an audit
    // row a minute, for ever, for every visit in progress.
    [Fact]
    public async Task An_Already_Started_Visit_Costs_No_Save()
    {
        var appointment = RunningNow(ClinicA);
        appointment.Start();
        var harness = new Harness(appointment);

        await harness.Job().StartRunningAppointments(Now);

        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    // An empty pass — the ordinary case, minute after minute — touches nothing at all.
    [Fact]
    public async Task A_Pass_With_Nothing_Running_Saves_Nothing_And_Broadcasts_Nothing()
    {
        var harness = new Harness();

        await harness.Job().StartRunningAppointments(Now);

        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    // The broadcast carries the key the appointment COMMANDS emit. A wrong key is a signal nobody listens for,
    // which on screen is indistinguishable from the job not running at all.
    [Fact]
    public async Task Each_Clinic_Is_Told_Its_Appointments_Changed()
    {
        var harness = new Harness(RunningNow(ClinicA));

        await harness.Job().StartRunningAppointments(Now);

        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicA, "appointments", It.IsAny<CancellationToken>()), Times.Once);
    }

    // One save and one broadcast PER CLINIC, not one for the batch: a clinic must never be told to refetch
    // because another clinic's visit started.
    [Fact]
    public async Task Two_Clinics_Are_Saved_And_Broadcast_Separately()
    {
        var harness = new Harness(RunningNow(ClinicA), RunningNow(ClinicB));

        await harness.Job().StartRunningAppointments(Now);

        harness.UnitOfWork.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Exactly(2));
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicA, "appointments", It.IsAny<CancellationToken>()), Times.Once);
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicB, "appointments", It.IsAny<CancellationToken>()), Times.Once);
    }

    // One clinic's failure must not stop the others. Without this the first refused save would silently leave
    // every later clinic on the list unstarted, every minute, with one log line to show for it.
    [Fact]
    public async Task One_Clinic_Failing_Does_Not_Stop_The_Rest()
    {
        var first = RunningNow(ClinicA);
        var second = RunningNow(ClinicB);
        var harness = new Harness(first, second);

        var saves = 0;
        harness.UnitOfWork
            .Setup(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()))
            .Returns(() =>
            {
                saves++;
                return saves == 1
                    ? Task.FromException<int>(new InvalidOperationException("boom"))
                    : Task.FromResult(1);
            });

        await harness.Job().StartRunningAppointments(Now);

        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicB, "appointments", It.IsAny<CancellationToken>()), Times.Once);
        harness.Realtime.Verify(
            r => r.NotifyEntityChangedAsync(ClinicA, "appointments", It.IsAny<CancellationToken>()), Times.Never);
        Assert.Equal(AppointmentStatus.InProgress, second.Status);
    }

    // salle-attente D13: tomorrow, a patient the board called in has his presence answered — he came.
    [Fact]
    public async Task A_Visit_The_Salle_D_Attente_Called_In_Closes_As_Termine_Without_A_Fiche()
    {
        var called = Elapsed(ClinicA, Guid.NewGuid(), AppointmentStatus.Scheduled);
        called.MoveInWaitingRoom(WaitingRoomLane.InChair, new DateTime(2026, 8, 14, 14, 5, 0, DateTimeKind.Utc));
        var harness = ClosingHarness(called);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        Assert.Equal(AppointmentStatus.Completed, called.Status);
        Assert.Null(called.LeftChairAtUtc);
    }

    // Owner, 2026-12-07: a patient merely WAITING becomes « Séance passée » when his slot ends — not « Terminé »
    // (nobody has said the visit happened) and not left on « Prévu », which is what he used to read until midnight.
    [Fact]
    public async Task A_Patient_Still_Waiting_When_His_Slot_Ends_Reads_Seance_Passee()
    {
        var waiting = Elapsed(ClinicA, Guid.NewGuid(), AppointmentStatus.Scheduled);
        waiting.MoveInWaitingRoom(WaitingRoomLane.Waiting, new DateTime(2026, 8, 14, 13, 55, 0, DateTimeKind.Utc));
        var harness = ClosingHarness(waiting);

        await harness.Job().CloseElapsedAppointments(AfterTheSlot);

        Assert.Equal(AppointmentStatus.AwaitingClosure, waiting.Status);
        Assert.Equal(WaitingRoomLane.Waiting, waiting.WaitingRoomLane);
    }
}
