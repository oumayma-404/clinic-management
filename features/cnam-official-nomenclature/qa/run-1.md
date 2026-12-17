# QA run 1 — CNAM rallumée (codes officiels, documents seulement)

**Date:** 2026-12-08
**Cycle:** 1 of at most 3
**Plan:** features/cnam-official-nomenclature/qa/plan.md (26 scenarios: A15 B6 C4 D6 — plus A6 at 390)
**Driver:** features/cnam-official-nomenclature/qa/walk.mjs (driven three times inside this run: two probe-fix re-drives, no source change)
**Environment:** isolated — API :5096 (worktree `bin/Debug`, started by me) · web `next dev` :3096 (worktree, started by me) ·
DB `clinic_cnam_qa` (copy of `clinic_management`, Google/SMS/WhatsApp credentials and push tokens stripped) · bucket `cnam-qa-throwaway` · own headless Chrome
**Peer sessions live during the run:** clinic-management-9d, -f1, -20, -60 (all idle) — none share this stack
**Widths looked at:** 320 · 390 · 1440 · 1536×730
**Status:** RED (4 findings: 4 minor)

## Scenarios

| ID | Outcome | Evidence |
|----|---------|----------|
| A1 | ✅ | nav has `/dental-acts` « Codes CNAM », no « Actes dentaires » |
| A2 | ✅ | h1 « Codes CNAM », badge « 107 actes »; API: 105 DCH + Cd + Cds |
| A3 | ✅ | DCH020080 « …Chacune des suivantes : Groupe molaire » |
| A4 | ✅ | DCH020340 `KC` · « Cotation manquante »; shots/A4-1440.png |
| A5 | ✅ | CD=30 CDS=45 D=3 RD=2, no KC row |
| A6 | ✅ | « 6 modèles — … arrêt de travail, bulletin de soins cnam. » (see F-3); shots/A6-1440.png, A6-390.png (overflow 0) |
| A7 | ✅ | « Autre document » menu lists both CNAM forms |
| A8 | ✅ | code `DCH020080`, cotation « D » (lettre clé alone, by design), « Cotation à compléter » shown |
| A9 | ✅ | DCH050010 → « Accord préalable requis — joignez la demande… » |
| A10 | ✅ | « Remb. indicatif : 18,000 DT » (D 10 × 3 DT × 60 %), total block shown |
| A11 | ✅ | stubbed `print()` called once, no error toast |
| A12 | ✅ | saved, button « Mettre à jour »; SQL: `bulletin-cnam` row, ContentJson `codeActe DCH020050 · cotation D 15 · honoraires 60`; shots/A12-1440.png |
| A13 | ✅ | P 061 editor + « Aperçu en direct du formulaire CNAM P 061 »; shots/A13-1440.png |
| A14 | ✅ | « Identité CNAM » section, no « plafond » anywhere; shots/A14-1440.png |
| A15 | ✅ | SQL: `0123456789 · CNSS · Assuré lui-même`, ceiling NULL |
| B1 | ✅ | doctor: no « Codes CNAM » link |
| B2 | ✅ | secretary: no « Codes CNAM » link |
| B3 | ✅ (expectation corrected) | `PUT /dental-acts/{id}` as doctor → **200**. Plan said 403; wrong — commit `7f682815` (owner, 2026-11-28) opened every catalogue write to every clinic role. The false claim is in a code comment → F-4 |
| B4 | ✅ | Karim: « Bulletin incomplet… identifiant… régime… lien… », save disabled |
| B5 | ✅ | « Pré-remplir depuis les soins (12) » → 12 acts, every Code acte empty |
| B6 | ✅ | « Modifier le code CNAM », new label in the list |
| C1 | ✅ | 320: `main` overflow 0, document overflow 0; shots/C1-320.png |
| C2 | ✅ | 320: picker x=8 w=288, overflow 0, labels wrap; shots/C2-320-picker.png |
| C3 | ✅ | 1536×730: « Enregistrer » bottom at 601 px; shots/C3-1536x730.png (see F-2) |
| C4 | ✅ | ordinary save of the fixture: SQL `1500.000 · 2 · CNRPS · 1234567890` kept, `xmin` moved (the save really wrote) |
| D1 | ✅ | SQL: 107 rows per clinic, 0 duplicate codes |
| D2 | ✅ | ordonnance editor renders |
| D3 | ✅ | certificat editor renders |
| D4 | ✅ | doctor by URL → « Réservé aux administrateurs » |
| D5 | ✅ | saved BS1 → `/documents/bulletin-cnam?id=…`, BS1 editor (not the generic one) |
| D6 | ✅ | « Code prof. santé (CNAM) » present; typed 12345678 → SQL `Doctors.CodeProfessionnelSante = 12345678` |

## Findings

### F-1 · minor · the codes page still says the accord-préalable list « n'a pas pu être vérifiée »

