# Plan — « Vérifier ce qui manque » (TDental old-software import)

**Status:** Approved
**Challenged:** Yes
**Date:** 2026-12-01
**Origin:** /think-solution in chat — option 1 (check on the import page), then « faultless » corrections, then
« run by the gestionnaire ».

## Problem

TDental (prod, 1 045 patients imported 24–27/11 through the hidden page `/import-ancien-logiciel`) says some
patients are missing (≤ 10). We need a check that, pointed at the old software's folder, says in seconds which
dossiers are not (fully) in the cabinet — then imports only those.

## Approach

A « Vérifier ce qui manque » button on `/import-ancien-logiciel`, for admin **or gestionnaire** (`runsTheClinic`).

- Reads file **names** only (no PDF read), from the picked folder (flat PDFs or one folder per patient).
- Reads, in parallel: `GET /patients?includeArchived=true` (1 call, notes included) and
  `GET /api/backup/file-manifest` (every hosted file + its patient, 200/page; `AdminOrManager` + `RunsTheClinic`).
- Two pieces of evidence per dossier:
  - **E1** — its PDF is on a patient (manifest, name compared with the importer's own `fileKey` name part);
  - **E2** — a patient's notes carry its marker « Importé de l'ancien logiciel (dossier n° N/AAAA) » (or
    « (dossier <key>) » when the PDF had no number), with a close name.
- Writes nothing. « Importer les sélectionnés » / « Séparer » are explicit clicks.

### Statuses

| Found | Status | « Importer » does |
|---|---|---|
| E1 = 1 patient, holding only this dossier's PDF | Importé (sub-counts: archivé · version différente) | nothing |
| E1 = 1 patient also holding another dossier's PDF | 2 dossiers sur une fiche | « Même personne » → nothing · « Deux patients » → Séparer |
| E1 = 2+ patients | PDF sur 2 fiches | nothing, listed |
| E1 = 1 hand-made patient (no marker), birth not confirmed by the PDF | À vérifier | « Rattacher » / « Créer » |
| no E1, E2 = 1 patient holding a PDF of the exact same size (staff renamed it) | Importé (renommé) | nothing |
| no E1, E2 = 1 patient, no same-size PDF | PDF manquant | send PDF + history to that patient (pinned) |
| no E1, E2 = 2+ | Créé 2 fois | nothing, listed |
| nothing, a close name exists | À vérifier | « Rattacher à X » / « Créer » |
| nothing | Manquant | create patient + PDF + history |

Plus a coverage line: « X PDF dans le dossier · Y patients importés · Z importés absents de ce dossier ».

### Séparer (two people merged onto one patient A)

Create B (pinned `createAnyway`) → ensure B's « Ancien logiciel » folder (the run's `ensureFolder`) → move B's PDF
A → B (existing `PUT files/{id}/patient`) → file it into that folder (existing `PUT files/{id}` with `folderId`) →
move B's history lines (new endpoint) → move B's radios folder files A → B, then into the same folder (if the radios
folder was picked). Each step re-reads before acting, so it can be re-run.

**History — count, never guess.** Per `historyKey` k: `nA` = copies in A's own PDF, `nB` = in B's PDF, `cA` = held
on A now. Move `m = clamp(cA − nA, 0, nB)` of A's entries to B, then add `nB − m` new lines to B. Exact whether B
came in the same run as A (both copies posted, `cA = nA + nB`) or a later one (deduped, `cA = nA`). Both PDFs are
in the folder; parsed with the existing `pdfRows` + `historyOf`. The same count rule applies to radio files that
share a `fileKey` on A.

⚠️ `MovePatientFileToPatientCommand` keeps only a **default** folder (`DefaultPatientFolders`); « Ancien logiciel »
is a plain folder, so without the second call the file lands at B's root.

### Corrections built in

- File names are compared NFC-normalised on both sides (`fileKey` name part), so one accent stored in two byte forms
  still matches.
- Séparer reads A's files once (`GET files`, carries `version`) and sends that version on each move, so a clash is
  refused rather than skipped (`Version = 0` means « not checked »).

