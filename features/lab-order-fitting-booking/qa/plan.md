# QA plan — Prothèse reçue → RDV de pose

**Written:** 2026-12-15
**Change under test:** `feature/lab-fitting-booking` (uncommitted, worktree) vs origin/main d900b8c4
**Rendering files in the diff:** 7 — `app/lab-orders/page.tsx`, `components/create-appointment-dialog.tsx`,
`components/appointment-postpone-dialog.tsx`, `components/edit-appointment-dialog.tsx`,
`components/free-slot-picker.tsx` (new), `components/lab-orders/appointment-lab-orders.tsx` (new),
`lib/hooks/use-free-slots.ts`
**Blast-radius table:** features/lab-order-fitting-booking/blast-radius.md (8 rows `must re-test`)
**Budget:** large (shared booking dialog) → tiers A,B,C,D · 24 scenarios
**Stack:** API :5098 on the DB copy `clinic_labfit_qa` · web standalone :3098 · account `qa.doctor` (no TOTP)

## Fixture (arranged over the API by `qa/arrange.mjs`)

Patient « Pose QA <run> » with: **B1** Couronne QA-A · 14 · Envoyé · **B2** Bridge QA-B · 36 · Reçu ·
**B3** Inlay QA-C · 26 · Reçu, linked to a visit **yesterday** (V0) · **B4** Facette QA-D · 11 · Posé ·
a future visit **V1** (in 3 days, 10:00). No cost on any bon (no caisse movement).

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/lab-orders?search=<patient>` | B1's Stade select → « Reçu » | toast « Statut mis à jour : Reçu » carries a « Planifier la pose » button | browser | 1440 |
| A2 | toast action | press « Planifier la pose » | booking dialog opens: patient fixed (name shown), badge « Pose : Couronne QA-A · dent 14 », a « Créneaux libres » strip with day chips and times, and the first free day + time already selected (one highlighted time) — run 2, F-1 | browser | 1440, 1536×730 |
| A3 | booking dialog | pick a free time in the strip, « Créer » | dialog closes; B1's row reads « Pose le … à HH:MM » (link) | browser | 1440 |
| A4 | — | B1 re-read | `AppointmentId` = the new visit; the visit exists for the patient | sql | — |
| A5 | `/lab-orders` ⋯ of B2 | « Rattacher au RDV du <V1> » | toast « Rendez-vous de pose rattaché »; B2 row reads « Pose le <V1> » | browser | 1440 |
| A6 | B3 row | « RDV de pose passé » + « Marquer posé » shown; press it | B3 Stade reads « Posé » | browser | 1440 |
| A7 | `/appointments?appointmentId=<V1>` | open the visit | header shows « Prothèse : Bridge QA-B · dent 36 (Reçu) », no « Marquer posé » (future) | browser | 1440 |
| A8 | `/appointments?appointmentId=<V0>` | open the past visit, B3 restored to Reçu first | « Prothèse : Inlay QA-C · dent 26 (Reçu) » + « Marquer posé »; press → « (Posé) » | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | API | create a 2nd future visit with `labWorkOrderIds:[B2]` (B2 booked) | 4xx, `code = lab_order_already_booked`, no visit written | api | — |
| B2 | ⋯ of a Booked bon | open menu | no « Planifier la pose »; « Détacher le RDV » present | browser | 1440 |
| B3 | ⋯ of B2 | « Détacher le RDV » | toast « Rendez-vous de pose détaché »; row back to « Pose à planifier » (amber: Reçu) | browser | 1440 |
| B4 | ⋯ of B4 (Posé) | open menu | none of the three pose entries | browser | 1440 |
| B5 | toggle | press « Pose à planifier » | `aria-pressed=true`, URL has `fitting=to-schedule`, B4 (Posé) and booked rows absent | browser | 1440 |
| B6 | reload with the URL | F5 | toggle still pressed, same rows | browser | 1440 |
| B7 | API | `GET /lab-orders/export?fitting=to-schedule` | 200, CSV without B4 | api | — |
| B8 | agenda | click an empty agenda cell (time chosen) | booking dialog shows **no** « Créneaux libres » strip | browser | 1440 |
| B9 | API | `PUT /lab-orders/{B4}/fitting` with V1 | 4xx `lab_order_fitted` | api | — |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px | `/lab-orders` card list | « Pose » field on each card; no horizontal scroll in `main` | browser | 320 |
| C2 | 390 px dialog | booking dialog from a bon | badge wraps inside the panel; strip chips scroll in their row; no `main`/dialog sideways scroll | browser | 390 |
| C3 | 730 px tall | booking dialog from a bon at 1536×730 | « Créer » reachable (footer on screen) | browser | 1536×730 |
| C4 | 820 px | `/lab-orders` (card tree under `lg:`) | pose field + ⋯ reachable | browser | 820 |

## Tier D — regression sweep (from the blast-radius table)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1 `AppointmentId` | « Modifier » a linked bon, save | `AppointmentId` unchanged after the save | sql | — |
| D2 | #5 mapping | `GET /appointments/{V1}/free-slots` (Reporter) | 200, same shape (`days[].starts`) | api | — |
| D3 | #7 PostponeForm | a 60-min visit (arranged) opened in Jour, ⋯ « Reporter… » (a 30-min block has no ⋯) | day chips « N libres » + Matin/Après-midi times + « Autre heure… » | browser | 1440 |
| D4 | #8 booking dialog | patient page « Planifier un rendez-vous » (no time) | strip shown with a time selected, no « Pose : » badge, patient preselected — run 2, F-2 | browser | 1440 |
| D5 | #10 realtime | — | not exercised in the browser (needs a second client) | — | — |
| D6 | #12 edit dialog | a visit with no bon | no « Prothèse » line | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| Realtime refetch on an `appointments` broadcast | needs a second signed-in client; covered by code reading (one `useClinicRealtime` call) |
| Google Calendar text | out of v1 (D6) |
