# Blueprint — patients answer the reminder SMS (option 1)

> Status: **built 2026-12-03 on `feature/patient-replies`** — what shipped is [`notes.md`](notes.md). Option 1 of the decision page
> (https://claude.ai/artifact/AizrhXb8nHPAq6nPzcrqaP). « Je confirme » does **not** ring.
> Written against `origin/main` @ `73db679a`. The local checkout is far behind main, so build in a worktree off main.

## Summary

The reminder SMS gets a short link (`app.apexa.tn/r/K7p2Qx9mWd`). It opens a small public page where the patient
picks one of three answers:

- **Je confirme**: a green badge on the agenda card. Nothing rings.
- **Je serai en retard de … min**: offered on the day of the visit only. An amber badge, an urgent ring at the desk,
  and the delay shown in the waiting room.
- **J'annule** + a reason: a cancel **request**. The card turns red « Annulation demandée » and the desk is rung
  urgently. The desk decides with « Libérer le créneau » (the existing staff cancel) or « Garder le rendez-vous ».

The patient never writes the appointment row. Their answer is its own fact (`PatientReply`). So:

- no second cancel path,
- no 409 on a form somebody has open,
- no revived `Confirmed` status.

The ring reuses the staff-chat urgent notice, the one alert in the product that cannot be missed:

- it rings even when muted,
- it stays until « Je m'en occupe »,
- it shows a Windows toast,
- it sends a high-priority phone push.

## Decisions (made, easy to change)

| Question | Answer |
|---|---|
| What does « J'annule » do | A **request**. The desk frees the slot with the existing cancel |
| Does « Je confirme » ring | No. Badge only, plus a live refresh |
| What rings | « En retard » and « J'annule », as an **urgent** staff-chat message |
| Who is rung | The visit's dentist **and** every active secretary of his desk; solo dentist → himself |
| How long the link works | Until the visit's expected end, or until it reaches a terminal status |
| Can the patient change their answer | Yes, until the visit ends. The latest answer wins. **A cancel request is final** on the patient side |
| « En retard » choices | 5 / 10 / 15 / 20 / 30 min, on the visit's Tunisian day only. More than 30 → « Appelez le cabinet » |
| Cancel reasons | Je suis malade · Un empêchement · Je veux un autre jour · Autre raison (free text, ≤ 200) |
| What the page shows | Patient first name, date + time, « Dr X », cabinet name, cabinet phone (`tel:`). **Never the act** |
| Lock-screen push text | « Réponse d'un patient »: a fixed phrase, no name, no reason |
| Per-cabinet switch | « Lien de réponse dans le SMS », **on by default**. Off → no new links; old links show details + phone only |
| Channel | SMS only. WhatsApp templates are Meta-approved and off anyway |
| Deployments | Hosted only (`HostedMultiTenant`). A LAN install has no inbound path |
| Language | French |
| Where the page lives | The `web/` app, route `/r/[code]` |

## Files to create

### Domain
| File | Purpose |
|---|---|
| `Domain/Entities/PatientReply.cs` | One answer: `ClinicId`, `AppointmentId`, `Kind`, `LateMinutes?`, `CancelReason?`, `CancelNote?`, `AnsweredAtUtc`, `LinkId`, `KeptAtUtc?`, `KeptByUserId?`. **Append-only**: a new answer is a new row, never an edit |
| `Domain/Entities/PatientReplyLink.cs` | One link sent in one SMS: `ClinicId`, `AppointmentId`, `NotificationId`, `CodeHash` (SHA-256 hex, unique), `CreatedAtUtc`. Stores no plaintext code and no expiry, since expiry is derived from the visit |
| `Domain/Enums/PatientReplyKind.cs` | `Confirmed = 0`, `Late = 1`, `CancelRequested = 2` |
| `Domain/Enums/PatientCancelReason.cs` | `Sick = 0`, `Impediment = 1`, `AnotherDay = 2`, `Other = 3` |
| `Domain/Services/PatientReplyWindow.cs` | **The one owner** of « what may this patient do now ». It takes the appointment, the answers so far, `nowUtc` and the clinic's local day, and returns the page state and the allowed answers. The page query and the answer command both ask it |
| `Domain/Repositories/IPatientReplyRepository.cs` | `AddAsync`, `ListForAppointmentAsync`, `LatestForAppointmentsAsync(ids)`, `LatestInRangeAsync(clinicId, fromUtc, toUtc)` |
| `Domain/Repositories/IPatientReplyLinkRepository.cs` | `AddAsync`, `FindByCodeHashAcrossClinicsAsync(hash)` |

### Application (`Features/PatientReplies/`, a new area, so it emits realtime key `patientreplies`)
| File | Purpose |
|---|---|
| `PatientReplyCode.cs` | `Mint()` returns 10 characters of base62 from `RandomNumberGenerator` (~59 bits). `Hash(code)` returns SHA-256 hex. Base62 is GSM-7-clean |
| `PatientReplyLinkIssuer.cs` | Called by `NotificationJob`. It decides whether a link goes in this SMS (capability, cabinet switch, `IPublicAppUrlProvider.IsConfigured`, SMS channel), mints the code, adds the link row, and returns `(linkText, maskedText)` or null |
| `PatientReplyAlert.cs` | Posts the urgent staff message after the answer commits. It holds the keys (`patient-reply:late`, `patient-reply:cancel`), the labels, the body sentence, the choice of conversation, and the sender constant. Best-effort, like `CallNextPatientCommandHandler.RingReceptionAsync` |
| `PatientReplyRefusals.cs` | Codes: `reply_link_unknown` (unknown, expired, off and wrong deployment all give this one answer), `reply_not_allowed_now`, `reply_late_out_of_range`, `reply_cancel_reason_required`, `reply_already_cancel_requested` |
| `Queries/GetPatientReplyPageQuery.cs` | **Anonymous.** Takes `Code` and returns `PatientReplyPageDto` |
| `Commands/AnswerReminderCommand.cs` | **Anonymous.** Takes `Code`, `Kind`, `LateMinutes?`, `CancelReason?`, `CancelNote?` and returns `PatientReplyPageDto` (the new state) |
| `Queries/GetPatientRepliesQuery.cs` | Staff. Takes `FromUtc`, `ToUtc` and returns the latest answer per appointment, as `PatientReplySummaryDto[]` |
| `Commands/KeepAppointmentCommand.cs` | Staff « Garder le rendez-vous ». Takes `AppointmentId` and stamps `KeptAtUtc`/`KeptByUserId` on the open cancel request |
| `DTOs/PatientReplyPageDto.cs` | `State`, `FirstName`, `StartsAtLocal`, `DentistName`, `ClinicName`, `ClinicPhone`, `Offers { CanConfirm, CanBeLate, CanCancel }`, `LateChoices`, `Current` |
| `DTOs/PatientReplySummaryDto.cs` | `AppointmentId`, `Kind`, `LateMinutes?`, `CancelReason?`, `CancelNote?`, `AnsweredAt`, `Kept` |

### Infrastructure
| File | Purpose |
|---|---|
| `Persistence/Configurations/PatientReplyConfiguration.cs` | Index `(ClinicId, AppointmentId, AnsweredAtUtc)`. FK to the appointment, cascading on delete |
| `Persistence/Configurations/PatientReplyLinkConfiguration.cs` | **Unique** index on `CodeHash`. Index on `(ClinicId, AppointmentId)` |
| `Repositories/PatientReplyRepository.cs`, `PatientReplyLinkRepository.cs` | The lookup by hash uses `IgnoreQueryFilters`, as the pointage borne does |
| `Migrations/<ts>_AddPatientReplies.cs` | Two tables, plus `ClinicReminderSettings.ReplyLinkEnabled bool NOT NULL DEFAULT true` |

### API
| File | Purpose |
|---|---|
| `Controllers/PublicPatientRepliesController.cs` | `POST api/public/replies/lookup` and `POST api/public/replies/answer`. Both `[AllowAnonymous]` and `[EnableRateLimiting(PatientReplyPolicy)]`. **The code travels in the body, never in the path** |
| `Controllers/PatientRepliesController.cs` | Class policy (staff). `GET api/patient-replies?from&to` and `POST api/patient-replies/{appointmentId}/keep` |

### Web
| File | Purpose |
|---|---|
| `web/app/r/[code]/page.tsx` + `layout.tsx` | The patient page, mirroring `web/app/pointage/layout.tsx`: no AppShell, no session. `robots: noindex`, `referrer: no-referrer` |
| `web/components/patient-reply/reply-screen.tsx` | The three buttons and « Appeler le cabinet ». It renders every `State` (see the pitfalls) |
| `web/components/patient-reply/late-picker.tsx`, `cancel-reasons.tsx` | The chips and the reason list |
| `web/lib/public/patient-reply.ts` | A **plain anonymous `fetch`**, never `lib/api/client.ts` |
| `web/lib/api/patient-replies.ts` | Staff reads and « Garder » |
| `web/lib/hooks/use-patient-replies.ts` | Range read, subscribed to `RealtimeResource.PatientReplies` |
| `web/lib/patient-replies.ts` | **One owner** of labels, tones and `replyBadge(reply, appointment)`, read by the agenda, the waiting room and the Rappels log |

## Files to modify

| File | Change |
|---|---|
| `api/.../Features/Messaging/ReminderText.cs` | `ReminderTextInput` gains `ReplyLink?`. `Render` composes the template, then `" Répondre : " + link`, and shortens acts → patient name to make room. If it still cannot fit, it renders **without** the link (`RenderedReminder.LinkDropped`). It never cuts, never sends 2 SMS. `WorstCaseLength(template, clinic, replyLinkLength)` |
| `api/.../Features/Messaging/ReminderTemplateRules.cs` | `CheckTemplate` counts the link when the switch is on. A new code, `reminder_reply_link_too_long`, refuses turning the switch on over a template that cannot fit |
| `api/.../Features/Clinics/Queries/PreviewReminderTextQuery.cs` | The preview shows a sample link (`…/r/XXXXXXXXXX`) when the switch is on |
| `api/.../API/BackgroundJobs/NotificationJob.cs` | At render time (`:527–533`) it asks `PatientReplyLinkIssuer`. It **saves the link row before handing the SMS to the provider**, sends the real text, and stores the **masked** text through `RecordRenderedMessage` |
| `api/.../Domain/Entities/ClinicReminderSettings.cs` + settings command/DTO | `ReplyLinkEnabled`, with a setter, on the existing reminder-settings save |
| `api/.../Domain/ValueObjects/StaffConversation.cs` | `Alerts` and `OffersClaim` get a **patient-sender arm** (see the pitfalls). Every existing arm is unchanged |
| `api/.../Domain/Entities/StaffMessage.cs` | `public const string PatientSender = "patient"`. `Create` already accepts it, since it is a non-blank string |
| `api/.../Features/StaffChat/StaffChatRoster.cs` | `LoadForClinicAsync(clinicId, …)`: a roster with no caller, whose viewer is the synthetic patient sender |
| `api/.../Features/StaffChat/StaffChatInbox.cs` | `PersonOf(PatientSender)` → « Patient » |
| `api/.../Infrastructure/Services/StaffChatPushQueue.cs` | A message whose key starts with `patient-reply:` is pushed under `NotificationCategory.PatientReply` |
| `api/.../Domain/Enums/NotificationCategory.cs` | Add `PatientReply`, **appended** |
| `api/.../Common/Services/StaffNotificationRules.cs` | `ReachesALockedPhone(PatientReply) = true`. `PushLabel(PatientReply) = "Réponse d'un patient"` |
| `api/.../Common/Interfaces/IAuditActorProvider.cs` (`AuditActor`) | `PatientPrefix = "patient|"`, `AuditActor.Patient(Guid linkId)`, `IsPatient` |
| `api/.../Common/Interfaces/IVendorMessagingAvailability.cs` (or a sibling interface) | Exposes `ServesPatientReplyLinks` to the Application layer |
| `api/.../Infrastructure/Deployment/DeploymentProfile.cs` | `ServesPatientReplyLinks`: true for `HostedMultiTenant` only |
| `api/.../API/Startup/RateLimiting.cs` | `PatientReplyPolicy = "patient-reply"`, 60 / 60 s per IP (see the pitfalls) |
| `api/.../Features/Clinics/Queries/GetClinicReminderLogQuery.cs` | `ReminderStatusDto.Reply` = the latest answer for that appointment |
| `web/lib/auth/public-routes.ts` | `PUBLIC_ROUTE_PREFIXES = ['/r/']`, with `isPublicRoute` asking both lists. `middleware.ts`, `clinic-guard.tsx` and `session.tsx` already ask `isPublicRoute` |
| `web/scripts/check-responsive.mjs` | Update N24 to allow the prefix list. Add a guard that `app/r/**` and `components/patient-reply/**` never import `lib/api/client` |
| `web/lib/realtime/clinic-hub.ts` | `PatientReplies: "patientreplies"` |
| `web/components/appointment-calendar.tsx` | A badge on **both** card renders (around `:1916` and `:2000`). A red striped card when there is an open cancel request, carrying « Libérer le créneau » / « Garder » / « Appeler » |
| The agenda's cancel flow (`appointment-quick-actions` / the edit dialog's cancel) | « Libérer le créneau » opens **the same** cancel with the reason prefilled: « Annulé par le patient (SMS) : Je suis malade ». It goes through `useConflict` |
| `web/lib/staff-chat/alerts.ts` | `isPatientReply(message)`. `noticeText` gives « Mme Ben Ali · 09:00 · en retard de 15 min » or « … · demande d'annulation : malade ». Clicking it opens the appointment |
| `web/components/rappels/reminder-log-table.tsx` + `web/lib/api/reminder-settings.ts` | A « Réponse » column, plus its card form at phone widths |
| `web/components/reminder-settings.tsx` | The « Lien de réponse dans le SMS » switch. It shows the refusal sentence when the template cannot fit |
| `web/components/waiting-room/arrival-search.tsx` (the not-yet-arrived rows) | « +15 min annoncé » |
| `api/ClinicManagement.API/CLAUDE.md`, `CLAUDE.md`, then `features/patient-replies/notes.md` | The anonymous-endpoint list, a map line, and the notes once shipped |