- Check decisions are **pinned** into the plan (`applyDecisions`: `existing` / `createAnyway` / `mergeInto = null`);
  the run never re-derives them by name.
- Lost answer on a create: before resending, look for a patient whose notes carry this dossier's marker (exact key).
- Deleted patients: the journal is admin-only, so before the visit a read-only prod count (no names) of TDental's
  patient deletions since 24/11; if > 0, review « Manquants » with the dentist.

### Speed and hiccups

Expected ~5 s (≤ 10 s on a slow line): folder listing 1–3 s · 1 patient call (~1 MB) + ~12 manifest pages of 200
(~2 300 files, ~0.5 MB) fetched in parallel ~1–3 s · matching in memory < 1 s · PDF reads only for the few doubt
rows. To be measured in QA (target < 5 s).

- **All or nothing.** A result is shown only when every read succeeded and the manifest rows received equal its
  `totalCount`. A partial read is never classified: a missing manifest page would turn imported dossiers into
  « PDF manquant » and the import would upload them twice.
- **Retries.** Each call is retried with the run's own back-off (`Pacer.persist`: 3 s → 60 s); a 429 waits its
  `Retry-After`. After ~2 min still failing → « Vérification impossible : connexion perdue » + « Réessayer ». Nothing
  is written, so a retry is free.
- **Re-checked before writing.** « Importer les sélectionnés » and « Séparer » re-run the check first (~5 s); a row
  whose answer changed since is shown again instead of being sent.
- **Writes are already resilient.** The import reuses the run (retries, pause on lost connection, wake lock, skip
  done rows); Séparer re-reads before each step. A check run after the import must read 0 « Manquant » — that is
  the proof it worked.

## Files

| File | Change |
|---|---|
| `web/lib/legacy-import/check.ts` (new) | pure `classifyDossiers()` + the reads |
| `web/components/legacy-import/missing-check.tsx` (new) | counts, coverage, one card per row + choice, « Importer les sélectionnés » |
| `web/lib/legacy-import/split.ts` (new) | Séparer |
| `web/lib/legacy-import/plan.ts` | share `dossierUnits()`, `dossierMarkerOf(notes)`; add `applyDecisions()` |
| `web/lib/legacy-import/run.ts` | export `fileKey`, `historyKey`; marker lookup before a resent create |
| `web/lib/api/patients.ts` | `list()` accepts `includeArchived` |
| `web/components/legacy-import/import-screen.tsx` | the button, gated `runsTheClinic` |
| `api/…/Domain/Entities/PatientLegacyHistoryEntry.cs` | `MoveTo(patientId, position)` |
| `api/…/Application/Features/Patients/Commands/MovePatientLegacyHistoryCommand.cs` (new) | all-or-nothing, same clinic, idempotent, appended after target's max position |
| `api/…/API/Controllers/PatientLegacyHistoryController.cs` | `POST legacy-history/move` `{ toPatientId, entryIds }`, `AnyClinicRole` |

```ts
export function classifyDossiers(units: DossierUnit[], patients: PatientDto[], manifest: ManifestRow[]): CheckedDossier[]
export function applyDecisions(plan: ImportPlan, decisions: Map<string, Decision>): ImportPlan
export async function splitNamesake(s: SplitDecision, folders: AttachmentFolder[]): Promise<SplitResult>
```

No migration. API change = the history move only.

## Tests

- xUnit: move moves · foreign patient/clinic id refuses all · retry is a no-op · positions appended.
- Node probe over fixtures: every status row + archived, re-export, partial folder.
- Web gate: `check:responsive` + `tsc` + `build` + 320 px eye pass.
- `/test-in-browser` on the isolated stack: seeded cabinet with every case; a dropped « Créer quand même » answer
  → exactly 1 patient; 1 045 PDFs + 2 300 manifest rows < 5 s.
- Regression: `walk-unattended.mjs`, `walk-radios.mjs` (run.ts / plan.ts change).
- Ship: worktree from `origin/main`, PR, api + web deploy with her OK, before TDental's trial ends (23/12).
