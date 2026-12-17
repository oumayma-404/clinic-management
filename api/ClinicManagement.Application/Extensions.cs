using System.Reflection;
using FluentValidation;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using ClinicManagement.Application.Common.Behaviors;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Application.Features.Dashboard.Readers;
using ClinicManagement.Application.Features.Demo;

namespace ClinicManagement.Application;

public static class Extensions
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddMediatR(cfg => cfg.RegisterServicesFromAssembly(Assembly.GetExecutingAssembly()));

        services.AddValidatorsFromAssembly(Assembly.GetExecutingAssembly());

        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>));
        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(LoggingBehavior<,>));
        // Real-time: broadcasts an "entityChanged" signal to the caller's clinic after any successful
        // mutating command, so connected clients refetch. Registered after the handler runs (innermost),
        // i.e. after commit. The IRealtimeNotifier impl is registered in the API layer (Program.cs).
        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(RealtimeBroadcastBehavior<,>));
        // Writes down a refused sign-in at any of the six credential doors (a request carrying ICredentialAttempt)
        // and may alert the vendor. Passes every other request straight through. The recorder is AddInfrastructure's.
        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(SignInRefusalBehavior<,>));

        // Register ClinicContext
        // Note: IHttpContextAccessor must be registered in the API layer (Program.cs)
        services.AddScoped<IClinicContext, ClinicContext>();
        services.AddScoped<ICurrentClinicResolver, CurrentClinicResolver>();
        // « Which console account is acting? » — the second identity population's context (platform-console).
        // Here rather than in AddInfrastructure because it reads IHttpContextAccessor, exactly like ClinicContext
        // above; the console verbs need none of it, and they resolve ProcessAuditActorProvider instead.
        services.AddScoped<IPlatformSessionContext, PlatformSessionContext>();
        // The console's news e-mails: the background job sends a recorded broadcast through it.
        services.AddScoped<Features.Platform.IPlatformNewsDispatcher, Features.Platform.PlatformNewsDispatcher>();
        // « Les rappels SMS sont activés » — staged by the console's switch and its « Envoyer l'annonce ».
        services.AddScoped<Features.Platform.IRemindersAnnouncer, Features.Platform.RemindersAnnouncer>();
        // The reminders a paid period includes, started on the day its cover begins — by the job, and at once by the
        // console's « Enregistrer un paiement » when that day is today.
        services.AddScoped<Features.Subscriptions.IIncludedRemindersStarter, Features.Subscriptions.IncludedRemindersStarter>();
        // Best-effort writer for the in-app staff notification feed (generated inline from command handlers).
        services.AddScoped<INotificationGenerator, NotificationGenerator>();
        // sign-in-without-authenticator: the one place a clinic account is handed a session.
        services.AddScoped<Features.Auth.Sessions.ISessionOpener, Features.Auth.Sessions.SessionOpener>();
        // demo-cabinet: which demo cabinet a visitor enters (read by the session mint and GET auth/mode).
        services.AddScoped<DemoCabinetLocator>();
        services.AddScoped<DemoCabinetRetirement>();
        services.AddScoped<DemoCabinetPurge>();
        // The net « Annuler cet import » puts under itself before a bulk delete. Implemented in this layer, like
        // its neighbours, because it needs only Domain repositories plus IFileStorage.
        services.AddScoped<IClinicRecoveryPointService, ClinicRecoveryPointService>();
        // AC-P4.10 — draws an act's material list out of stock when its fiche is saved. Scoped and called
        // post-commit from the dental-record handlers, like the notification generator beside it.
        services.AddScoped<IStockConsumptionService, StockConsumptionService>();
        // pointage-obligatoire: the facts behind « Pointez votre arrivée », read by the 423 gate and the lock screen.
        services.AddScoped<Features.Team.AttendanceLockEvaluator>();
        // The pointage's setup rows (« créez votre schéma », borne installée / non reçue, schéma bloqué), post-commit.
        services.AddScoped<Features.Team.AttendanceNotifier>();
        // Fire-and-forget, connectivity-gated Google Calendar sync for appointment create/update.
        services.AddScoped<IAppointmentGoogleSyncDispatcher, AppointmentGoogleSyncDispatcher>();
        services.AddScoped<Features.Relay.IRelayReturnAftermath, Features.Relay.RelayReturnAftermath>();
        // Feeds the EF Core global query filter the scope's clinic (US-2). ITenantScope itself is registered in
        // AddInfrastructure, which the console verbs also call — see the floor there.
        services.AddScoped<ICurrentClinicProvider, CurrentClinicProvider>();
        // Who the audit ledger stamps on the rows written in this scope (I6). Scoped and resolve-once, so one
        // operation carries one actor even when it changes the caller's own account mid-flight; a job or a console
        // verb names itself through `RunAs` because it has no token to be read from.
        services.AddScoped<IAuditActorProvider, AuditActorProvider>();
        // Indicative CNAM reimbursable/out-of-pocket split for invoices + devis (caches the catalog per request).
        services.AddScoped<ICnamBillingCalculator, CnamBillingCalculator>();
        // Dashboard section readers. One per section rather than a single handler doing all of it, so a new KPI
        // touches one reader and one test class instead of a 25-field god-query. GetDashboardQueryHandler composes
        // them sequentially — they share the request's DbContext, which is not thread-safe.
        // DashboardPeriod / PeriodComparison are pure records and deliberately NOT registered.
        services.AddScoped<IDashboardActivityReader, DashboardActivityReader>();
        services.AddScoped<IDashboardMoneyReader, DashboardMoneyReader>();
        services.AddScoped<IDashboardAlertsReader, DashboardAlertsReader>();
        services.AddScoped<IDashboardTrendReader, DashboardTrendReader>();
        services.AddScoped<IDashboardProcedureMixReader, DashboardProcedureMixReader>();
        services.AddScoped<IDashboardAppointmentStatusReader, DashboardAppointmentStatusReader>();
        services.AddScoped<IDashboardAppointmentTrendReader, DashboardAppointmentTrendReader>();

        return services;
    }
}

