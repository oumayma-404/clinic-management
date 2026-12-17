# Prothèse reçue → RDV de pose — what shipped

> Built 2026-12-15 on `feature/lab-fitting-booking` from `origin/main` d900b8c4. Decision record:
> [`blueprint.md`](blueprint.md) (Option 1 of `/think-solution`). QA: [`qa/`](qa/).

## The flow

- A bon set to **« Reçu »** answers with a toast carrying **« Planifier la pose »**; the row says « Pose à
  planifier » in amber, and the ⋯ menu offers « Planifier la pose » at any stage but « Posé » (D2).
- « Planifier la pose » opens the **ordinary** `CreateAppointmentDialog`: patient fixed, badge « Pose : Couronne ·
  dent 14 », and a **« Créneaux libres »** strip — Reporter's picker, extracted to `components/free-slot-picker.tsx`.
- Saving creates the visit **and** points the bon at it in one transaction (`CreateAppointmentCommand.LabWorkOrderIds`).
- The bon then reads « Pose le 18 déc. à 10:00 » (a link to the visit); the visit's window reads
  « Prothèse : Couronne · dent 14 (Reçu) ».
- Once the slot has **started**, both surfaces offer « Marquer posé ». Nothing marks a pose by itself (D4).
- « Rattacher au RDV du … » links a bon to the patient's next visit that already exists; « Détacher le RDV » undoes it.
- « Pose à planifier » (toggle, URL `?fitting=to-schedule`, also on the CSV export) lists what still needs a slot.

## Decisions that are easy to undo by accident

- **No migration — the link is `LabWorkOrder.AppointmentId`** (D1). No screen ever set it before (pre-check: 0 rows on
  the dev database), so its meaning was narrowed to « le RDV de pose ». A move in « Reporter » is followed for free
  (the link is an id); a cancelled visit sends the bon back to « À planifier » because the read looks at the visit's
  status, never at a stored flag.
- **`LabFittingState` is derived, never stored**: `ToSchedule · Booked · Passed · Fitted`. `LabOrderFitting` is the one
  rule; the SQL filter in `LabWorkOrderRepository` is its paged twin and must answer the same thing.
- **`LabWorkOrderDto` has five producers and `AppointmentDto` four build sites.** `LabOrderFittingCoverageTests` scans
  them: a producer that skips `LabOrderFittingProjection` would report « À planifier » for a booked bon with no error.
- **One upcoming pose per bon** (D5): a second booking is refused with `lab_order_already_booked`; a **past** one is
  replaced freely (an essai done, the piece back at the lab). A « Posé » bon refuses any link (`lab_order_fitted`).
- **The strip appears only when the dialog opens without a time** (D3) — an agenda click already chose one.
  The patient file's « Planifier un RDV » (`/appointments?patientId=`) chose none, so the agenda passes it no
  instant (QA run 1, F-2).
- **The strip puts the dialog on the first free slot, once** (`slotDecidedRef`). Without it the strip listed free
  days while the fields still read « now » — 22:15 on a closed day (QA run 1, F-1). Any hand-picked date or time
  ends the seed; a `defaultDay` caller gets that day's first free time only.
- **« Rattacher » never offers the visit the bon already points at** — `PatientNextAppointmentId` is filled only for
  `ToSchedule`/`Passed`, and only when it differs from the linked visit.
- **The stale lab form is protected by `xmin`**: a booking writes the bon's row, so a « Modifier » form opened before
  it gets a 409, not a silent detach. An ordinary save keeps `AppointmentId` (QA D1).

## Deviations from the blueprint

| Blueprint | Shipped | Why |
|---|---|---|
| `SuggestedDoctorId` on the bon read | not built | the dialog already pre-fills the practitioner; nothing read it |
| `presetLabOrder` carries the DTO | `{ id, label }` | the dialog needs a name to show and an id to send, nothing else |
| `components/appointments/free-slot-picker.tsx` | `components/free-slot-picker.tsx` | `components/` has no `appointments/` folder; the postpone dialog sits at the root |
| « Marquer posé » once the slot has **ended** | once it has **started** | the pose happens during the séance; the dentist marks it from the chair |
| — | `clearFilters` also resets the laboratory filter | adjacent defect: « Effacer les filtres » left the list as empty as before |
| — | lab-order status labels moved to `lib/api/lab-orders.ts` | the RDV window needs them too; one map, not two |

## Out of v1 (D6)

A dashboard chip « prothèses à planifier », a notification on arrival, « Posé » proposed at fiche save, the pose in
the Google event text. Each is its own mirrored-set change.
