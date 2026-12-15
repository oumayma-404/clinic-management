# Saisie libre — what shipped

Owner's pick (2026-12-15): Option 1, « a short fiche ». Build plan: [`blueprint.md`](blueprint.md). Blast radius:
[`blast-radius.md`](blast-radius.md). QA: [`qa/`](qa/).

## A saisie libre is a fiche with no acts

- Same `DentalRecord` row, `Kind = Libre` (`DentalRecordKind`, **appended** — `Fiche = 0`, `Libre = 1`, persisted as
  an int). Migration `AddDentalRecordKind` adds one column, default 0, no backfill.
- `Cost = AmountPaid` and `ProcedureType = "Soins dentaires"` — `RecomputeDerived` is the one rule. So every reader
  that asks « does a fiche point at this RDV? » closes the visit with no change: « À clôturer », « À compléter »,
  the minute job, « Retirer », delete-reverts-money, the archive.
- Money takes the fiche's own path: paid > 0 → a note d'honoraires issued and paid at save; « Pour : devis » → that
  devis' échéance. Paid 0 → no note, and nothing left to collect (no total, so never a « Reste à payer »).
- The note's line reads « Soins dentaires », never the typed note (medical secrecy).

## Rules a later change could break

- ⚠️ **`procedureType` on a libre is a placeholder, not a name.** Title a séance through `recordTitle()`
  (`web/lib/dental-records/libre.ts`). Three screens read the field raw and called a saisie libre « Soins
  dentaires » (the notes strip, the patient summary, « Facturer ») — found by the QA pass, not by any gate.
  `check:responsive`'s **N66** now fails any `.procedureType` read on a line that does not decide on the kind.
- ⚠️ **`Kind` on update is tri-state.** Absent = unchanged. `"Fiche"` on a libre = « Compléter en fiche » (≥ 1 act).
  `"Libre"` on a fiche is refused (`fiche_cannot_become_libre`) — it would drop the acts. `SetActs` throws on a
  libre, so no caller can zero its total by accident.
- ⚠️ **`NoVisit: true` skips the server's visit inference.** « Aucun » in the sheet is an answer; without the flag
  the server would attach the day's RDV the user just declined.
- ⚠️ **A billed libre that changes meets the same note guard as a fiche** (`dental_record_acts_changed_after_billing`)
  → « Corriger la note ». `CORRECTABLE_FICHE_CODES` (`lib/dental-records/save-outcome.ts`) is shared by the fiche
  and the sheet; branch on the code, never the sentence.
- ⚠️ **« Payé » on a séance has one owner**: `seancePaid()` (`lib/dental-records/seance-paid.ts`) = the note's
  collected (or `amountPaid`) **plus** `collectedOnTreatment`. A hand-written sum forgets the second half. N65.
- ⚠️ **Which door opens which form**: a libre opens the sheet, a fiche the fiche modal — from the band, the Fiches
  tab pencil, the notes-strip pencil and `?editRecord=`. `?addLibre=1&appointmentId=` is composed by
  `libreHref()` beside `ficheHref()` (`lib/visits/fiche-door.ts`). N64 holds the routing.
- ⚠️ **A hand-off between two guarded dialogs waits** (`afterDialogGuardReleased`): the closing dialog steps back
  over its history entry, and a dialog opened before that lands is closed by it. « Compléter en fiche » needs it.
- ⚠️ **The sheet's visit is fixed when it arrives with one** (an amber row, « À clôturer », a deep link) and the date
  follows that visit, even when the appointments load after the sheet opens.

## The « Historique » band (`components/patient/patient-history.tsx`)

- Replaced « À compléter » (`patient-undocumented-visits.tsx`, deleted). Rebuilt after the owner's review
  (« not professional, not clean, not intuitive », « no button for modify ») to the approved mock-up
  https://claude.ai/artifact/TayvF467f12tSxPTDkkE5R:
  - header: icon tile, « Historique », ONE figure (« N séances depuis … »), violet « Fiche de soins » + teal
    « Saisie libre »;
  - « N séances sans fiche »: an amber box, a date tile per visit and ONE « Compléter ▾ » menu (Remplir la fiche
    de soins · Saisie libre · Retirer de la liste…);
  - the séances as a timeline by month (violet node = fiche, teal = saisie libre), « payé » green / « reste »
    amber / « rien payé » grey, and a visible « Modifier » on every séance.
- **Then made compact on the owner's word (« toooo big »): one column beside « Alertes » and « Notes »**, three
  columns on one row from `xl:` (stacked below), in the notes panels' own style — small uppercase title, one count,
  « Fiche » (violet) · « Saisie libre » (teal), and ONE LINE per row: visits « sans fiche » (amber, « Compléter ▾ »)
  then séances (coloured icon · date · title · « payé »/« reste » · ✎). 3 rows, then « Tout afficher · N sans fiche ·
  N séances ». The month timeline of the approved mock-up moved into a window: « Agrandir l'historique » (⤢)
  opens it large — « N séances sans fiche » with date tiles, then the timeline by month. Each action in the window
  closes it first, then opens its own window (two stacked dialogs fight over focus and Escape).
- « Alertes » and « Notes » always render both panels, empty or not (owner, 2026-12-16): the old collapse to one
  dashed line left a hole in the row beside « Historique ».
- A slice, never a height cap (no inner scroller).
- A failed read (séances or rendez-vous) is named with « Réessayer »; while loading, a skeleton — never
  « Aucune séance enregistrée. ».
- A saisie libre's note is no longer repeated in « Notes » (the strip skips libres' ordinary notes).

## Review round (2026-12-15) — rules added

- ⚠️ **No saisie libre on a visit booked for a devis step.** Only a fiche may say a step was done
  (`DentalRecordLinker`); a libre there would close the visit and leave the step « Planifié » for ever, and its money
  would go on a note the devis cannot de-duplicate. The menu shows « Saisie libre » disabled with its reason, the
  visit select leaves it out (`isTreatmentStepVisit`), « À clôturer » refuses it by name, and the server refuses it
  (`libre_visit_on_treatment_step`).
- ⚠️ **A billed libre's total is its note's** (`DentalRecord.HoldLibreTotal`): a voided payment leaves it owed and
  is never erased by a re-save; only « Corriger la note » lowers it. The sheet shows a billed amount read-only with
  « Corriger le montant ».
- ⚠️ **A stale save answers 409 before any kind refusal**, so « Recharger » appears even when a colleague completed
  the libre into a fiche meanwhile.
- A libre saved with « Aucun » may be tied to its visit later (`UpdateDentalRecordCommand.AppointmentId`, attach
  only); « Pour » stays choosable until money has landed.
- A new saisie proposes today's visit when there is exactly one; « Aucun » stays a real answer.
- « Saisie libre » on « À clôturer » opens ON the list (`saisie-libre-for-visit.tsx`).

## Not covered

- Midnight default date, the secretary role in a browser, and a cheque on the sheet — see `qa/plan.md`.
