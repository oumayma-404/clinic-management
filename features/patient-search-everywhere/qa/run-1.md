# QA run 1 — Patient search everywhere (+ role label)

**Date:** 2026-12-15
**Plan:** `plan.md` (30 rows) + **B9** added during triage (see F2)
**Driver:** `walk.mjs` (playwright-core, `channel: 'chrome'`, headless) + `api-checks.mjs`
**Environment:** isolated stack — API :5099 (branch build, DB `clinic_pse_qa` = copy of `clinic_management`
migrated to `20261204_AddPatientNumber`, bucket `pse-qa-throwaway`), web `next dev` :3099 started this session.
Shared stack untouched. Peers live: « Endodontic fields for odontogramme », « Free patient history section »,
« Lab order appointment booking », « Tdental prod user migration timeline » (busy), « Usage dashboard artifact »
(idle) — none on :5099/:3099 or `clinic_pse_qa`.
**Accounts:** admin Salma (TOTP), qa.doctor (390 × 844, `hasTouch`, coarse pointer), qa.secretary.
**Widths looked at:** 1440 × 900 (all A/B/D rows) · 320 × 720 (C1, D10) · 390 × 844 coarse (C2) · 820 (D10) ·
1536 × 730 (C5). Screenshots in `shots/`, each read.
**Mutations:** none — every dialog closed with Escape, nothing saved.

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | RDV picker placeholder « Nom, téléphone ou N° »; `98112003` → « Youssef Mrad · N° 8 · +21698112003 » (`A1-rdv-phone.png`) |
| A2 | ✅ | « N° 8 » → P first; trigger reads « Youssef Mrad » after pick |
| A3 | ✅ | Facture picker: « 8 » → P first « N° 8 · +21698112003 » (`A3-facture-picker.png`) |
| A4 | ✅ | Devis picker: « Mrad Youssef » (reversed) → P |
| A5 | ✅ | Bon de prothèse picker: phone → P |
| A6 | ✅ | Liste d'attente picker: « N° 8 » → P first |
| A7 | ✅ | Ordonnance: picked by phone; name carried into the document body (`A7-document-picked.png`) |
| A8 | ✅ | api — exact N° first |
| A9 | ✅ | api — 8 lists find P by phone and by N° |
| A10 | ✅ | `/factures`: placeholder « N° de facture, nom, téléphone ou N° du patient… »; « N° 8 » → 6 rows, all P's |
| A11 | ✅ | `/users` list + « Rôle » options read « Assistant(e) / Secrétaire »; no bare « Secrétaire » — **but cut, see F1** |
| B1 | ✅ | `/api/patients` aborted → « Impossible de joindre le serveur… Réessayer », no « Aucun patient »; retry lists P |
| B2 | ✅ | « a » → 0 requests, 0 rows; « 7 » → 1 request |
| B3 | ✅ | « Aucun patient pour « zzqxw ». » |
| B4 | ✅ | Draft invoice edit: trigger « E2E Brouillon-muh0hq750 » |
| B5 | ✅ | `/appointments?patientId=P` → trigger « Youssef Mrad » |
| B6 | ✅ | `/documents/prescription?patientId=P` → trigger « Youssef Mrad », no alert |
| B7 | ✅ | Waiting-list edit: picker disabled, « Mehdi Bouazizi » |
| B8 | ✅ | api — archived X absent from the picker read |
| **B9** | ❌ | **F2** — held answer: « Aucun patient pour « Mrad ». » shown while « Mrad » is still searching (`B9-while-searching.png`) |
| C1 | ✅ | 320: popover right 296, rows wrap, `main`/dialog overflow 0 (`C1-320-picker.png`) |
| C2 | ✅ | 390 coarse: result row 60 px (≥ 44) (`C2-390-coarse-picker.png`) |
| C3 | ✅ | `belhadj-mtsp3hfe` → « Émna Bélhadj-mtsp3hfe · N° 349 » |
| C4 | ✅ | api — archived X's devis returned by its list |
| C5 | ✅ | 1536 × 730: 20 rows, popover 294→641, list scrolls inside, footer buttons visible (`C5-1536x730-popover.png`) |
| D1 | ✅ | `/patients`: placeholder « Nom, téléphone ou N° »; P by phone and first by « N° 8 » |
| D2 | ✅ | `/fichiers`: « Mrad » → P's card |
| D3 | ✅ | api — invoice N°, devis N°, prosthetist, waiting note still match |
| D4 | ✅ | `/treatment-plans` « N° 8 »: 5 rows across both sections, all P's |
| D5 | ✅ | api — dépense by libellé, chèque by bank |
| D6 | ✅ | Header: « 8 » → P first « N° 8 · +21698112003 » |
| D7 | ✅ | « Qui arrive ? »: phone → « Youssef Mrad · N° 8 · +21698112003 · Sans RDV » |
| D8 | ✅ | Staff chat « Joindre un patient »: « N° 8 » → P with detail |
| D9 | ✅ | « Changer de patient »: « N° 6 » → « Mehdi Bouazizi · N° 6 · +21692110877 » |
| D10 | ❌ | **F1** — 320: no sideways scroll, but label cut (138 px for 154). 820: whole ✅ |
| D11 | ✅ | Secretary rail foot « Assistant(e) / Secrétaire », whole (149 px) |

