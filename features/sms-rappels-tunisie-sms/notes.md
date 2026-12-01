# Rappels SMS via Tunisie SMS — what shipped

Blueprint: [`blueprint.md`](blueprint.md) · impact list: [`blast-radius.md`](blast-radius.md).

## A cabinet opts in, and the vendor's account sends

- **Off until a cabinet turns it on.** `Reminders__Channels` stays empty on the hosted deployment, so
  `ClinicReminderSettings.SmsEnabled = null` reads as off; the « Rappels SMS » card in « Paramètres » writes `true`.
- **One Tunisie SMS account for every cabinet** (`Reminders__Sms__*`, `deploy/.env.hosted.example`).
  ⚠️ Where `SellsVendorMessaging` is true a cabinet **cannot** type a gateway: `UpdateClinicReminderSettingsCommand`
  refuses `SmsApiUrl` / `SmsSenderId` / `SmsApiKey` with `messaging_sms_is_vendor_managed`, and
  `ReminderSettingsProvider` ignores any such field already stored — a stale clinic field must never detach a cabinet
  from the vendor account. `SelfHostedLan` keeps its « own gateway » fields.

## The text is written at SEND time

- `ReminderText` (Application/Features/Messaging) is **the one renderer**: variables `{patient}` `{date}` `{acte}`
  `{clinic}`, the date format, the GSM-7 alphabet, the 157-character budget. The dispatcher, the scheduler's preview,
  the editor's preview endpoint and the save-time rules all use it.
- `NotificationJob` renders from the **live** appointment (its acts via `Appointment.BookedActNames()`), the patient,
  the clinic's name and the cabinet's **current** wording, then `RecordRenderedMessage` so the row says what was sent.
- ⚠️ **« moved » is a column now, not a parse of the body**: `Notification.AppointmentMomentUtc` records the moment a
  row was queued for, and a row whose appointment has since moved is failed as before. Rows queued before the column
  (null) keep their frozen body and `ReminderMessage.AnnouncesStaleMoment`. No backfill.
- ⚠️ **The date was not substituted in the first cut** — `Shape.Of` replaced `{date}` with a placeholder to *measure*
  and composed from the un-dated template. Caught by `ReminderTextTests`; the shape now stores the dated template.

## The wording and the cabinet's name (owner, 2026-12-01)

- **Default:** « Rappel : Bonjour, n'oubliez pas votre rendez-vous pour {acte} le {date} chez {clinic}. » — no
  `{patient}` (a name mistyped at the desk reads worse than none; the chip is still offered). `{acte}` is the main
  act's catalogue name — `BookedActNames` reads `AppointmentProcedure.ProcedureName`, which is never the séance step
  (checked on 1 124 booked rows: 0 differ from the catalogue name).
- ⚠️ This **reverses** the old default's reason for leaving `{acte}` out (« an SMS shows on a lock screen ») — the
  owner's call; a cabinet that agrees with the old reason removes it from its own wording.
- **A visit with no act drops the act's lead word with it** (`ReminderText.EmptyActeWithItsLead`): « pour {acte} »,
  « de / du {acte} », « d'{acte} », « : {acte} », « ({acte}) » — so the sentence never reads « pour le ». Only as a
  word of its own: « commande{acte} » keeps « commande ».
- **« Nom du cabinet »** in the message sheet = `ClinicReminderSettings.SmsClinicName` (60 max, migration
  `AddReminderSmsClinicName`). Null = the cabinet's own name, so a later rename reaches the SMS; the sheet saves
  `""` when the field is emptied or equals the cabinet's name. ⚠️ **Tri-state on the wire**, unlike the PUT's other
  fields: omitted = unchanged, because the channels sheet's `updateRequestFrom` never sends it. The template is
  judged against the name the SMS will state, and the preview takes the name being typed. A cabinet with no name is
  shown as « votre cabinet » (`ReminderText.OwnClinicName`) — what is actually sent.