- **Repro:** `/dental-acts`, the dashed note under the yellow banner.
- **Expected:** the AP flags come from the CNAM « Liste des actes » (read page by page); only the prothèse divergence (2019 communiqué) is « à confirmer ».
- **Actual:** « … La parodontologie et l'ODF restent signalées par défaut : la liste officielle est fixée par arrêté conjoint et n'a pas pu être vérifiée. »
- **Evidence:** shots/A2-threw.png (1440), shots/C1-320.png.
- **Suspected owner:** `web/components/dental-acts-table.tsx:228`.
- **Regression?** No — pre-withdrawal text, made false by this feature's verification.

### F-2 · minor · the edit dialog shows the official désignation on one line, cut off

- **Repro:** `/dental-acts` → DCH020080 → Modifier.
- **Expected:** the whole official label readable while editing it.
- **Actual:** a single-line input showing « Extraction dentaire (soins post-opératoires compris) : Extraction de p… » (the label is 170 characters).
- **Evidence:** shots/C3-1536x730.png.
- **Suspected owner:** `web/components/dental-act-form-modal.tsx:189` (`#designationFr` is an `<Input>`).
- **Regression?** No — verbatim labels are longer than the old ones.

### F-3 · minor · the Documents gallery writes « bulletin de soins cnam »

- **Repro:** `/documents`, subtitle.
- **Expected:** « … arrêt de travail, bulletin de soins CNAM. »
- **Actual:** « 6 modèles — ordonnance, lettre de liaison, note d'honoraires, certificat médical, arrêt de travail, bulletin de soins cnam. »
- **Evidence:** shots/A6-390.png.
- **Suspected owner:** `web/app/documents/page.tsx:38` — `t.title.toLowerCase()` lowers the acronym too.
- **Regression?** New with the offer flag (the subtitle never listed the bulletin before).

### F-4 · minor · `lib/nav.ts` says every write behind « Codes CNAM » is `AdminOnly` — it is not

- **Repro:** read `web/lib/nav.ts:151-152`; `PUT /api/dental-acts/{id}` as `qa.doctor` → 200.
- **Expected:** the comment states the real gate: entry + page admin-only, API open to every clinic role (owner's catalogue rule, 2026-11-28).
- **Actual:** « Every write behind it is `AdminOnly`. »
- **Suspected owner:** `web/lib/nav.ts:152` (written by this feature).
- **Regression?** No behaviour change — a false comment the next reader would trust.

## Observations (off-plan)

- `RD` is seeded at 2,000 DT with no source (`CnamCatalogSeed.LegacyLetterValues`), flagged « À vérifier », used only by the indicative estimate. Radiology is dentist question 4.
- The codes list is sorted by category **name** (Consultation, Orthopédie, …), not the official section order I–VI.
- My test artefacts on the copy: DCH020010 renamed « … (QA) (QA) (QA) », three BS1 documents, Emna's CNAM identity, a doctor code. The copy is dropped at the end.

## Probe bugs fixed during the run (not product defects)

| Row | Symptom | Real cause |
|-----|---------|------------|
| A2, C1, C3 | wait for « DCH020010 » timed out | `.first()` resolved to the hidden card copy; then the row is not in the first page (sorted by category). Wait for « N actes » instead |
| A5 | values « missing » | the values live in `<input>`s, not in the card's text |
| A8 | cotation « D » instead of empty | by design: `selectDentalAct` writes the lettre clé alone when the catalogue has no coefficient |
| A13 | « arrêt de travail CNAM » not found | the preview's caption is « formulaire CNAM P 061 » |
| B4 (re-drive) | nothing missing on Emna | A15 of the previous drive had given Emna a CNAM identity — B4 now uses Karim |

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | banner text written before the AP column was read page by page; the comment above it repeated the claim | `web/components/dental-acts-table.tsx` (comment + banner) | 1 screen; banner stays ungated (deliberate) |
| F-2 | confirmed | `#designationFr` was a one-line `<Input>` for a ~170-char official label | `web/components/dental-act-form-modal.tsx` (`Textarea`, line breaks folded to spaces) | 1 dialog (create + edit share it); value stays one line on the wire |
| F-3 | confirmed | `t.title.toLowerCase()` lowered the acronym | `web/app/documents/page.tsx` (first letter only) | 1 call site; `getting-started-card.tsx`'s `.toLowerCase()` is a video aria-label, other context |
| F-4 | confirmed | false « AdminOnly » claim, written by this feature — **in three places, not one** | `web/lib/nav.ts`, `features/cnam-ui-withdrawal/notes.md:89`, `web/lib/CLAUDE.md` (`dental-acts.ts` row « admin writes ») | comments/docs only |

**Plan rows corrected:** A6 asserted the lowercased subtitle (it codified F-3) — now expects « CNAM » in capitals. A2/B6 gained the F-1/F-2 checks. B3's expectation was already corrected (200, by decision).
**Walk rows added:** `A2-F1`, `B6-F2`, and **B3** (doctor PUT, previously answered outside the walk). None removed.
**Guards added:** none — three one-call-site texts; no rule with several consumers.
**Gates after the last edit:** check:responsive ✅ (93) · tsc ✅ · build ✅ · no `api/` change → dotnet suite not re-run
**Re-run:** run-2.md — GREEN
