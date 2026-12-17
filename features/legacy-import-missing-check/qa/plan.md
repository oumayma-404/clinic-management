# QA plan — « Vérifier ce qui manque » (old-software import)

**Written:** 2026-12-01
**Change under test:** `feature/legacy-import-missing-check` (worktree `.claude/worktrees/legacy-missing-check`), uncommitted
**Rendering files in the diff:** 2 — `components/legacy-import/missing-check.tsx` (new), `components/legacy-import/import-screen.tsx`
**Blast-radius table:** `features/legacy-import-missing-check/blast-radius.md` (rows 6, 7, 8, 10 `must re-test`)
**Budget:** large (clinical records written, a shared run path changed) → tiers A · B · C · D · 38 scenarios
**Environment:** isolated stack only — API :5096 (worktree Debug build), web `next dev` :3096, a FRESH database
`clinic_lmc_qa`, a throwaway bucket `lmc-qa-throwaway`, headless Chrome (playwright-core). Fake people only.

## The fixture (built through the API and the page, never by SQL)

One throwaway cabinet. Its gestionnaire runs the walk (that is who runs it at TDental).

| Dossiers | How they get in | Expected by the check |
|---|---|---|
| 1–1000 (« bulk ») | API: patient + import note `dossier n° N/AAAA` + its PDF in « Ancien logiciel » | imported |
| 1001, 1009, 1010 | page import (D1) | imported |
| 1002 | page import, then the patient is archived | imported · archivé |
| 1003 | page import, then its PDF renamed in the app | imported · renamed |
| 1004 | page import, then its PDF deleted | PDF manquant |
| 1005 | page import; the check folder carries a re-exported PDF (other bytes) | imported · version différente |
| 1006 | page import, then a 2nd patient created with the same import note | créé 2 fois |
| 1007 | page import, then its PDF also uploaded on bulk patient 1 | PDF sur 2 fiches |
| 1008 « Hédi Bouaziz » | page import (accent, NFC) | imported |
| 1011 + 1012 « Mohamed Ben Salah », no birth date | page import together → merged on one patient; 1012 prints one history line identical to 1011's | 1011 imported · 1012 « partagé » |
| 1013 « Nour Jlassi » | a patient « Nour Jlassi » made by hand (no birth) BEFORE the import; page import attaches | « rattaché » (À vérifier) |
| 1014 « Kais Mzoughi » | made by hand WITH the PDF's birth date, then page import | imported · rattaché |
| 1022 / 1023 « Amel Trabelsi », no birth date | 1022 imported in run 1, 1023 in run 2 (attaches to 1022's patient, identical line deduped) | 1023 « partagé » |
| 1024 « Leila Ayari » (image-only PDF, no number in its name) | page import → note names the file | imported |
| 1015, 1016, 1017, 1020 | never imported | missing |
| 1018 « Sami Ben Ali » | never imported; a namesake made by hand | homonyme |
| 1019 « Hela Mansour » | never imported; a patient « Hela Mansour » carries ANOTHER dossier's note (n° 5000) | homonyme |
| — | a patient with note n° 1020/2019 named « Rym Ferjani » (not in the folder) | absent du dossier |
| bulk 999 | left OUT of the check folder | absent du dossier |

Expected counts on the first check (A1): **imported 1 000 − 1 + 11 = see A1** — the walk computes them from this
table and asserts each dossier's status one by one, not only the totals.

## Tier A — happy path

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| A0 | `/import-ancien-logiciel` | sign in as the gestionnaire | « Vérifier ce qui manque » shown, disabled until a PDF folder is picked | browser | 1440 |
| A1 | same | pick the check folder (1 044 dossiers), press « Vérifier ce qui manque » | result in < 10 s (target 5); every dossier's status as in the fixture table (read from the cards and counts) | browser | 1440 |
| A2 | same | « Préparer l'import » with: 1015 créer · 1017 and 1020 ne pas importer · 1018 « une autre personne : créer » · 1019 « C'est Hela Mansour » · 1004 envoyer (1016 was created by B7) | the plan screen lists exactly 5 dossiers: 1015/1016/1018 « Nouveau patient » (1018 shows « une autre personne » ticked), 1004 and 1019 « Déjà dans le cabinet » | browser | 1440 |
| A3 | plan screen | « Importer » | « Import terminé. »; SQL: one patient each for 1015/1016/1018 with their note, PDF and history; 1004's PDF back on its patient; 1019's PDF on Hela Mansour | browser + sql | 1440 |
| A4 | check screen | « Revérifier » | nothing « À importer » except 1017 (skipped) and 1020; 1019 now « partagé » on Hela Mansour (two dossiers on one fiche — by design) | browser | 1440 |
| A5 | « Séparer » 1012 | pick the radios folder, give « BEN SALAH Mohamed (2) » to the new patient, Séparer | toast « Dossier séparé »; SQL: new patient carries 1012's note, its PDF in « Ancien logiciel », 1012's history (the identical line: ONE copy moved, the merged patient keeps one), its 2 radios; 1011's patient keeps its PDF, history and radios | browser + sql | 1440 |
| A6 | « Séparer » 1013 (rattaché) | Séparer | new « Nour Jlassi » with 1013's PDF + all its history; the hand-made patient keeps nothing of 1013 | browser + sql | 1440 |
| A7 | « Séparer » 1023 | Séparer | the deduped identical line is ADDED to the new patient (not moved): 1022's patient still holds it once | sql | — |
| A8 | check screen | « Revérifier » after A5–A7 | 1012, 1013, 1023 imported; nothing new « À vérifier » | browser | 1440 |

## Tier B — alternate paths

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| B1 | page as the secretary | open the page | no « Vérifier ce qui manque » button; « Analyser » still there | browser | 1440 |
| B2 | API as the secretary | `GET /api/backup/file-manifest` | 403 | api | — |
| B3 | page as the admin | open, pick folder | the button is offered and the check runs | browser | 1440 |
| B4 | check, connection cut 6 s | offline → press the button → online | « Connexion perdue : nouvel essai dans … » shown, then the full result (same counts as A1) | browser | 1440 |
| B5 | check, file list always failing | route the manifest to fail, press | after the pauses: « Vérification impossible … » + « Réessayer », no result shown; unroute + Réessayer → result | browser | 1440 |
| B6 | check, incomplete file list | route the manifest to answer `totalCount` + 1 | « La liste des fichiers du cabinet est arrivée incomplète … », no result | browser | 1440 |
| B7 | changed since shown | show the result, create 1016's patient through the API, press « Préparer l'import » | warning « La vérification a changé pour 1 dossier … »; the plan screen does NOT open; 1016 now « Déjà importés » | browser | 1440 |
| B8 | « Ne pas importer » | 1017 set to « Ne pas importer » | it is not in the plan (A2) | browser | 1440 |
| B9 | « Changer de dossiers » | press it | back to the two folder pickers, nothing written | browser | 1440 |
| B10 | « Séparer » → Annuler | open the dialog, Annuler | dialog closes; SQL: no new patient, nothing moved | browser + sql | 1440 |
| B11 | « Même personne » | press it on a « partagé » row | the row leaves « À vérifier »; « 1 dossier confirmé « même personne » » | browser | 1440 |
| B12 | lost create answer | while importing 1018 (« créer »), the first `POST /api/patients` answer is dropped after it reached the server | exactly ONE patient carries 1018's note | browser + sql | 1440 |
| B13 | lost answers during « Séparer » | go offline during « Déplacement de l'historique… » of 1023, back online, press Séparer again | it finishes; SQL: counts exactly as A7 (nothing twice) | browser + sql | 1440 |
| B14 | no PDF folder picked | — | « Vérifier ce qui manque » disabled | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | widths | the result screen | no sideways scroll of `main`; buttons inside the cards; footer visible | browser | 320 · 390 · 820 · 1180 · 1440 |
| C2 | owner's laptop | the result screen and the « Séparer » dialog at 1536 × 730 | the dialog's « Séparer » button visible without scrolling the page | browser | 1536×730 |
| C3 | phone dialog | « Séparer » dialog at 390 | a sheet; Annuler / Séparer reachable | browser | 390 |
| C4 | accent | 1008 « Hédi Bouaziz » | imported (A1) | browser | — |
| C5 | file named without a number | 1024 « Leila Ayari » | imported (A1) | browser | — |
| C6 | speed | A1's timer on 1 044 dossiers / ~2 100 files | < 10 s end to end | browser | — |
| C7 | keyboard | Tab to a choice button, Space | `aria-pressed` toggles | browser | 1440 |

## Tier D — regression sweep (blast-radius rows 6, 7, 8, 10)

| ID | Row | Area | Expected (observable) | Layer | Widths |
|----|-----|------|-----------------------|-------|--------|
| D1 | #7 #10 | « Analyser » → « Importer » (PDFs + radios, 1001–1014, 1022, 1024) | « Import terminé. »; SQL: one patient per dossier (1011+1012 one, 1013/1014 on the hand-made ones), notes, PDFs, history, radios | browser + sql | 1440 |
| D2 | #6 | relaunch the same import on a new page | « déjà là » everywhere; SQL: no patient, file or history line added | browser + sql | 1440 |
| D3 | #8 | radios-only pass: a new folder « 1001 - … » | filed on its own on 1001's patient (number from the note) | browser + sql | 1440 |
| D4 | #6 | second import run (1023) attaches to 1022's patient | 1023's PDF on 1022's patient, identical line not doubled | sql | — |
| D5 | #9 | `GET /api/patients` without `includeArchived` | the archived 1002 patient is not in it | api | — |
| D6 | backend move | `POST legacy-history/move` with a line of a third patient | 400 `legacy-history-move-foreign-lines`, nothing moved | api | — |

## Not covered, and why

| Area | Why not |
|------|---------|
| The real TDental folder and prod | prod is never touched without the owner; this is fake data on an isolated stack |
| The deleted-patients count | it is a read-only SQL on prod the owner runs before the visit, not product code |
| A real 429 from the server | the check makes 2 calls; the retry path is the same as for a lost answer (B4/B5) |