## One SMS, never two

- **157 characters** (`ReminderText.SmsMaxLength`, the owner's figure for one SMS at Tunisie SMS). ⚠️ « 100 » on
  2026-10-21 was the monthly SMS **count** per cabinet (§ Money), not a length — a 100-character ceiling shipped for an
  hour and was reverted. `ReminderTemplateRules` always accepts the default wording, and a blank clinic name renders
  « votre cabinet » (`ReminderText.FallbackClinicName`).
- Characters outside GSM-7 are mapped (ê→e, ç→c, ô→o, « »→", …); the GSM-7 *extension* characters (`[ ] { } ~ ^ \ |
  €`), which cost two, are mapped too; anything unmappable (Arabic script, emoji) is dropped. One stray accent would
  otherwise switch the whole message to UCS-2 and a 70-character limit.
- Line breaks are allowed and count one; CRLF → LF; at most one empty line.
- **Save-time** (`ReminderTemplateRules`): known variables only, `{date}` required, and the worst case — the doctor's
  text + date + clinic name + 10 reserved for the name + 12 for the acts when `{acte}` is used — must fit.
- **Send-time** shrink order: shortened before anything is cut — the acts (« A + B » → « A +1 »), then the name
  (« Sami Ben Ali » → « Sami B. » → « Sami ») — then the acts cut, the name cut, the clinic name (only after a rename).
  A value ending in « . » absorbs the template's own full stop (never « Détartrage.. »). The date and the doctor's own text are never cut. A
  template saved before the rule is hard-cut as the last resort — never more than one SMS.
- `TunisieSmsSender` refuses anything over the limit as a last line before money is spent.
- WhatsApp gets the same text with its lines joined by « · » — Meta refuses a newline in a template parameter.

## Who receives it

- **Tunisian mobiles only** (`PhoneNumber.IsTunisianMobile`, libphonenumber's own numbering plan). `Patient.SmsNumberE164`
  takes the primary if it is one, else the first extra number that is. WhatsApp keeps any country.
- **Consent is asked again at send time** — a refusal saved after the row was queued used to let it go out.

## Tunisie SMS

- ⚠️ **It answers 200 and states its verdict in the body** (`<status_code>`). The generic sender trusted the status,
  so « crédit insuffisant » would have been recorded « Envoyé ». `HttpReminderChannelSender.ClassifySuccess` is the new
  hook; `TunisieSmsSender` maps 400/401/402/442 → pause 15 min (`SmsProviderBreaker`) and Throttled, 420 → pause 1 h,
  441 → recipient unreachable, 430/431/440 → failed, other → transient. Throttled rows stay Pending and spend nothing.
- **The request is their « Url 2 Sms » API** (document received 2026-11-30): one GET on
  `https://api.l2t.io/tn/v0/api/api.aspx?fct=sms&key=…&mobile=216XXXXXXXX&sms=…&sender=APEXA` — `TunisieSmsSender.
  BuildRequestUri`, every value escaped (the key carries « / » and « = »). `Reminders:Sms:ApiUrl` is the page alone.
- ⚠️ **The key is in the URL, so the URL is never logged**: the send uses the named client `tunisie-sms`, registered
  with `RemoveAllLoggers()` (`AddTunisieSmsClient`) — the factory's default logging writes the full URI at
  Information. `TunisieSmsSenderTests.The_Registered_Client_Never_Logs_The_Url_That_Holds_The_Key` proves it against
  an ordinary client that does log it.
- **First real send, 2026-11-30**: one reminder through the whole product (booking → outbox → forfait gate →
  sender) to the owner's phone, sender APEXA — row `Sent`, forfait 1/1, key absent from the log. **Received about
  6 minutes after the provider accepted it** — a delay on their side, not a failure; « Envoyé » means accepted, not delivered. The test copy was
  locked first (every other patient's consent Refused, one cabinet included, forfait capped at 1).
- Still unknown: how a line break and non-GSM accents (ê, ç, ô) are encoded — check on a phone before a template uses them.
- It **replaced** `HttpSmsSender`: `NotificationJob` keys senders by channel, so two SMS senders throw.

## Money: one SMS = one message of the forfait

What was promised to customers (owner, 2026-11-30) — this replaces the 2026-10-21 « 100 a month », which was undone
(its migration `LowerDefaultMessagingAllowance` deleted, its rows cancelled on the dev database):

- **200 a month per cabinet** — `MessagingAllowancePolicy.DefaultMonthlyAllowance` / `MESSAGING_DEFAULT_MESSAGES_PER_MONTH`.
  It is what « Rappels inclus » records, **not** what signup records: a new cabinet opens at a standing **0**.
- **Unused messages roll over and never expire.** `ClinicMessagingMonth.CarriedInMessages`, computed by
  **`MessagingCarryOver`** only (dispatcher ensure-create, daily pass, refold): carried = what the previous row left
  (`RemainingMessages`, floored at 0) + the whole forfait of any month in between with no row. `AvailableMessages` =
  forfait + carried, and every « reste », « épuisé », threshold and console figure reads it. ⚠️ **Null = written
  before roll-over** and carries nothing, and is never rewritten into the chain — or the first refold would bank every
  unused forfait since the cabinet opened. verify-schema `carried-in-matches-chain` re-derives it (drift only for the
  current month — a closed month is never rewritten).
- **« Historique » starts at the first month under roll-over** (owner, 2026-12-01). The null-carry rows before it hold
  the provisioned WhatsApp placeholder (200, never spendable, never carried); listed, « août 200 · 0 envoyé · 200
  restants » above a December starting at 200 read as 800 messages lost. `GetReminderAllowanceHistoryQuery` floors on
  the earliest non-null `CarriedInMessages` (only null rows → the current month alone). The rows stay in the database.
- **Cabinets that paid before the feature** get their paid months' messages **by hand** — console « Complément
  ponctuel » on the current month (owner, 2026-12-01: only paid cabinets, not the free-year ones; on prod that was one
  cabinet, 200 for November). No code: one cabinet, a gesture that will never recur.
- **Reminders are an option the vendor switches on per cabinet** — `ClinicSubscription.RemindersIncluded`, console
  « Rappels inclus » (`SetClinicRemindersIncludedFromConsoleCommand`, journaled `RemindersIncluded`/`RemindersExcluded`).
  Off: `ReminderSettingsProvider` resolves **no channel** (nothing scheduled; queued rows parked « Rappels non inclus
  dans l'abonnement de ce cabinet »). On: SMS defaults ON (`SmsEnabled` null = on), the cabinet's switch is a pause.
  « On » records the last figure above 0, else 200, this month; « off » records a standing 0 **this month** (not next —
  sending stops anyway, and a deferred 0 could not be superseded by a later « on » in the same month). Banked messages stay.
  ⚠️ On `ClinicSubscription`, never `ClinicReminderSettings`, whose PUT replaces every field.
- **The visits already booked follow every switch** — `IReminderScheduler.ResyncUpcomingForClinicAsync`, post-commit,
  called by « Activer » (console) and by the cabinet's « Rappels SMS » save when on/off or the send times change.
  Reminders are otherwise enqueued only when a visit is booked or edited, so a cabinet switched on had no SMS for its
  whole agenda (QA run 2, F1). Each future scheduled/confirmed visit: unsent rows voided, re-enqueued by today's rule.
  ⚠️ A visit that already got a reminder (any row not Pending/Blocked) is **skipped**: re-enqueueing after a send-time
  change would add the new time beside it — a second SMS paid from the forfait. « Couper » needs nothing (the
  dispatcher parks).
- **Every sentence about the forfait names both channels as counted** — the bell (« Forfait de rappels — 80 %
  utilisés », « … rappels (SMS et WhatsApp) … »), the console cancel dialog and its filter legend. The old « Vos rappels
  SMS ne sont pas concernés » was false once the vendor sends SMS; `MessagingAllowanceWarningTests` now fails on it.
- **« Ajouter chaque mois »** — `MessagingAllowancePlan.Decide(addPerMonth:)`: standing in force + N, this month, one
  ordinary Standing entry with the note « Ajout de N par mois (a → b). ». Console default kind; verb `messaging-grant --add N`.
- **One SMS per appointment by default** — `RemindersConfig.DefaultLeadTimesHours` = [24]; the card says « 2 envois :
  chaque rendez-vous compte pour 2 messages » when two are ticked.
- **No « send now » catch-up** (owner, 2026-11-30: « keep send at 24h, that's it »): a visit booked less than 24 h
  ahead — or already inside its 24 h when the vendor presses « Activer » — gets **no** SMS. `ReminderSchedule` used to
  queue one for the next tick; that rule is gone, so switching a cabinet on never sends a burst.
- Migration `AddRemindersOptionAndCarryOver`: the columns; a standing 0 this month for every cabinet still on the
  system-provisioned figure; the option ON for a cabinet whose figure the vendor recorded; the current month's rows
  start the chain at 0. Verified on a DB copy with verify-schema before/after (only the expected lines moved).

- Reverses `vendor-whatsapp-messaging-quota` AC-4.6. `OutboxMessagingGate.IsMetered` covers SMS and WhatsApp; the
  template term stays WhatsApp-only and the gate's cache is keyed **(clinic, channel)** so a WhatsApp template under
  review never holds the same cabinet's SMS rows. The counter (`EnsureCountingRowAsync`) counts SMS.
- The recall path refuses a « Relancer » whenever every sendable channel is metered and the forfait is spent.
- Screen wording: « Forfait de rappels », « Chaque SMS et chaque message WhatsApp envoyé compte pour un rappel. Les
  rappels non utilisés passent au mois suivant. », « N restants sur M · dont X reportés », « nouveau forfait le … »;
  not included: « Les rappels ne sont pas inclus dans votre abonnement » (`/rappels`) and « Non inclus » + a link to
  « Abonnement » (the card). QA: `qa/promises/` (run 1 GREEN, 23 scenarios).

## WhatsApp is not offered for now (owner, 2026-11-30)

- **One switch:** `Reminders:WhatsApp:Offered` (env `Reminders__WhatsApp__Offered`), **false unless set**, read through
  `IVendorMessagingAvailability.OffersWhatsApp` on every deployment kind. Off: `ReminderSettingsProvider` never resolves
  the WhatsApp channel (nothing enqueued, a queued row parks « Canal WhatsApp désactivé »), `CanOnboardCabinets` is false,
  and every screen hides WhatsApp. **The code stays** — set the key to `true` and the sending and the screens come back.
- Screens read `whatsAppOffered` from the settings, allowance, log and console DTOs: `/rappels` (no channel filter, no
  connection card, no sender line, « · SMS »), the channels sheet (WhatsApp block hidden, its fields still sent back as
  read), the forfait strip, the console fiche (no « Expéditeur » / template). Sentences shown whatever the switch says
  name **no channel** (bell, `MessagingRefusals`, recall refusal, PC de secours, patient consent label, settings link card).
- **Kept by decision:** the doctor's own WhatsApp chat buttons (`wa.me` — patients, visits, fournisseurs, stock, lab
  orders) and the vendor's contact (« Aide », Abonnement, news e-mails). Past WhatsApp rows, if any, keep their channel in
  the log. The site's privacy page lost its « Rappels WhatsApp — Meta » line (ships with the next site build).
- QA: `qa/no-whatsapp/` run 1 GREEN (27).

## Screens

- **Since 2026-12-01 the page is option A of the redesign** (`design.md`, mockups in `mockups/`) — the two-column
  layout below read as « super unbalanced »: a form edited once a month took a third of the screen beside the log
  read every day. Top to bottom:
  - header + **« Modifier le message »** (from `sm:`; below it the band's status row carries « Modifier »);
  - **one band of equal cells** (`rappels/reminder-band.tsx`, hinged on its own `@container` at 672 px): « Activés /
    Désactivés » + « Envoyés la veille (24 h avant) · 1 SMS par rendez-vous » · what the patient reads (the SAVED
    wording, rendered by the server's preview) · the forfait (« N restants sur M », meter, « dont X reportés ·
    nouveau forfait le … », « Historique » → a dialog). A non-admin sees the status and the forfait only. Not
    included → one « Non inclus » cell with **« Nous contacter sur WhatsApp »** (admin only, the « Aide » menu's
    number via `useHelpContact(request)`, the request pre-typed); where no WhatsApp number is published, the older
    « Abonnement » + e-mail/telephone route. Its empty log says « Aucun rappel envoyé », never « Activez … »;
  - **status chips that count what they list** (`rappels/reminder-status-chips.tsx`) + the period at the row's end.
    They read the new **`ReminderLogDto.StatusCounts`** — the period and channel on screen, the status filter left
    out — because the old tiles were clinic-wide (« aujourd'hui », « 7 j ») while the filter spanned the period, so a
    tile read 0 and opened 22 rows. The clinic-wide counters stay on the DTO, unread by this page;
  - **the log, full width, five columns** (patient · rendez-vous · envoi prévu · envoyé · statut), cards below a
    672 px box;
  - **the editor is a side sheet** (`rappels/reminder-message-sheet.tsx`, full screen on a phone, sticky
    Annuler/Enregistrer, discard confirmation). ⚠️ It **reads the settings itself when it opens** and saves with
    that version — handing it the page's copy failed `check:responsive`'s P9 and would let a peer's save be
    overwritten. `#rappels-sms` still opens it.
- *The two bullets below describe the layout before 2026-12-01 and are kept for their reasons.*
- **« Rappels SMS » lives ON `/rappels`** (owner, 2026-11-30: « not pointing to Paramètres … extremely intuitive »):
  `reminder-sms-card.tsx`, admins, open on arrival (`defaultExpanded`), right under the forfait strip — the switch, up to
  2 send times from 48/24/12/6/3/2 h, the message with variable buttons, a live server preview and « 112 / 157
  caractères ». Hidden while the vendor has not included reminders (the strip says so). `/settings` keeps only a link
  card « Rappels aux patients ».
- **The page is two columns from `xl:`** (owner, 2026-11-30: « the messages sent table next to it, optimise space »):
  the log left — three columns (patient + masked number · rendez-vous + « SMS prévu » · statut + sent time + reason),
  table/cards hinged on the log's own `@container` (512 px) — and a 22 rem panel right: forfait, « Rappel SMS », the
  history folded. Below `xl:` the panel comes first and each card folds to one line (the message card: send time +
  what the patient reads + « Modifier », folded by CSS so a rotation keeps the typing). Not sticky — taller than a
  730 px window once open. The log's default period now ends **30 days ahead**: the window is on the send date, so
  ending it today showed « En attente · 5 » above « 0 sur la période ».
- **« Configurer les canaux » (the channels sheet) is shown only where the cabinet runs its own gateway** — the forfait
  read 404s (`available === false`). Where we send, it held only the e-mail (SMTP) block, which the install provides.
- The channels sheet (`reminder-settings.tsx`) no longer edits SMS on/off, the times or the wording, and has no SMS
  block at all where the vendor provides the gateway. ⚠️ It still **sends** those fields, from the settings as read
  (`updateRequestFrom`), because the PUT replaces every field — the card does the mirror image.

## Not done here

- The `TunisieSmsSender` request shape (waiting on their API document).
- The hosted env values themselves (the owner's OK is needed to touch production).
