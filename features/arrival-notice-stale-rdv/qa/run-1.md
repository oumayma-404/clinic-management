# QA run 1 — « Signaler l'arrivée » leaves the RDV window stale

**Date:** 2026-12-09 (~20:50 Tunis)
**Cycle:** 1 of at most 3
**Plan:** features/arrival-notice-stale-rdv/qa/plan.md (A4 · B7 · C4 · D5 → 13 browser rows + 7 e2e rows)
**Driver:** features/arrival-notice-stale-rdv/qa/walk.mjs (one launch, 63 s)
**Code under test:** `fix/arrival-notice-stale-rdv` @ 2065f648
**Environment:** isolated — DB copy `clinic_arrival_qa` (from `clinic_management`), bucket `arrival-qa`, API :5096 (`bin/Debug` of this worktree, started 20:40), web standalone :3096 (built from this worktree), headless Chrome via playwright-core. Shared stack not touched.
**Peer sessions live during the run:** clinic-management-cc (busy), -9d, -f1, -20 (idle) — none on these ports or this DB
**Accounts:** admin dentist (salma.benyoussef) · secretary qa.secretary — each row books its own patient for a fresh dentist « QA Arrivee-… »
**Widths looked at:** 1536×730 (A1, A3, B1, B4, B5, C3, D1, D3) · 320×700 (C1)
**Status:** RED (1 finding: 1 major)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | « En cours » → arrival → « Planifié », note kept, no banner, button « Signalé à 20:50 par … »; shots/A1-after-arrival-1536x730.png |
| A2 | ✅ | window closed; API notes = typed, Scheduled, lane Waiting |
| A3 | ✅ | same as A1/A2 signed in as the secretary (« Signalé à … par Ines Gharbi ») |
| A4 | ⏭ | e2e CHAT-09 — deferred to the full suite on the final code (it passed on 2065f648 earlier today, 8/8 staff-chat) |
| B1 | ✅ | « Absent » picked (« non enregistré »), arrival → « Planifié », no banner naming « Statut », saved Scheduled |
| B2 | ✅ | « Signalé à … » → confirm → « Signaler à nouveau » → toast; save stored the note |
| B3 | ✅ | arrival sent over the API while the window was open; the window's press → « déjà signalé » confirm naming who → resend → save stored the note |
| B4 | ✅ | banner « Modifié entre-temps par quelqu'un d'autre : « Notes » » — no « Statut »; colleague's note shown and saved; shots/B4-banner-1536x730.png |
| B5 | ❌ F-1 | immediate « Enregistrer » → 409 banner; note not stored; shots/B5-after-fast-save-1536x730.png |
| B6 | ✅ | arrival + immediate « Fermer », visit 2 opened from the agenda: still visit 2 after 2.5 s, saved; visit 1 untouched, waiting |
| B7 | ⏭ | e2e CHAT-05 — deferred to the full suite on the final code |
| C1 | ✅ | 320: « Signalé à … » inside the panel, no sideways scroller; shots/C1-after-arrival-320.png |
| C2 | ✅ | reopen A1, new note, saved; still Scheduled + Waiting |
| C3 | ✅ | « Annuler le RDV » right after an arrival: Cancelled, no refusal; shots/C3-after-cancel-1536x730.png |
| C4 | ⏭ | e2e EDIT-06/07 — deferred to the full suite on the final code |
| D1 | ✅ | agenda bell (secretary): toast, bell → « Signalé à … — signaler à nouveau », lane Waiting; shots/D1-bell-1536x730.png |
| D2 | ✅ | agenda « ⋯ » → « Signaler l'arrivée »: toast, menu closed, lane Waiting |
| D3 | ✅ | /salle-attente lists A1's patient; shots/D3-salle-attente-1536x730.png |
| D4 | ⏭ | e2e EDIT-05 — deferred to the full suite on the final code |
| D5 | ⏭ | full e2e suite — run once on the final code, after the fix cycle |

## Findings

### F-1 · major · « Enregistrer » pressed right after « Signaler l'arrivée » is still refused

- **Repro:** open a RDV of today, type a note, press « Signaler l'arrivée » and then « Enregistrer » at once (before the button stops spinning).
- **Expected:** saved; no « modifié par quelqu'un d'autre ».
- **Actual:** « Cet enregistrement a été modifié par quelqu'un d'autre pendant votre saisie » + « Recharger »; the note is not stored (`notes=null`); the arrival is kept.
- **Evidence:** shots/B5-after-fast-save-1536x730.png; API read after the run.
- **Suspected owner:** `web/components/edit-appointment-dialog.tsx` — the save buttons stay enabled while `arrival.control.sending`, so the PUT leaves with the version read before the arrival wrote the row.
- **Regression?** No — the same refusal existed before the fix for every press; the fix closed it only once the re-read lands.

## Observations (off-plan)

- Every QA visit is on one dentist at overlapping times, so the récapitulatif shows « Chevauchement » / « déjà un rendez-vous » warnings. Expected from the arrange, not chased.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| (all) | « the new dentist has no Doctor row » | `/users` answers `{ value }`; the probe did not unwrap it as `e2e/lib/api.ts` does |
| B1 | ⏭ « no other statut offered » | from « En cours » a human may pick Terminé / Annulé / Absent; the probe excluded all three — now picks « Absent » |
| B6 | strict-mode violation | the header ✕ and the footer button are both named « Fermer » |
| C1 | « sideways scroll » | the probe counted `sr-only` lines and a `truncate` label (overflow hidden by design); now only scrollers count |
| C3 | « stored status Scheduled » | the confirm makes the window `aria-hidden`, so the probe read « closed » before the PUT returned; now waits for the confirm, then polls the stored status |

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | « Enregistrer » and the « ⋯ » menu locked only on the window's own `loading`, so a press during the arrival (or Enter in a field) sent the version read before the arrival wrote the row | `web/components/edit-appointment-dialog.tsx` — `arrivalInFlight` locks « Enregistrer », the « ⋯ » trigger and `handleUpdate` until the arrival and its re-read are done | this window only (blast-radius row 7); the two agenda doors hold no version |

**Guards added:** none — the rule is one boolean in one file, and B5 / B5b in `walk.mjs` hold it.
**Gates after the last edit:** check:responsive ✅ (93) · tsc ✅ · build ✅ — no `api/` change, so no dotnet test.
**Re-run:** run-2.md
