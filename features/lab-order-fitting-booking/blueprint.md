# Blueprint — « Prothèse reçue → RDV de pose »

> Chosen 2026-12-15 via `/think-solution`: **Option 1 — the ordinary booking dialog, opened from the bon, with a
> free-slot strip**. Rejected: a Reporter twin (books without the treatment step → « Traitements en cours » keeps
> saying « Pose à planifier » → double booking), a bon→plan-step link (useless for a bon with no devis), a link
> written into the RDV's notes (free text, lost on the first edit, cannot drive any state).

⚠️ **Start from `origin/main`, not from `feature/security-remediation`.** « Reporter » (`62584e7d`) and
`FreeSlotFinder` exist only there. Use a worktree (`isolated-test-stack`: :5099 / :3099).

## Summary

When a bon de prothèse arrives (« Reçu »), the lab page offers **« Planifier la pose »**. It opens the
existing `CreateAppointmentDialog` with the patient fixed, the bon shown at the top, the patient's pending treatment
step offered by the existing suggestion notice, and a **free-slot strip** (Reporter's picker, extracted). Saving
creates the appointment **and** points the bon at it **in one transaction**. From then on the bon reads
« Pose le 18 déc. 10:30 », the appointment reads « Prothèse : couronne céramique · 46 », a Reporter move is followed
automatically (the link is an id), and a cancellation sends the bon back to « À planifier ».

**No migration.** The link is the bon's existing `LabWorkOrder.AppointmentId` (nullable FK, `SetNull`, indexed,
validated by `LabOrderAppointmentLink`), which no screen has ever filled. Its meaning is narrowed from « the séance
where the impression was taken or the piece fitted » to **« le RDV de pose »**.

## Decisions taken (reversible — say so to veto)

| # | Decision | Why |
|---|---|---|
| D1 | Reuse `LabWorkOrder.AppointmentId` as « RDV de pose » | No UI ever set it; AC-23 already listed « the piece fitted » as one of its meanings; no migration to deploy |
| D2 | A pose may be booked **before** the piece arrives (any status except « Posé ») | Cabinets book the pose at the impression séance from the lab's délai. The action is *highlighted* only once « Reçu » |
| D3 | The slot strip shows in the booking dialog **whenever it is opened without a time** (fiche patient, traitements, suites, labo) — never from an agenda click | Same question everywhere (« quand est-il libre ? »); an agenda click already chose the time |
| D4 | « Posé » stays a human action: once the RDV of pose has passed, the bon asks « Marquer posé » | A pose can fail (piece goes back to the lab); an automatic « Posé » would be a false clinical claim |
| D5 | One booking at a time per bon: booking a second **upcoming** pose is refused (`lab_order_already_booked`, names the date, points at « Reporter ») | Two live poses for one crown is always a mistake; a **past** one (essai done, piece back to the lab) is replaced freely |
| D6 | Out of v1: a dashboard chip « prothèses à planifier », an in-app notification on arrival, « Posé » proposed at fiche save, the pose in the Google event text | Each is its own mirrored-set change; the lab page's « À planifier » filter covers the worklist need |

## Pre-check (read-only, before coding)

- Count bons with `AppointmentId IS NOT NULL` on dev and prod (light read — allowed). Those rows will start
  reading « Pose le … » / « RDV de pose passé ». Expected ≈ 0 (API-only until now). Report the number.

## Files to create

