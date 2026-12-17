# Run 2 — « Vérifier ce qui manque », 2026-12-01

**Cycle:** 2 of at most 3 (after the cycle-1 fix of F-1 and the walk's per-scenario guards)
**Plan:** `qa/plan.md` · **Driver:** `qa/walk.mjs` on a FRESH fixture (DB recreated → provision → `setup.mjs` → `seed.mjs`)
**Environment:** as run 1 — API :5096 (worktree Debug, restarted on the new DB), `next dev` :3096 (hot-reloaded
`classify.ts`), `clinic_lmc_qa`, bucket `lmc-qa-throwaway`, headless Chrome. Peers: same five, none on these ports.
**Widths looked at:** result screen 320×640 · 390×844 · 820×1180 · 1180×820 · 1440×900 · 1536×730; « Séparer »
dialog 1536×730 · 390×844 · 1440×900. PNGs read: A1, C1-320, C2, C3, A2-plan, B5, B6, A8.
**Status:** RED (3 findings: 2 major, 1 minor) — 33/38 rows green; the other 5 reds are probe expectations

## Scenarios

| ID | Outcome | Evidence |
|---|---|---|
| D1 · D2 · D4 · D3 · FIX | ✅ | as run 1 (D1 in 22 s; relaunch unchanged 1018 · 1046 · 63) |
| A0/B14 · B1 · B2 · B3 | ✅ | button gated; secretary 403 on the file list; admin check 1.1 s |
| A1 (C4, C5) | ✅ | **F-1 fixed**: 1010 · 5 · 5 · 2, every status, coverage line and sub-count as the fixture says |
| C6 | ✅ | 1 022 dossiers in **1.1 s**, click → settled result |
| C1 ×6 | ✅ | no sideways scroll, cards fit, « Préparer l'import » on screen at every width |
| C7 | ✅ | Space on « Ne pas importer » → `aria-pressed` true, « Créer » false |
| B7 | ✅ (probe fixed) | the refusal « La vérification a changé pour 1 dossier … » shown, plan not opened. The walk expected 1016 « imported »; the API-made patient carries the note but **no PDF**, so « PDF manquant » is the right answer |
| A2/B8 | ✅ (probe fixed) | plan: 1015 + 1018 to create (« une autre personne » ticked), 1004 · 1016 · 1019 to existing patients; 1017/1020 absent. The walk's « 2 existing / 1016 absent » followed B7's wrong expectation |
| B12 | ✅ | first create answer of 1018 dropped after it reached the server → exactly 1 patient |
| A3 | ✅ | « Import terminé. » in 6 s; everything where chosen |
| B9 | ✅ | back to the pickers |
| A4 | ✅ (probe fixed) | only 1017 and 1020 to import; 1019 « partagé » on « Hela Mansour · né(e) le 02/02/1980 » — the walk's regex did not allow the birth date in the label |
| B11 · B10 | ✅ | « Même personne » hides the row; « Annuler » writes nothing |
| C2 · C3 · A5 dialog | ✅ | « Séparer » on screen at 1536×730 and on a 390 sheet |
| A5 | ✅ | PDF, both radios (the right bytes for the same-name-same-size PNG) and history on the new patient; 1011 keeps its own; « Contrôle annuel » once each |
| A6 | ✅ | new « Nour Jlassi » holds 1013's PDF, radios and history; the hand-made one keeps none |
| B13/A7 | ✅ (probe fixed) | 1st try refused mid-way, PDF still on A, 2nd press finished. A 9 → 5, B 5 = 4 moved + the deduped line added, exactly right; the walk's formula only counted lines containing « 1023 » |
| A8 | ✅ | nothing « À vérifier », 1017 and 1020 still to import |
| B4 | ✅ | « Connexion perdue : nouvel essai dans 3 s. » then the full result (12 s) |
| B6 | ✅ behaviour / ❌ F-2, F-3 | refused, previous result kept and labelled; the walk's regex was case-sensitive (probe) — the wording and placement are F-2 / F-3 |
| B5 | ✅ behaviour / ❌ F-2, F-3 | 116 s of pauses, then the failure + « Réessayer »; Réessayer → result |
| D5 · D6 | ✅ | archived filter; move refusal with its code, nothing moved |

## Findings

### F-3 · major · a failed re-check is invisible from where « Revérifier » was pressed

- **Repro:** scroll down the result, press « Revérifier » (footer) while the file list fails.
- **Expected:** the screen says the check failed, where the person is looking.
- **Actual:** the footer goes on reading « 2 dossiers à importer. »; the failure notice is at the TOP of the page,
  out of view (B5, B6 PNGs; probe `probe-footer.mjs`). The old result reads as a fresh one.
- **Owner:** `components/legacy-import/missing-check.tsx` — the footer status ignores `failure`.

### F-4 · major · « C'est X » is offered without the dossier's own birth date

- **Repro:** 1019 « Hela Mansour » (namesake). The row offers « C'est Hela Mansour · né(e) le 02/02/1980 ».
- **Actual:** the dossier's PDF says 07/08/1988 (seen on the A2 plan card, after the choice was made); the check
  row shows nothing of it, so the one decision that can file a dossier on the wrong person is taken blind.
- **Owner:** `lib/legacy-import/check.ts` reads PDF birth dates only for « rattaché » rows; `classify.ts` /
  `missing-check.tsx` do not carry or show it for « nom proche ».

### F-2 · minor · failure wording

« Vérification impossible : impossible de joindre le serveur… » and « …: la liste … est arrivée incomplète : relancez
la vérification. » (two colons). `missing-check.tsx` `failureSentence`, `check.ts` `readCabinet`.

## Observations (off-plan)

- The B5/B6 screenshots show the sticky footer as an empty band; the probe shows its text and three buttons were
  there — a capture artefact, not the product.

## Fixes applied (cycle 2)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F-3 | confirmed | the footer status, where « Revérifier » lives, never read `failure` | `components/legacy-import/missing-check.tsx` | one screen |
| F-4 | confirmed | the PDF birth date was read for « rattaché » rows only and carried nowhere else | `lib/legacy-import/classify.ts` (`dossierBirth` on « nom proche », `needsBirth` widened), `missing-check.tsx` (the line under the question) | `needsBirth`'s one caller (`runCheck`); `sameStatus` unaffected (kind + ids) |
| F-2 | confirmed | a prefix + a server sentence that starts with its own verdict | `missing-check.tsx` `failureSentence`, `check.ts` `readCabinet` | — |
| B7 · A2 · A4 · B13 · B6 | probe | expectations (see the scenario table) | `qa/walk.mjs` | — |

**Guards added:** the pure spec carries « a nom proche row carries the dossier's own birth date once read, and asks
for it »; the walk now asserts the footer failure line (B5-F3, B6-F3), the new wording and the birth date on 1018/1019.
**Gates after the last edit:** pure specs 56/56 ✅ · check:responsive 93 ✅ · tsc ✅ · build: after the walk
**Re-run:** run-3.md (fresh fixture)