## Key signatures (sketch, not code)

```
PatientReplyWindow.Evaluate(Appointment a, IReadOnlyList<PatientReply> answers, DateTime nowUtc, DateOnly clinicToday)
  → PatientReplyState { State, CanConfirm, CanBeLate, CanCancel, Current }
  State ∈ Open | CancelRequested | CancelledByCabinet | Over | Off

PatientReply.Record(Guid clinicId, Guid appointmentId, Guid linkId, PatientReplyKind kind,
                    int? lateMinutes, PatientCancelReason? reason, string? note, DateTime nowUtc) → PatientReply
PatientReply.Keep(string userId, DateTime nowUtc)          // only on CancelRequested, only once

PatientReplyLinkIssuer.IssueAsync(Notification n, Appointment a, ResolvedReminderSettings s, CancellationToken ct)
  → IssuedReplyLink? { string LinkText, string MaskedLinkText, Guid LinkId }

PatientReplyAlert.RingAsync(Guid clinicId, Appointment a, PatientReply reply, CancellationToken ct)   // swallow + log
```

The anonymous flow for both public actions:

1. `hash = PatientReplyCode.Hash(code)`.
2. Look up the link (system-wide) → 404 `reply_link_unknown`.
3. Check `ServesPatientReplyLinks`.
4. `tenantScope.UseClinic(link.ClinicId)`.
5. `actor.RunAs(AuditActor.Patient(link.Id))`.
6. Load the appointment and its answers.
7. Ask `PatientReplyWindow`.
8. *(answer only)* Record, then `SaveChanges`.
9. *(answer only)* `NotifyEntityChangedAsync(clinicId, "patientreplies")`.
10. *(answer only)* `PatientReplyAlert.RingAsync` for Late / CancelRequested.