| File | Purpose |
|---|---|
| `api/.../Features/Appointments/Queries/GetBookingFreeSlotsQuery.cs` | Free starts for a **new** booking: `(DoctorId?, DurationMinutes, From?, Days)` → `FreeSlotFinder.FindAsync(..., excludeAppointmentId: null)` |
| `api/.../Features/LabOrders/LabOrderFitting.cs` | **The one rule** for « does this bon have a pose booked, and what state is it in? » — used by the create-appointment guard, the link command and the read projection |
| `api/.../Features/LabOrders/LabOrderFittingProjection.cs` | Batched read-back for every `LabWorkOrderDto` producer: linked appointment (when, status), patient's next live appointment, suggested doctor |
| `api/.../Features/LabOrders/Commands/LinkLabOrderFittingCommand.cs` | « Rattacher au RDV du … » / « Détacher » — sets or clears the link on an existing appointment (broadcasts `laborders`) |
| `api/.../Features/Appointments/AppointmentLabOrderLinks.cs` | Read-back for appointments: which bons point at each appointment id (`AppointmentInvoiceLinks`' shape) |
| `api/ClinicManagement.Domain/Enums/LabFittingState.cs` | `ToSchedule · Booked · Passed · Fitted` — derived, never stored |
| `web/components/appointments/free-slot-picker.tsx` | Day chips + calendar + Matin/Après-midi times, **extracted** from `PostponeForm` (moved, not copied) |
| `features/lab-order-fitting-booking/notes.md` | What shipped and why (D1–D6), written at the end |

## Files to modify

### Backend

| File | Change |
|---|---|
| `Domain/Entities/LabWorkOrder.cs` | `ScheduleFitting(Guid appointmentId)` (refuses when `Status == Fitted`, French message) + `ClearFitting()`; doc of `AppointmentId` rewritten to « le RDV de pose » with D1's reasoning |
| `Features/Appointments/Commands/CreateAppointmentCommand.cs` | New `List<Guid>? LabWorkOrderIds` (create-only, no tri-state). After the patient is loaded and **before** the save: load each bon, validate through `LabOrderFitting.CanSchedule(...)`, call `order.ScheduleFitting(appointment.Id)` — same `SaveChangesAsync` as the appointment. Return the linked bons on the DTO |
| `Features/Appointments/Queries/GetFreeSlotsQuery.cs` | Extract the `FreeDay` → `FreeSlotsDto` mapping into `FreeSlotsDto.From(days)`, shared with the new query |
| `API/Controllers/AppointmentsController.cs` | `[HttpGet("free-slots")]` → `GetBookingFreeSlotsQuery` |
| `API/Controllers/LabOrdersController.cs` | `PUT {id}/fitting` → `LinkLabOrderFittingCommand`; `GET` gains `fitting=to-schedule` |
| `Features/LabOrders/Queries/GetLabWorkOrdersQuery.cs` + `ILabWorkOrderRepository` / `LabWorkOrderRepository` | `Fitting` filter: `ToSchedule` = not Fitted **and** no live linked appointment starting today or later (SQL predicate — the list is paged) |
| `DTOs/LabWorkOrderDto.cs` | `FittingState`, `FittingAppointmentAt?`, `PatientNextAppointmentId?` / `At?`, `SuggestedDoctorId?` |
| every handler returning `LabWorkOrderDto` (Create, Update, UpdateStatus, Get, the new Link) | Call `LabOrderFittingProjection` — a forgotten site would serve `ToSchedule` for a booked bon |
| `DTOs/AppointmentDto.cs` + every build site (`GetAppointmentQuery`, `GetAppointmentsQuery`, Create, Update) | `List<AppointmentLabOrderDto> LabOrders` (`Id`, `WorkDescription`, `ToothNumber`, `Status`) via `AppointmentLabOrderLinks` |
| `Features/LabOrders/LabOrderAppointmentLink.cs` | Doc only: it now validates the pose link. Add codes to its two refusals (`appointment_not_found`, `lab_order_other_patient`) |

### Frontend

| File | Change |
|---|---|
| `components/appointment-postpone-dialog.tsx` | Consumes `FreeSlotPicker`; « Autre heure… » and « Mettre en liste d'attente » stay here. **No visible change** |
| `lib/api/appointments.ts` + `lib/hooks/use-free-slots.ts` | `freeSlotsForBooking({ doctorId, durationMinutes, from, days })` + `useBookingFreeSlots(...)`; `CreateAppointmentPayload.labWorkOrderIds?` |
| `components/create-appointment-dialog.tsx` | Prop `presetLabOrder?: { id; label; status; receivedDate? }` — fixes the patient (`patientIsFixed`), renders a « Pose : … » line beside « Suite de : … », sends `labWorkOrderIds: [id]`. Slot strip under Date/Heure **when opened without `defaultTime`**, fed by the dialog's own doctor + duration state; a pick writes into the existing Date + `TimeField` (they stay as the « autre heure » path — no capability removed) |
| `app/lab-orders/page.tsx` | (a) toast action « Planifier la pose » after « Reçu »; (b) the « Voir le RDV » line becomes the pose line — « À planifier » (amber when Reçu) · « Pose le 18 déc. 10:30 » (link) · « RDV de pose passé — Marquer posé »; same as a « Pose » field in the card tree; (c) ⋯ menu: « Planifier la pose » · « Rattacher au RDV du … » (patient's next RDV, when not linked) · « Détacher le RDV »; (d) a « À planifier » filter, **seeded and written** in the URL; (e) mounts `CreateAppointmentDialog` with `presetPatientId/Name`, `presetLabOrder`, `defaultDoctorId = suggestedDoctorId`; (f) `useClinicRealtime(RealtimeResource.Appointments, loadOrders)` beside the lab key — a booking, a Reporter move or a cancellation is an `appointments` broadcast |
| `components/edit-appointment-dialog.tsx` (+ the agenda block's icon row, if it fits) | « Prothèse : couronne céramique · 46 (Reçu) » from `appointment.labOrders`, linking to `/lab-orders?search=…`; « Marquer posé » once the slot has passed |
| `lib/api/lab-orders.ts`, `lib/api/types.ts` | `linkFitting(id, { appointmentId \| null, version })`; new DTO fields; `LabFittingState` union + French labels in one map |

## Key signatures

```csharp
// Domain
public void ScheduleFitting(Guid appointmentId);   // throws InvalidOperationException (FR) when Fitted
public void ClearFitting();

public enum LabFittingState { ToSchedule = 0, Booked = 1, Passed = 2, Fitted = 3 }

// Application — the one rule
public static class LabOrderFitting
{
    public const string AlreadyBookedCode = "lab_order_already_booked";
    public const string FittedCode        = "lab_order_fitted";

    // Linked appointment's (status, start, end) or null → state. Live = TreatmentPlanWorkflowProjection.IsLive.
    public static LabFittingState StateOf(LabOrderStatus status, LinkedVisit? visit, DateTime nowUtc);

    // Guard shared by CreateAppointmentCommand and LinkLabOrderFittingCommand.
    public static Result CanSchedule(LabWorkOrder order, LinkedVisit? currentVisit, Guid patientId, DateTime nowUtc);
}
public sealed record LinkedVisit(Guid AppointmentId, AppointmentStatus Status, DateTime StartUtc, DateTime EndUtc);

public sealed class GetBookingFreeSlotsQuery : IRequest<Result<FreeSlotsDto>>
{
    public Guid? DoctorId { get; init; }        // refused if not this clinic's (« Praticien introuvable. »)
    public int DurationMinutes { get; init; }   // 5..479, else refused
    public DateOnly? From { get; init; }        // default ClinicClock.ClinicToday
    public int Days { get; init; } = 14;        // FreeSlotFinder clamps to 31
}

public sealed class LinkLabOrderFittingCommand : IRequest<Result<LabWorkOrderDto>>
{
    public Guid LabWorkOrderId { get; init; }
    public Guid? AppointmentId { get; init; }   // null = détacher
    public uint Version { get; init; }          // SetExpectedVersion; 0 = not supplied
}
```

```ts
// web
type PresetLabOrder = { id: string; label: string; status: string; receivedDate?: string | null }
function useBookingFreeSlots(args: { doctorId?: string; durationMinutes: number; from?: string; enabled: boolean })
export function FreeSlotPicker(props: {
  slots: FreeSlotsState; value: { day?: string; time?: string }; onPick(day: string, time: string): void
  windowFrom: string; onWindowFrom(iso: string): void; disabled?: boolean
})
```

## Wiring

- No DI: queries/commands are picked up by `AddMediatR`; the helpers are static.
- Realtime: the link command lives in `Features/LabOrders/Commands` → key `laborders` (already declared). The create
  command broadcasts `appointments` only — hence (f) above. **No new `Features/<Area>` folder** (that would emit an
  undeclared key and fail `RealtimeResourceResolverTests`).
- Subscription gate: the new GET is a read; the link command is a write and is gated like every other write.

## Potential pitfalls

- **Route precedence**: `GET appointments/free-slots` beside `[HttpGet("{id}")]` (no `:guid` constraint). Literal
  beats parameter in attribute routing, but pin it with a test.
- **The stale lab edit form**: `UpdateLabWorkOrderCommand` replaces `AppointmentId` with what the form echoes. A
  booking writes the bon's row, so its `xmin` moves and a form opened before it gets a **409**, not a silent detach.
  Assert that in a test — it is the whole protection.
- **Confirmation re-entry** (« créer quand même »): the bon id travels on the create request and nothing is written on
  a refusal, so the retry links exactly once. No `ref` memo needed — but test it.
- **Patient-less booking with `LabWorkOrderIds`** → refused (a busy slot cannot fit a prothèse).
- **Another patient's bon** → `LabOrderAppointmentLink`'s patient half; never trust the dialog's fixed patient.
- **`LabWorkOrderDto` has five producers.** A projection called by four makes the fifth report `ToSchedule` for a
  booked bon — the repo's dominant defect. Add a source-scan guard (`LabOrderCaisseExpenseCoverageTests`' shape).
- **`AppointmentDto` has four build sites**; same rule, same guard idea.
- **SQL « to schedule »**: compare the linked appointment's **start** against `ClinicClock` start-of-today, and its
  status against the live set as a materialised array (an EF filter cannot call `IsLive`).
- **Slot strip refetch**: doctor or duration change → refetch, debounced; `from` defaults to `todayLocalIso()`.
- **Wording**: « Pose le 18 déc. » is a booking (a fact). After the slot, say « RDV de pose passé », never « Posé »,
  until somebody marks it (`never-state-the-next-step-as-a-fact`).
- **409 on the link command** goes through `useConflict` (« Recharger »), never a bare `setError`.
- **Codes are snake_case** and the client branches on them, never on the French sentence.
- **Height**: the booking dialog grows by the strip — check at **1536 × 730** (owner's laptop) and as a sheet below `md:`.

## Blast radius (fill the third column with greps before the first edit)

| # | Touching | Other consumers | Verdict |
|---|---|---|---|
| 1 | `LabWorkOrder.AppointmentId` meaning | lab page « Voir le RDV », Create/Update lab commands, `LabOrderAppointmentLink`, `CalendarImportRevertRules.LabOrderBlocker`, FK `SetNull` | must re-test |
| 2 | `CreateAppointmentCommand` (+ `LabWorkOrderIds`) | 7 booking callers + waiting list + recurring expansion — all omit it | unaffected — additive, create-only |
| 3 | `FreeSlotsDto` mapping extracted | « Reporter » endpoint | must re-test |
| 4 | `PostponeForm` → `FreeSlotPicker` | agenda ⋯, « À clôturer », post-visit popup | must re-test |
| 5 | `CreateAppointmentDialog` (prop + strip) | patient file, plans strip, traitements en cours, devis workspace, devis list, suites à planifier, waiting list, agenda | must re-test — strip present only without `defaultTime` |
| 6 | `AppointmentDto.LabOrders` | 4 build sites | must change — all four |
| 7 | `LabWorkOrderDto` derived fields | 5 producers | must change — all five |
| 8 | lab page realtime | `appointments` key now also refetches lab rows | must re-test (no refetch storm) |
| 9 | `ExportTables.LabOrders` | CSV export | unaffected — no column added (a « RDV de pose » column is optional) |
| 10 | clinic archive / `verify-schema` | derived from the EF model | unaffected — no schema change |

## Test strategy

**Unit (xUnit + Moq, unfiltered suite)**
- `LabWorkOrderFittingTests` (domain): schedule on Sent/InProgress/Received; refused on Fitted; a re-schedule replaces; clear.
- `LabOrderFittingStateTests`: the truth table — no link · cancelled/no-show link · live upcoming · live passed (`AwaitingClosure`, `Completed`) · Fitted — each × status.
- `CreateAppointmentLabLinkTests`: links in the **same** save (one `SaveChangesAsync`); other patient refused; other clinic refused; Fitted refused (`lab_order_fitted`); upcoming live pose refused (`lab_order_already_booked`); past pose replaced; patient-less refused; an `AllowOverlap` re-entry links once; omitted field = behaviour unchanged.
- `LinkLabOrderFittingCommandTests`: link · detach · stale version → 409 · appointment of another patient · cancelled appointment refused.
- `GetBookingFreeSlotsQueryTests`: foreign doctor refused; duration bounds; same doctor + duration gives the same days as the by-appointment query minus the exclusion.
- Guards: every `LabWorkOrderDto` producer calls `LabOrderFittingProjection`; every `AppointmentDto` build site fills `LabOrders`.
- Route test: `/appointments/free-slots` resolves to the new action, not `{id}`.

**Browser (`/test-in-browser`, one plan, one launch; then `/fix-qa-findings`)**
- A — happy path: bon → « Reçu » → toast « Planifier la pose » → dialog (patient fixed, « Pose : … » line, step suggestion) → pick a slot → save → lab row « Pose le … » → RDV shows « Prothèse ».
- B — alternates: book from the ⋯ menu on a « Envoyé » bon; « Rattacher au RDV du … »; « Détacher »; booking with the treatment step attached → « Traitements en cours » no longer says « Pose à planifier ».
- C — edges: slot taken → « créer quand même » → one link; second upcoming pose refused with the date named; RDV cancelled → « À planifier »; Reporter move → lab date follows; stale edit form → 409 + « Recharger »; « À planifier » filter survives F5 and a shared link.
- D — regression sweep: rows 1, 3, 4, 5, 8 of the blast-radius table; at 320 / 390 / 820 / 1180 / 1440 and 1536 × 730.

**e2e** — add `LAB-*` rows to `features/e2e-hot-paths/scenarios.md` (layer: browser — the link is set by a `.tsx`
payload, so a wire test would pass while the dialog forgot to send it) and run `node e2e/scripts/check-coverage.mjs`.

**Gates** — `npm run check:responsive` + `npx tsc --noEmit` + `npm run build`; the unfiltered `dotnet test`; no
`verify-schema` diff expected (say so in the PR).