**Probe bugs fixed in-run (re-driven, not product):** B3 / C3 read the previous term's list (the picker keeps
its last answer until the new one lands — the probe now waits for that term's response) · D4 counted the
worklist's group-header rows (« À PLANIFIER ») as non-P rows · D2 looked for « Youssef Mrad » where the card
prints « Mrad Youssef ».

## Findings

### F1 — major — the new role label is cut on `/users`
- **Repro:** `/users` as admin at 1440; read the « Rôle » column of a secretary row. Same at 320 (card form).
- **Expected:** « Assistant(e) / Secrétaire » readable (blast-radius row 9).
- **Actual:** « Assistant(e) / … » — the value span is 100 px wide for 154 px of text at 1440; 138 px at 320.
  Fine at 820 (154 px).
- **Evidence:** `shots/A11-users-1440.png`, `shots/D10-users-320.png`; measured `scrollWidth 154 > clientWidth 100`.
- **Owner:** `web/components/user-management.tsx:833` (`SelectTrigger … w-[150px]`, table) and `:760` (card field,
  label-left / value-right).

### F2 — major — the patient picker says « Aucun patient » for a term it has not searched yet
- **Repro:** RDV picker → type « zzqxw » (empty answer) → type « Mrad » on a slow link (answer held 2.5 s).
- **Expected:** « Recherche… » until « Mrad » is answered.
- **Actual:** « Aucun patient pour « Mrad ». » for the whole debounce + request — the previous empty answer is
  relabelled with the new term. « Nouveau patient » sits right above it: a duplicate-patient path.
- **Evidence:** `shots/B9-while-searching.png`; walk log « 800 ms after typing « Mrad »: « Aucun patient pour « Mrad ». » ».
- **Owner:** `web/components/patients/patient-picker.tsx` — the render tests `searching && !results`; the results
  are not tied to the term they answer, and `searching` is false during the 250 ms debounce.

## Observations (off-plan)
- Header search at 320 clips its placeholder to « Nom, télé » (before: « Rechercher » clipped the same way); the
  box keeps `aria-label="Rechercher un patient"`. Not filed.

**Status: RED (2 findings)**

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F1 | confirmed (regression, blast-radius row 9) | a fixed `w-[150px]` table trigger and a card trigger that truncates (`block truncate` value) — sized for « Secrétaire » | `user-management.tsx` | only `/users` fixes a width; the other label sites wrap (sidebar foot measured whole) |
| F2 | confirmed + same defect in 3 siblings | the answer was not tied to the term it answers, and « searching » was false during the debounce | new `usePatientSearch` in `lib/patient-search.ts`; `patient-picker`, `patient-link-picker`, `patient-search-list`, `arrival-search`, `dashboard-header` | 5 consumers, all migrated; header was already right, moved for one owner |

**Guards added:** N63 rewritten — no `.tsx` calls `patientsApi.list(`, the hook must ask with a `searchTerm`, and a
screen using the hook that prints « Aucun patient » must gate it on `"answered"`. Red-proofed with a throwaway file
(both hits fired), green after removal.
**Gates after the last edit:** check:responsive 95/95 ✅ · tsc ✅ · build ✅ · no backend change (dotnet unchanged: 7942 ✅).
**Re-run:** run-2.md — GREEN (33/33 browser rows + 6 api rows, 0 ⏭)