## Wiring

- **DI:** register the two repositories and `PatientReplyLinkIssuer` beside the other messaging services. Register the
  capability beside `SellsVendorMessaging`.
- **Rate limiter:** add a `patient-reply` partition per IP in `RateLimiting.Register`.
- **Realtime:** the staff command (`KeepAppointmentCommand`) broadcasts `patientreplies` through the behaviour. The two
  anonymous paths broadcast **explicitly**, because the behaviour sends nothing for an anonymous request.
- **Web:** the agenda, the waiting room and `rappels-screen.tsx` subscribe to `RealtimeResource.PatientReplies`.
- **Settings:** `ReplyLinkEnabled` travels on the existing reminder-settings DTO and command. Treat it as **tri-state on
  update**: an omitted key leaves it unchanged.

## Potential pitfalls

### Ringing the right people
- **As written today, a patient's message rings the dentist only, never the secretaries.**
  - `StaffConversation.Alerts` on a desk is `senderUserId == First || viewerUserId == First`, and `OffersClaim`
    requires `senderUserId == First`.
  - Add an explicit `PatientSender` arm: it alerts **every active member** and offers « Je m'en occupe » to every
    active member.
  - Do not post as the dentist (call-in's trick): `Alerts` skips the sender, so the dentist would never ring.
- **A desk with no secretary is closed** (`DeskIsOpen`), so call-in simply skips it.
  - A patient reply must not skip: post to `StaffConversation.Clinic` when the desk is closed or the dentist has no
    account.
  - In a group practice that fallback also rings the other dentists. That is acceptable and rare.
- **`StaffChatRoster.LoadForCallerAsync` needs a signed-in caller.** The anonymous path needs a roster loaded by
  clinic id.

### Not writing the appointment
- **Never write `Appointment` from the patient path.** That means:
  - no `LateArrivalMinutes` (only legal from `InProgress`, and it means *actual* lateness),
  - no status change,
  - no `Cancel`.
- Assert it in a test: the repository's update is never called and the row's version is unchanged.

### The link and the SMS
- **The SMS must still fit in 157 characters.** The link (`" Répondre : app.apexa.tn/r/XXXXXXXXXX"`, ~38 chars) is
  measured from the **real host** (`IPublicAppUrlProvider.BaseUrl`), not a literal.
- A template saved before the switch existed may not fit with the link. The runtime drops the link rather than cutting
  text, and the settings screen says why.
- **No scheme in the SMS saves 8 characters.** It relies on phones turning `app.apexa.tn/…` into a link.
  - Check on a real Android **and** a real iPhone before merging. That is a real SMS, so it needs the owner's OK.
  - If either phone does not make it a link, add `https://` and reserve the 8 characters.
- **Save the link row before the SMS leaves.**
  - Send then save-fail → a delivered link that answers « introuvable ».
  - A retry mints a **new** code and keeps the old row valid: an attempt reported as failed may still have been
    delivered (12-01: accepted but not delivered).
- **Mask the code in the stored text.** `Notification.Message` is shown in the Rappels sheet. A plaintext code there
  is a live credential that hashing was meant to avoid.
  - `ReminderMessage.AnnouncesStaleMoment` reads that text for the date only, so masking does not disturb it.
  - Check that nothing else parses the stored message.
- **Keep the code out of logs.** Every `/api` request logs its path, which is why the code goes in a POST body.
  - The page URL `/r/{code}` reaches only Next and Caddy.
  - Confirm neither logs request paths on the hosted stack.

### The public endpoint
- **Anonymous endpoint guards fail by design:**
  - `ControllerAuthorizationCoverageTests` (exact allow-list): +2 actions.
  - `SystemWideCallerCoverageTests`: the lookup by hash.
  - `RealtimeResourceResolverTests`: the new `patientreplies` key, which must also be in `clinic-hub.ts`.
  - `DeploymentProfileCoverageTests`: the new capability.
- **One answer for every « no ».** Unknown code, expired link, LAN deployment and an unconfigured public URL all return
  the same 404 body, so the endpoint cannot be used to test codes.
- **Mobile carriers share IPs (CGNAT).** A tight per-IP limit would block real patients at busy hours.
  - The limit is 60 per minute.
  - 59 bits of code makes guessing pointless at that rate anyway.

### Classifying the new members
- **`ReachesALockedPhone` and `PushLabel` throw on an unclassified category.** Classify `PatientReply` in both.
  `NotificationCategory` persists as an int, so **append** it.
- **The new audit prefix `patient|`.** Grep every consumer of `AuditActor.ProcessPrefix`, `IsProcess`, `IsConsole` and
  `IsRestore` (`PlatformCounterPass`, `AutomaticWriteInterceptor`, the audit screen) and decide what each does with a
  patient actor. The audit screen should show « Patient (lien SMS) ».
- **The archive and the PC de secours mirror.** Classify both new tables in the clinic archive and change-feed coverage
  (`ClinicArchive*` tests):
  - `PatientReply` is history, so include it.
  - `PatientReplyLink` is a hashed secret, transient, so exclude it deliberately.

### The public page
- **`public-routes.ts` is exact-match on purpose** (N24). Add a *prefix* list rather than a wildcard in the exact list,
  and update N24's own check.
  - The page must never use `lib/api/client.ts`: its 401 handler shows « Session expirée » to a patient who never had
    a session.
- **The page must render every state**, not just « Open »:
  - cancel requested (« Votre demande est envoyée, le cabinet vous rappellera si besoin »),
  - cancelled by the cabinet,
  - over (« Ce lien n'est plus valable »),
  - switch off (details + phone only),
  - a moved visit (show the **new** time: the page reads the live appointment).
- **Device contract.** This page is *phone-first*: 320 px, 44 px targets, one column, no horizontal scroll, readable at
  200 % zoom. `frontend-web.md` applies in full.

### Overlaps and gates
- **Overlap with online booking** (`features/patient-online-booking/blueprint.md`, not built):
  - It plans `api/public/*`, a `public-booking` limiter, `/m/[token]`, `AwaitingConfirmation = 8` and
    `Notification.Purpose`.
  - This feature uses `api/public/replies/*` and `patient-reply`, and adds **no** status and **no** `Purpose`.
  - When booking ships, its manage page may absorb `/r/`. Decide then.
- **The subscription gate.** Check whether an expired cabinet's write refusal intercepts the anonymous answer. A
  patient's answer is not the cabinet's work, but a cabinet that sends no reminders also sends no links.

## Test strategy

### Unit (`api/ClinicManagement.UnitTests`, whole suite as the gate)

**`PatientReplyWindow`:**
- confirm / late / cancel allowed on an open future visit,
- late only on the clinic's local day (across the UTC+1 midnight),
- 5–30 only,
- after a cancel request only `CancelRequested` state,
- `Cancelled` / `NoShow` / `InProgress` / `AwaitingClosure` / `Completed` / past expected end → no answers,
- the same answer twice → no-op (double tap).

**`PatientReply`:**
- the latest wins,
- `Keep` only on an open cancel request, once.

**`PatientReplyCode`:**
- length 10, base62 only, two mints differ,
- `Hash` is stable,
- GSM-7 clean.

**`ReminderText`:**
- link fits by shortening acts first, then the name,
- link dropped (`LinkDropped`) when the clinic name alone is too long,
- never over 157,
- masked text equals the sent text except for the code.

**`ReminderTemplateRules`:** switch on + too-long template → `reminder_reply_link_too_long`.

**`NotificationJob`:**
- the link row is saved before the send (ordered mock),
- the stored message is masked,
- a retry mints a second valid link,
- no link when the capability is off, the switch is off, the URL is unconfigured, or the channel is WhatsApp.

**`AnswerReminderCommand`:**
- scope set to the link's clinic,
- actor `patient|<linkId>`,
- the appointment is never updated,
- an explicit realtime notify,
- Late/Cancel ring an urgent message, Confirm does not,
- an unknown code gives the generic refusal.

**`StaffConversation`:**
- a patient sender alerts the dentist and every active secretary,
- the claim is offered to all,
- **every existing desk / direct / clinic arm unchanged** (keep the current tests green and add cases, do not edit
  expectations).

**Coverage guards:**
- `ControllerAuthorizationCoverageTests`, `SystemWideCallerCoverageTests`, `RealtimeResourceResolverTests`,
  `DeploymentProfileCoverageTests`,
- `StaffNotificationRules` classification,
- archive and change-feed coverage.

### Migration
`verify-schema` before and after. Check the new migration for the scaffolded `xmin` column.

### Web gate
`npm run check:responsive` (N24 updated, plus the new « no client.ts on the public page » guard), `npx tsc --noEmit`,
`npm run build`.

### Browser (`/test-in-browser`, then `/fix-qa-findings`)

**Tier A (patient page):** 320 and 390 px, each answer, each state, `tel:` link, the page after the visit was moved.

**Tier B (desk):**
- a second browser context as the secretary and a third as the dentist,
- a late answer → both rung within seconds, sticky, sound while muted,
- « Je m'en occupe » clears it for both,
- a cancel → red card → « Libérer le créneau » cancels with the reason prefilled, and the reminder is voided,
- « Garder » removes the red card,
- the Rappels « Réponse » column, with its card form at 390 px.

**Tier C (edges):**
- solo dentist with no secretary → rung on the clinic thread,
- switch off → old link shows the phone only,
- a template too long → the settings refusal,
- a LAN profile → no link in the SMS.

**Tier D (regression sweep):**
- staff chat (an ordinary desk message still rings as before; call-in unchanged),
- reminder settings save and preview,
- the agenda card at 1180 / 1440 px,
- the waiting room,
- the reminder log.

### Real device (needs the owner's OK: real SMS)
One reminder to her own phone (Android) and an iPhone. Check that the link is tappable, the page opens, and the answer
reaches the desk.

## Build order

| Part | Content |
|---|---|
| 1 | Domain + migration + repositories + `PatientReplyWindow` + code + unit tests |
| 2 | `ReminderText` / `TemplateRules` / `NotificationJob` link issuing + masking + settings switch |
| 3 | Public controller + the two anonymous handlers + rate limit + capability + coverage guards |
| 4 | Staff-chat patient sender (`StaffConversation`, roster, inbox, push category) + `PatientReplyAlert` |
| 5 | Web patient page (`/r/[code]`), the public-route prefix, N24 |
| 6 | Desk surfaces: agenda badges + red card, « Libérer » / « Garder », alerts text, Rappels column, waiting room, settings |
| 7 | QA pass (tiers A–D), real-phone check, `notes.md` |

## Blast radius (start of the table, to be finished before the first edit)

| Symbol touched | Other consumers | Verdict |
|---|---|---|
| `StaffConversation.Alerts` / `OffersClaim` | every staff-chat message, call-in, arrival | must re-test: chat + call-in (tier D) |
| `ReminderText.Render` / `WorstCaseLength` | `NotificationJob`, `PreviewReminderTextQuery`, the settings save, `TunisieSmsSender` length | must re-test: preview + a real send |
| `ReminderTemplateRules.CheckTemplate` | the reminder-settings save | must re-test |
| `public-routes.ts` | `middleware.ts`, `clinic-guard.tsx`, `session.tsx` | must re-test: login, signup, `/pointage` still public; `/rappels` still guarded |
| `NotificationCategory` (append) | two throwing switches, the push fan-out | covered by unit tests |
| `AuditActor` (new prefix) | `AutomaticWriteInterceptor`, `PlatformCounterPass`, the audit screen | review each, then test |
| `ClinicReminderSettings` (new column) | settings DTO/command (tri-state), archive | must re-test the settings save |
