# « Vérifier ce qui manque » — what shipped

The old-software import (`/import-ancien-logiciel`, `features/old-software-history`) gained a check: point it at the
old software's folder, and in seconds it says which dossiers are not (fully) in the cabinet, then imports only those.
Asked for TDental (2026-12-01: « some patients are missing, not more than 10 » out of 1 045). Plan:
`plan.md` (challenged and approved); QA: `qa/`.

## How it knows — two facts the import already leaves behind

There is no legacy id on `Patient`. The check reads the two traces the import writes, and nothing else:

- **the dossier's PDF on a patient** — the import keeps every dossier PDF under its own name;
- **a patient's note naming the dossier** — « Importé de l'ancien logiciel (dossier n° 8/2022). »

`web/lib/legacy-import/keys.ts` is the **one owner** of both (`fileNameKey`/`fileKey`, `importNoteHead`/
`dossierMarkerOf`) plus `historyKey`: the import WRITES them, the check READS them, and a second copy of either is a
check that silently stops recognising the import's work. The file name is compared NFC-normalised, letters and digits
only (the server's `FileNameSanitizer` drops a few characters; one accent can arrive in two byte forms).

## Fast by construction

The folder is read for file NAMES only (no PDF opened) through `dossierUnits` — the import's own folder reading,
extracted from `buildPlan` so both mean the same dossiers. The cabinet is read in **two calls**: every patient
(`includeArchived`) and every hosted file (`GET /api/backup/file-manifest`, unpaged = one snapshot). The rest is the
pure `classify.ts`: 1 045 dossiers in ~20 ms. Only the few dossiers whose PDF sits on a patient made by hand have their
PDF opened, for its birth date.

⚠️ **The file list is admin-or-gestionnaire** (`AdminOrManager` + `RunsTheClinic`), so the button is shown to
`runsTheClinic(role)` only. A secretary keeps « Analyser ».

⚠️ **A partial read is never classified.** `readCabinet` refuses a manifest whose items ≠ `totalCount`; a lost answer
is retried with the import's pauses (`retry.ts`, ~2 min), and a failure keeps the last result on screen labelled as
such. A missing page of files would otherwise turn imported dossiers into « PDF manquant » and send their PDFs twice.

## The statuses, and why some are only listed

| Status | Means | Action |
|---|---|---|
| imported | its PDF on the patient its note names (or a renamed same-size PDF, a re-export, an archived patient) | none |
| missing | no PDF, no note, no close name | « Créer le patient » (default) |
| pdf-missing | a patient's note names it, its PDF is not on that patient | « Envoyer le PDF et l'historique » (default) |
| namesake | nothing names it, a close name exists | a person picks: « C'est X » / « une autre personne : créer » |
| shared | its PDF is on another dossier's patient (two people merged on import) | « Même personne » / « Séparer » |
| attached | its PDF on a patient made by hand, the birth date does not confirm | « Même personne » / « Séparer » |
| created-twice / pdf-on-two | the import's own key appears twice | listed only — a person fixes it |

The check never decides between two people: anything ambiguous is a question.

## The decisions travel — never re-guessed by name

« Préparer l'import » builds the plan from the chosen dossiers only and **pins** each decision (`applyDecisions`):
`create` → `createAnyway` (whoever shares the name), `attach` → `existing` = that patient, and **no dossier is merged
into another** (the plan's « same name + no birth date = same person » merge is exactly what made people go missing).
It re-runs the check first and refuses, naming the count, when an answer changed since it was shown.

⚠️ **« Créer quand même » could create a patient twice** on a lost answer (and across a reload). The run now looks,
before every create, for a patient whose notes carry THIS dossier's note (`findExisting.mine`, archived included) —
the import's own key, so a create is never repeated.

## « Séparer » — two people the import merged

`split.ts` creates the second person through the import's own run (so the note, the identity and the duplicate
protection are the import's), then moves what is theirs:

- **history by counting copies**, never by guessing: the first patient keeps as many copies of a line as its own
  PDF(s) print; the second gets as many as its PDF prints — moved from the first while it holds extra copies, ADDED
  otherwise (the import skipped a line the first patient already had, so one copy can belong to both). The backend
  gained `POST /api/patients/{id}/legacy-history/move` (`MovePatientLegacyHistoryCommand`: all or nothing, same
  cabinet, a line already on the target counts as done) — the only API change, no migration.
- **radios** the person assigns to the new patient, by the same count; when two files share a name AND a size
  (two `panoramique.jpg`), the bytes decide which one moves.
- ⚠️ **the dossier's PDF moves LAST.** While it is on the first patient the check still lists the dossier
  « À vérifier », so an interrupted « Séparer » is pressed again and resumes — even after a reload. Moved first, the
  dossier would read « imported » with its history half-moved and nothing left to press.
- ⚠️ « Changer de patient » keeps only DEFAULT folders, and « Ancien logiciel » is not one: each moved file is then
  filed into the new patient's « Ancien logiciel » (a second call), and a final sweep files any a lost answer left at
  the root.

## Not in the product

Deleted patients: the journal is admin-only, so a patient deleted after the import reads « missing ». Before running
the check at a cabinet, count that cabinet's patient deletions since the import with a read-only query on prod (a
number, no names); if > 0, go through « Manquants » with the dentist.
