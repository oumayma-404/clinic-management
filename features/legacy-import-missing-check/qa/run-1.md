# Run 1 — « Vérifier ce qui manque », 2026-12-01

**Cycle:** 1 of at most 3
**Plan:** `qa/plan.md` · **Driver:** `qa/walk.mjs` (after `gen.mjs` → provision → `setup.mjs` → `seed.mjs`)
**Environment:** isolated stack — API :5096 (worktree Debug build), fresh DB `clinic_lmc_qa`, bucket
`lmc-qa-throwaway`, `next dev` :3096 on the branch, headless Chrome (playwright-core). Fake people only.
**Peer sessions live:** clinic-management-d2, -ac, -bf, -ff, -41 — none on these ports or this DB.
**Widths looked at:** 320×640 · 390×844 · 820×1180 · 1180×820 · 1440×900 · 1536×730 (result screen)
**Status:** RED (1 finding) — and 21 scenarios not exercised: the walk stopped at C7 (probe flaw, below)

## Scenarios

| ID | Outcome | Evidence |
|---|---|---|
| D1 | ✅ | run 1 (13 à créer · 2 déjà là) « Import terminé. » in 24 s; every dossier where it belongs (merged pair on one patient with 6 files and « Contrôle annuel » ×2; 1013/1014 on the hand-made patients; « Leila Ayari » by its file name) |
| D2 | ✅ | relaunch: patients / files / history unchanged (1018 · 1046 · 63) |
| D4 | ✅ | 1023 attached to 1022's patient; the identical line not doubled |
| D3 | ✅ | « 1001 - Riadh Zaouali » filed on 1001's patient through the note's number |
| FIX | ✅ | the fixture's after-import changes through the API |
| A0 / B14 | ✅ | gestionnaire: button shown, disabled with no PDF folder |
| B1 | ✅ | secretary: no button, « Analyser » still there |
| B2 | ✅ | secretary `GET /backup/file-manifest` → 403 |
| B3 | ✅ | admin: check in 1.2 s, 1 010 déjà importés |
| A1 | ❌ | see F-1 — every other status, count, coverage line and sub-count was right |
| C6 | ✅ | 1 022 dossiers checked in **1.2 s**, click → settled result |
| C1 ×6 | ✅ | no sideways scroll at any width, cards fit, « Préparer l'import » on screen (incl. 1536×730) |
| C7 | ❌ (probe) | threw: 1017's card was a « nom proche » card (F-1), with no « Créer le patient » button — and the throw ended the run |
| B4–B13, A2–A8, C2, C3, D5, D6 | ⏭ | not exercised — the walk stopped at C7 |

## Findings

### F-1 · major · the check offers unrelated people as « nom proche »

- **Repro:** fixture as in the plan; press « Vérifier ce qui manque ».
- **Expected:** 1016 « Asma Bougatef », 1017 « Tarek Marzouki », 1020 « Ali Gharbi » — never imported, nobody with
  their name — under « À importer » as « Absent du cabinet ».
- **Actual:** all three under « À vérifier » as « le cabinet a un nom proche », with candidates scored 0.58–0.61:
  « Salma Boughanmi » (0.58), « Fares Gargouri » / « Fares Karoui » (0.61), « Walid Ghorbel » (0.59).
- **Why it matters:** the row offers « C'est Salma Boughanmi » — one press sends Asma Bougatef's dossier PDF and
  history onto another person's file. In a real cabinet of 1 000 Tunisian names, most missing dossiers would land
  here, hiding the answer the check exists to give.
- **Owner:** `web/lib/legacy-import/classify.ts` — the namesake step reuses `matchFolder`, whose « close » floor
  (`CLOSE` 0.55) is tuned for hand-named radio folders (« BENSALAH Med 2023 »). A dossier file name against a
  patient created from that same software is a different question: a namesake worth asking about is the same name
  or a typo of it.

### Probe flaw (not a product finding)

`walk.mjs` ran every scenario inside ONE `try`, so the first throw ended the run (skill rule 3). Each scenario now
runs in its own guard.

## Observations (off-plan)

- On a brand-new MinIO bucket, eight uploads at the same instant each try to create the bucket and all but one fail
  with « Bucket already owned by you » (`MinioFileStorage`). Seen while seeding; a deployment's bucket already
  exists, so this is a first-upload race only.

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-1 | confirmed | the namesake step took `matchFolder`'s « close » floor (0.55), tuned for hand-named radio folders; over 1 000 names, different people score up to 0.61 | `web/lib/legacy-import/classify.ts` (`NAMESAKE_SCORE` = 0.8) | one consumer (the check); the radios matcher keeps its own floor on purpose |
| probe | probe bug | one `try` around the whole walk | `qa/walk.mjs` (`step()` per scenario) | — |

**Guards added:** `e2e/specs/legacy-missing-check.spec.ts` — « a stranger who merely shares letters is not a namesake »
(the run-1 pairs) and « a typo of the name is still a question »; red-proved: with the floor set back to 0.55 the
first fails.
**Gates after the last edit:** pure spec 55/55 ✅ · check:responsive 93 ✅ · tsc ✅ · build: after the walk (shares `.next` with the running `next dev`)
**Re-run:** run-2.md (fresh fixture)
