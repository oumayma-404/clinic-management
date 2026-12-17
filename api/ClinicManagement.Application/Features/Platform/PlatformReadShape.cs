namespace ClinicManagement.Application.Features.Platform;

/// <summary>
/// The <b>closed</b> set of scalar field names the vendor console is allowed to return
/// (<c>platform-console</c> US-7, AC-7.2) — and the whole enforcement of the promise « nous ne pouvons pas voir
/// vos dossiers patients ».
///
/// <para><b>Why a declared surface and not the tenant filter</b> (AC-7.2a, and the mistake this exists to
/// prevent). The query filter answers « whose rows may this request read? ». The console's honest answer is
/// « every cabinet's », because a portfolio is a cross-cabinet read by definition — so the filter is
/// <i>lifted</i> here, by design, through <c>UseSystemWide</c>. Anything that assumed the filter was the
/// guarantee would be assuming a mechanism that is switched off on exactly this surface. The guarantee has to
/// be carried by what the surface may <i>return</i>, which is this.</para>
///
/// <para><b>Why names and not types.</b> A type-level allow-list is satisfied by adding a field to an
/// already-allowed type — which is precisely how a patient name would arrive: not as a new DTO, but as one more
/// property on the row somebody was already editing. <c>PlatformReadShapeTests</c> therefore recurses into every
/// response type reachable from a <c>Features.Platform</c> request and checks each <b>leaf</b> against this set,
/// so the failing change is the one-line one.</para>
///
/// <para>⚠️ <b>Adding a name here is the review.</b> There is no exemption mechanism and no attribute to opt out
/// of the check: the only way past it is an edit to this file, which is a diff a reviewer sees and can refuse.
/// Before adding one, the question is not « is this field useful? » but « can this field name, or ever hold, a
/// patient, an appointment, a document, a note, or a per-patient amount? » — AC-2.6 is a promise about the
/// screen, not about intent.</para>
/// </summary>
public static class PlatformReadShape
{
    /// <summary>
    /// Every scalar leaf the console may return, across the sign-in surface and the portfolio.
    ///
    /// <para>Ordinal comparison, deliberately: a case-insensitive set would let <c>patientName</c> and
    /// <c>PatientName</c> be the same declaration, and the point is that each name is written out once by a
    /// person who thought about it.</para>
    /// </summary>
    public static readonly IReadOnlySet<string> AllowedLeafNames = new HashSet<string>(StringComparer.Ordinal)
    {
        // ── Sign-in (US-1). A session and, once, the recovery codes.
        "Token",
        "ExpiresAt",
        "RecoveryCodesRemaining",
        "RecoveryCodes",
        // hosted-security-hardening FR-1.9. The password floor, so the console states the server's number rather
        // than its own. A policy constant — it names no cabinet, no account and nobody a practice treats.
        "PasswordMinLength",

        // ── A cabinet's identity. Its own name and city — never a person's.
        "ClinicId",
        "Name",
        "City",
        "CreatedAt",

        // ── Its entitlement (Part 4). A forfait, a state, a date and a countdown — all four are facts about the
        // contract between the vendor and the practice, and none of them can name anybody the practice treats.
        "Plan",
        "PlanLabel",
        "State",
        "StateLabel",
        "EndsOn",
        "DaysRemaining",

        // ── Its activity. Counts and dates only: how many, how recently, never what.
        "Users",
        "Patients",
        "Appointments30d",
        "Writes7d",
        "Writes30d",
        "ActiveDays30d",
        "LastWriteAt",
        "LastLoginAt",
        "CountersComputedAt",

        // ── Money — the VENDOR's own, and only the vendor's. A cabinet's turnover has no name here on purpose:
        // what a practice earns is none of the vendor's business, so the console never reads it and the closed set
        // has nowhere to put it back.
        "VendorCollectedThisMonthDt",

        // ── The portfolio's own shape: paging and freshness.
        "Items",
        "Page",
        "PageSize",
        "TotalCount",
        "TotalPages",
        "HasPreviousPage",
        "HasNextPage",
        "CountersAsOf",

        // ── Portfolio-wide counts behind the summary strip.
        "Clinics",
        "Dormant",
        "NeverMeasured",
        "InTrial",
        "Active",
        "ExpiringWithin14Days",
        "Expired",
        "Suspended",
        "NoEntitlement",

        // ── One cabinet, opened (Part 3, US-3). The row above, verbatim, plus what only the detail shows.
        "Clinic",

        // ── The cabinet's subscription ledger (Part 4, AC-3.2) — the VENDOR's money, and deliberately a separate
        // vocabulary from the clinic's own (FR-2). Every name here describes a payment the practice made to us: what
        // it bought, when, how much, by what means and under what reference. None of it can reach a patient — the
        // rows come from `SubscriptionPeriods`, a table whose only link to a cabinet is its id.
        "Payments",
        "Kind",
        "KindLabel",
        "RecordedOn",
        "CoversFrom",
        "CoversThrough",
        "AmountDt",
        "Method",
        "MethodLabel",
        "Reference",
        "Note",
        "RecordedBy",
        "IsCancelled",
        "CancelledAt",
        "CancelledBy",
        "CancelReason",

        // ── What a recorded payment answers with (Part 4, AC-4.3): the entry it created and the dates either side
        // of it, so « paying early never costs days » (EC-3) is legible on the screen that did it.
        "PreviousEndsOn",
        "AlreadyRecorded",

        // ── What cancelling one entry would do, and then did (Part 5, AC-5.3, EC-7). Both are facts about the
        // ENTITLEMENT — a date and whether the practice may still record — so neither can name anybody it treats;
        // `EndsOn`, `State` and `StateLabel` above are reused verbatim rather than duplicated under new names,
        // because they mean exactly what they mean everywhere else on this surface.
        "IfCancelled",
        "MakesReadOnly",

        // ── Suspension (Part 6, AC-6.1/6.3/6.4). ⚠️ `SuspensionReason` is the only FREE TEXT this surface returns,
        // so it is the name to think hardest about after the two `Admin*` ones below. It is admissible because of who
        // writes it and about whom: the *vendor* types it about a *practice* (« facturation frauduleuse signalée »),
        // it is refused unless a suspension is being recorded, and no clinic user can reach the field at all — the
        // entitlement is written only by the five vendor verbs and by this console. It can no more name a patient
        // than an invoice's `Reference` can. `SuspendedBy` is a console account id (`console|…`), never a person at
        // the practice.
        "Suspension",
        "SuspensionReason",
        "SuspendedAt",
        "SuspendedBy",
        "IsSuspended",

        // Who to call at the cabinet (AC-3.3). ⚠️ These are the two names on this surface that identify a PERSON,
        // so they are the ones to think hardest about — and they are admissible for a reason the field names carry:
        // an `Admin*` is the cabinet's own **staff account**, the party the vendor bills and telephones, never
        // somebody the practice treats. AC-7.1 forbids a patient, an appointment, a note, a document or a
        // per-patient amount; it does not forbid the account that signed the contract. The prefix is what keeps
        // that reviewable: a bare "Email" would be one careless reuse away from a patient's.
        "AdminName",
        "AdminEmail",
        "AdminIsActive",
        // The cabinet's own number, typed at sign-up — `Clinic` prefixed for the reason `Admin` is: never a patient's.
        "ClinicPhone",

        // The six-month trend (AC-3.1). Counts per month and how many days of it were measured — never a per-day
        // list of what was done, which is a different and much sharper read.
        "Trend",
        "Year",
        "Month",
        "MonthLabel",
        "Writes",
        "Appointments",
        "PatientsCreated",
        "DaysMeasured",

        // ── Re-creating a cabinet from its own archive (`clinic-data-archive-and-restore`). ⚠️ `OneTimePassword` is
        // the credential of the ADMINISTRATOR ACCOUNT the vendor just minted for the practice — it unlocks no
        // record that existed before, it is shown once and never stored readably, and the account must change it
        // on first use; `platform-account create` and `provision-clinic` already answer this way. Everything else
        // here is arithmetic about the restore: `Entity` is a TABLE's name (« Patient », « Invoice »), never a
        // person's, and the three counts beside it are rows. The per-entity rows are a declared shape rather than
        // the report's own dictionary precisely so no `Key`/`Value` pair is pre-approved on this surface.
        //
        // ⚠️ `Warnings` is French prose the SERVER composes about files and tables it could not put back — it can
        // quote a storage key, which is a GUID, and nothing a practice typed. That was **false when written**:
        // the report concatenated the uploaded manifest's own warnings, so whoever supplied the archive controlled
        // unbounded prose here — a patient's name included, which is exactly what a closed set of field names is
        // for. The restorer no longer carries them; this entry is only sound because of that.
        "OneTimePassword",
        "ArchivedAtUtc",
        "Tables",
        "Entity",
        "EntityLabel",
        "Restored",
        "AlreadyPresent",
        "Conflicts",
        "BlobsRestored",
        "Warnings",

        // ── The cabinet's WhatsApp reminder forfait (`vendor-whatsapp-messaging-quota` US-6/7/8). Every name here is a
        // COUNT OF MESSAGES, a month, a state, or a payment the practice made to *us* — the vendor's own money and its
        // own metered consumable (FR-2), on rows whose only link to a cabinet is its id. Nothing here can reach a
        // patient: the counting row holds two integers and a month key, and the ledger entry holds what the vendor was
        // paid. ⚠️ `Note`/`Reference`/`AmountDt`/`Method`/`MethodLabel`/`Kind`/`KindLabel`/`IsCancelled`/`CancelledAt`/
        // `CancelledBy`/`CancelReason`/`IfCancelled`/`EntryId`/`RecordedBy` are REUSED from the subscription block
        // above rather than re-declared under `Messaging*` names, because they mean exactly the same thing here — a
        // vendor payment's own fields — and a second spelling would be a second thing to review.
        "Messaging",
        "MessagingMeasured",
        "MessagingAllowance",
        "MessagingConsumed",
        "MessagingRemaining",
        "MessagingExhausted",
        "MessagingMonth",
        "MessagingMonthLabel",
        "MessagingNearThresholdPercent",
        // Owner, 2026-11-30: unused messages roll over (a count carried into the month) and reminders are an option the
        // vendor switches on per cabinet (a boolean). Neither can reach a patient.
        "RemindersIncluded",
        "CarriedIn",
        // Owner, 2026-11-30: WhatsApp is not offered for now — a deployment-wide boolean, nothing about a patient.
        "WhatsAppOffered",
        // Owner, 2026-12-02: the « rappels activés » announcement — the vendor's own message (when, how many addresses
        // reached), never a patient. Its leaf names (SentAt, Recipients, Sent, Failed…) are the news history's.
        "Announcement",
        "AnnouncementId",
        "AlreadySent",
        // Owner, 2026-12-15: a paid period may include the reminders, which start on the day its cover begins — a
        // boolean and two dates about the vendor's own period, nothing about a patient.
        "IncludesReminders",
        "RemindersStartOn",
        "RemindersStartedAt",
        "Allowance",
        "Consumed",
        "Remaining",
        "Measured",
        "Exhausted",
        "StandingAllowance",
        "Messages",
        "EffectiveMonth",
        "EffectiveMonthLabel",
        "SenderState",
        "SenderStateLabel",
        // FR-7b's cost signal. ⚠️ `TemplateCategory` is Meta's own classification of the reminder template
        // (`UTILITY`/`MARKETING`/`AUTHENTICATION`) — a fact about the message shape we submitted, never about a
        // message that was sent, and it names no recipient. It is stated on the file only when it is not `UTILITY`.
        "TemplateStatus",
        "TemplateStatusLabel",
        "TemplateCategory",
        "TemplateCategoryLabel",
        "Entries",
        // What a recorded or cancelled allocation answers with. The « ThisMonth » suffix is not noise: these describe
        // the *current* month's figure either side of the write, where the section's own `Allowance`/`Consumed` describe
        // the month being displayed — the same month today, and different ones the moment a future top-up is recorded.
        "PreviousAllowanceThisMonth",
        "AllowanceThisMonth",
        "ConsumedThisMonth",
        "ExhaustedThisMonth",

        // ── The console's own access ledger (Part 3, FR-5). Its subject is a CONSOLE ACCOUNT and a cabinet, so
        // nothing here can name anyone at the practice at all.
        "Actors",
        "EntryId",
        "PlatformAccountId",
        "AccountEmail",
        "ClinicName",
        "Action",
        "ActionLabel",
        "OccurredAt",

        // ── The second-factor reset (hosted-security-hardening FR-1.4, from the console). Answering this file's
        // own question — « can this field name, or ever hold, a patient, an appointment, a document, a note, or a
        // per-patient amount? »:
        //
        // `TargetEmail`, `TargetName` and `TargetRole` name a member of the cabinet's STAFF. That is the same
        // category as `AdminName`/`AdminEmail` above, already declared for AC-3.3 — the vendor has to know who to
        // ring back — and a staff address is not a patient's under any reading. `TargetRole` is one of three
        // fixed words.
        //
        // `Reason` is written by the VENDOR, not by the cabinet, so no clinic data reaches it by any code path;
        // it is the same category as `SuspensionReason` above. A vendor who typed a patient's name into it would
        // be disclosing something to themselves that they typed, which is not what AC-2.6 is a promise about.
        //
        // `ResetAt` is an instant.
        "TargetEmail",
        "TargetName",
        "TargetRole",
        "Reason",
        "ResetAt",

        // ── Deleting a cabinet (`clinic-account-removal`). Answering this file's own question — « can this field
        // name, or ever hold, a patient, an appointment, a document, a note, or a per-patient amount? »:
        //
        // `Tallies`, `Label`, `Rows`, `RowsTotal`, `RowsDeleted`, `FileCount`, `FileBytes`, `FilesDeleted` and
        // `AddressRowsCleared` are **counts of rows and a French plural noun** — « patients », « rendez-vous »,
        // « fiches de soins ». `Label` is the TABLE's own name in French, the same category as `EntityLabel`
        // already declared for the restore above, and every figure beside it is a `COUNT(*)`. A count cannot name
        // anybody: this is deliberately the same shape as the activity block's `Patients`/`Appointments30d`, which
        // has been on this surface since Part 2.
        //
        // ⚠️ `FreedEmails` is the one to think hardest about, and it is the category `AdminEmail` settled: these
        // are the cabinet's own **staff account** addresses — the accounts whose deletion frees the address, which
        // is the entire point of the action — read from `Users` where a password is present. A patient has no
        // account and cannot appear in it by any code path. It is plural where `AdminEmail` is singular because a
        // practice has several colleagues and the vendor has to be told every address that becomes free; a list of
        // one is the ordinary case.
        "Tallies",
        "Label",
        "Rows",
        "RowsTotal",
        "RowsDeleted",
        "FileCount",
        "FileBytes",
        "FilesDeleted",
        "AddressRowsCleared",
        "FreedEmails",
        // Which of two words the panel must ask for — `Address` or `Name`. A fixed pair, about a form field.
        "ConfirmationKind",
        // ── PC de secours (clinic-pc-copy AC-9.1). A state key and its short French label, derived from a
        // heartbeat — never the PC's machine name, its addresses or anything it holds.
        "RelayState",
        "RelayLabel",

        // ── Storage (features/camera-photo-import, phase 3): how many hosted bytes a cabinet stores and its ceiling —
        // sizes, never which files. The deployment-wide total and the declared disk size feed the disk warning.
        "StorageUsedBytes",
        "StorageQuotaBytes",
        "StorageQuotaIsCustom",
        "HostedBytesTotal",
        "ServerDiskBytes",
        // ── « Retours » (guided-first-days E). A message WRITTEN BY A CLINIC USER TO THE VENDOR, never copied from a
        // record: the form asks for no patient name and says so in the field (owner's answer 4, 2026-11-03). The
        // author is a staff account — `AdminEmail`'s category — and `ContactEmail` is that account's address only
        // when the person ticked « on peut me recontacter ». Ratings, areas and kinds are closed vocabularies;
        // `LikedOther`/`HardOther` are the « Autre : … » lines beside the areas — the same free text as `Message`.
        "FeedbackId",
        "AuthorName",
        "AuthorRoleLabel",
        "Source",
        "HelpRating",
        "EaseRating",
        "LikedAreas",
        "HardAreas",
        "LikedOther",
        "HardOther",
        "Message",
        "FromScreen",
        "ContactEmail",
        // ── News (console-news-broadcast): vendor-written subject/items/HTML, counts, instants, cabinet names.
        // `RecipientList` (owner's ask, 2026-11-09) carries the admin addresses a send reaches, reusing the portfolio's
        // `ClinicName` / `AdminName` / `AdminEmail` — staff accounts, never anyone a practice treats.
        "Recipients",
        "RecipientList",
        "ClinicsWithoutAdminEmail",
        "SkippedClinics",
        "NewsHtml",
        "TestSentTo",
        "BroadcastId",
        "AlreadyQueued",
        "InProgress",
        "Subject",
        "SentAt",
        "SentByName",
        "Sent",
        "Failed",
        "FailedClinics",
        "VisibleInApp",

        // ── « Utilisation » (console-usage-live): one day of every cabinet's use, computed when the page opens.
        // Counts, hours, labels and staff accounts — never a patient, a record's content or an amount. ⚠️ The two
        // `Staff*` names identify a PERSON (owner's call, 2026-12-17), and the prefix is what keeps that reviewable:
        // a staff account of the cabinet, never anyone it treats. `DeviceLabel` is a session's own « Application
        // Windows » / « Safari sur iOS ». `ActionCounts` carries server-fixed labels (« RDV créés », « Fiches »…).
        "Day",
        "DayLabel",
        "PreviousDay",
        "NextDay",
        "ComputedAt",
        "Figures",
        "ClinicsWorked",
        "ClinicsTotal",
        "Actions",
        "Arrived",
        "CalledIn",
        "AverageWaitMinutes",
        "LongestWaitMinutes",
        "WeekToDate",
        "SameDaysLastWeek",
        "Cabinets",
        "CoverLabel",
        "FirstAt",
        "LastAt",
        "Hours",
        "Hour",
        "Staff",
        "StaffName",
        "StaffRole",
        "DeviceLabel",
        "OpenedAt",
        "ActionCounts",
        "Count",
        "AppointmentsToday",
        "Booked",
        "Done",
        "WithFiche",
        "NoShow",
        "AwaitingClosure",
        "Upcoming",
        "Cancelled",
        "SetAside",
        "WaitingRoomToday",
        "Finished",
        "WalkIns",
        "NotOpened",
        "LastDays",
        "WeekDayLabels",
        "Week",
        "DayActions",
        "LastWeek",
        "WaitingRoom",
        "Totals",
        "UpcomingAppointments",
        "FicheCount",
        "DevisCount",
        "NoteCount",
        "DocumentCount"
    };
}
