# QA run 1 — Prothèse reçue → RDV de pose

**Date:** 2026-12-15 (≈ 22:15, i.e. after the cabinet's hours — which is what surfaced F-1)
**Cycle:** 1 of at most 3
**Plan:** features/lab-order-fitting-booking/qa/plan.md (28 rows: A8 B9 C4 D6 + A8-prep)
**Driver:** features/lab-order-fitting-booking/qa/walk.mjs · fixture `arrange.mjs` run 00710
**Environment:** isolated, owned by this session — API :5098 (`dotnet run --no-build`, branch build) on the DB copy
`clinic_labfit_qa` · web :3098 (`node .next/standalone/server.js`, built with the :5098 env) · postgres `clinic-postgres`
**Peer sessions live during the run:** go with 1 (busy), go with the short fiche (busy), approved, implement it (busy),
Usage dashboard artifact (idle), tdental office prod user (idle) — none on :5098/:3098 or `clinic_labfit_qa`
**Widths looked at:** 320 · 390 · 820 · 1440 · 1536×730
**Status:** RED (3 findings: 2 major, 1 minor)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | toast « Statut mis à jour : Reçu » + « Planifier la pose »; shots/A1-toast-1440.png |
| A2 | ❌ F-1 | patient fixed, badge « Pose : Couronne QA-A · dent 14 », 5 day chips — but the form sits on **today 22:15**, « Le cabinet est fermé ce jour-là », no time offered; shots/A2-dialog-1440.png |
| A3 | ✅ | picked « Lun. 21 · 09:00 » → row « Pose le 21 déc. à 09:00 »; shots/A3-row-1440.png |
| A4 | ✅ | `AppointmentId` = 0b9a8eca…, the patient's visit 2026-12-21 08:00 UTC |
| A5 | ✅ | « Rattacher au RDV du 18 déc. à 10:00 » → toast + row « Pose le 18 déc. à 10:00 » |
| A6 | ✅ | « RDV de pose passé » + « Marquer posé » → Stade « Posé »; shots/A6-passed-1440.png |
| A7 | ✅ (probe) | « Prothèse : Bridge QA-B · dent 36 (Reçu) », no « Marquer posé »; shots/A7-edit-v1-1440.png. Text read `36(Reçu)` → F-3 |
| A8 | ✅ (probe) | line + « Marquer posé » present on the past visit; shots/A8-missing.png. Press not driven (probe matched the text first) — re-driven in run 2 |
| B1 | ✅ | 400 `lab_order_already_booked`, visits 3 → 3 |
| B2 | ✅ | menu: Détacher le RDV · Modifier · Supprimer |
| B3 | ✅ | toast « Rendez-vous de pose détaché », « Pose à planifier » amber |
| B4 | ✅ | menu: Modifier · Supprimer |
| B5 | ✅ | `aria-pressed=true`, `fitting=to-schedule`, rows: Bridge only; shots/B5-toggle-1440.png |
| B6 | ✅ | same after F5 |
| B7 | ✅ | 200 CSV, Couronne-era header, no Facette |
| B8 | ✅ | agenda cell → no « Créneaux libres »; shots/B8-cell-dialog-1440.png |
| B9 | ✅ | 400 `lab_order_fitted` |
| C1 | ✅ | 320: `main` overflow 0, « Pose » fields on the cards; shots/C1-cards-320.png |
| C2 | ✅ | 390: dialog 0–390, badge inside, no sideways scroller; shots/C2-dialog-390.png |
| C3 | ✅ | 1536×730: « Créer le rendez-vous » at y 617–653; shots/C3-dialog-1536x730.png |
| C4 | ✅ | 820: cards, overflow 0, ⋯ reachable |
| D1 | ✅ | « Modifier » + save keeps `AppointmentId`, notes saved |
| D2 | ✅ | `GET /appointments/{id}/free-slots` 200, `days[].starts` |
| D3 | ⏭ | not exercised — the agenda's ⋯ renders only on a block ≥ 36 px; the fixture visit is 30 min (24 px). Run 2 arranges a 60-min visit |
| D4 | ❌ F-2 | patient page « Planifier un RDV » → dialog on 15/12 22:15, **no strip**; shots/D4-patient-booking-1440.png |
| D5 | ⏭ | not exercised — realtime needs a second signed-in client |
| D6 | ✅ | bon-less visit: no « Prothèse » line |

## Findings

### F-1 · major · The booking dialog opens on a time that is not free

- **Repro:** after hours (22:15), `/lab-orders` → a bon « Reçu » → « Planifier la pose ».
- **Expected:** like « Reporter », the form lands on the first free start (Demain 09:00…), highlighted in the strip.
- **Actual:** Date 15/12/2026, Heure 22:15; the strip reads « Heures libres · mardi 15 décembre — Le cabinet est fermé
  ce jour-là. »; « Créer le rendez-vous » as-is books 22:15 behind an out-of-hours prompt.
- **Evidence:** shots/A2-dialog-1440.png.
- **Suspected owner:** `web/components/create-appointment-dialog.tsx` — the strip reads the form's date
  (`dateIso`) but nothing seeds it; `PostponeForm` uses `firstFreeDay(offered)`.
- **Regression?** No — new with this change (the strip is new). Applies to every door that opens without a time.

### F-2 · major · « Planifier un RDV » from the patient file shows no free slots

- **Repro:** `/patients/<id>` → « Planifier un RDV ».
- **Expected:** blueprint D3 — the strip whenever the dialog opens without a time, « fiche patient » named first.
- **Actual:** the button routes to `/appointments?patientId=…`, and the agenda always passes its `selectedDate`
  (with the current time) as `defaultDate`/`defaultTime`, so `offersFreeSlots` is false.
- **Evidence:** shots/D4-patient-booking-1440.png.
- **Suspected owner:** `web/app/appointments/page.tsx:646` (the dialog's `defaultDate`/`defaultTime`) and the
  `?patientId=` effect at `:356`.
- **Regression?** No — the door never had a strip; it is a gap in the feature's own contract (plan D4).

### F-3 · minor · The RDV window's prothèse line reads « dent 36(Reçu) »

- **Repro:** open a visit that is a pose (`/appointments?appointmentId=<V1>`).
- **Expected:** « Prothèse : Bridge QA-B · dent 36 (Reçu) » as text and as the link's accessible name.
- **Actual:** `innerText` / accessible name « … dent 36(Reçu) » — the gap is a `ms-1` margin, not a space.
- **Evidence:** run log A7 head.
- **Suspected owner:** `web/components/lab-orders/appointment-lab-orders.tsx` (the status `<span className="ms-1">`).
- **Regression?** No.

## Observations (off-plan)

- A8's récapitulatif warns « Ce praticien a déjà un rendez-vous à 10:00 (patient : « Pose QA27280 ») » — the
  aborted first fixture (run 27280) booked the same slots. Fixture overlap, not a product defect.

## Probe bugs fixed (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| all | every page « Connexion au serveur impossible » (first launch) | drove `127.0.0.1:3098`; the API's CORS allows `localhost:3098` only |
| B1 | first launch: 201 and B2 linked | B1 ran while A5 had failed, so B2 was not booked — guarded now (skips unless B2 is `Booked`); fresh fixture |
| A2 | « patient not shown » | `innerText` taken before the patient read resolved; the screenshot shows « Pose QA00710 » |
| A7 · A8 | « line not found » | probe expected « 36 (Reçu) » with a space (F-3); A8's button count was read after closing the dialog |
| D3 | « no ⋯ » | the ⋯ is withheld on blocks under 36 px (deliberate, AC-24) |

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | the strip showed free days but nothing put the dialog's date/time on one — it kept « now » | `create-appointment-dialog.tsx` (seed effect, `slotDecidedRef`) | 1 dialog; `defaultDay` callers (plans strip, traitements en cours) seed the time only — row 13 |
| F-2 | confirmed | the agenda always passed its own instant, so the patient-file door (`?patientId=`) hid the strip | `app/appointments/page.tsx` | agenda cell + patient door — row 14 (B8 + D4) |
| F-3 | confirmed | a `ms-1` margin, not a space, so the text read « 36(Reçu) » | `lab-orders/appointment-lab-orders.tsx` | 1 file — row 15 |

**Probes changed for run 2:** A2 waits for the patient and asserts one seeded time · A8 counts the button before
closing · D3 arranges a 60-min visit and opens its day in Jour · D4 asserts a seeded time. No row removed.
**Gates after the last edit:** check:responsive ✅ (93) · tsc ✅ · build ✅ · web :3098 rebuilt and restarted ·
API unchanged (no restart).
**Re-run:** run-2.md — GREEN (23 ✅, 1 ⏭ D5 realtime)
