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
  `check:responsive`'s **N64** now fails any `.procedureType` read on a line that does not decide on the kind.
- ⚠️ **`Kind` on update is tri-state.** Absent = unchanged. `"Fiche"` on a libre = « Compléter en fiche » (≥ 1 act).
  `"Libre"` on a fiche is refused (`fiche_cannot_become_libre`) — it would drop the acts. `SetActs` throws on a
  libre, so no caller can zero its total by accident.
- ⚠️ **`NoVisit: true` skips the server's visit inference.** « Aucun » in the sheet is an answer; without the flag
  the server would attach the day's RDV the user just declined.
- ⚠️ **A billed libre that changes meets the same note guard as a fiche** (`dental_record_acts_changed_after_billing`)
  → « Corriger la note ». `CORRECTABLE_FICHE_CODES` (`lib/dental-records/save-outcome.ts`) is shared by the fiche
  and the sheet; branch on the code, never the sentence.
- ⚠️ **« Payé » on a séance has one owner**: `seancePaid()` (`lib/dental-records/seance-paid.ts`) = the note's
  collected (or `amountPaid`) **plus** `collectedOnTreatment`. A hand-written sum forgets the second half. N63.
- ⚠️ **Which door opens which form**: a libre opens the sheet, a fiche the fiche modal — from the band, the Fiches
  tab pencil, the notes-strip pencil and `?editRecord=`. `?addLibre=1&appointmentId=` is composed by
  `libreHref()` beside `ficheHref()` (`lib/visits/fiche-door.ts`). N62 holds the routing.
- ⚠️ **A hand-off between two guarded dialogs waits** (`afterDialogGuardReleased`): the closing dialog steps back
  over its history entry, and a dialog opened before that lands is closed by it. « Compléter en fiche » needs it.
- ⚠️ **The sheet's visit is fixed when it arrives with one** (an amber row, « À clôturer », a deep link) and the date
  follows that visit, even when the appointments load after the sheet opens.

## The « Historique » band (`components/patient/patient-history.tsx`)

- Replaced « À compléter » (`patient-undocumented-visits.tsx`, deleted). One list, newest first: amber rows for RDVs
  with nothing recorded (« Remplir la fiche » · « Saisie libre »), then fiches and saisies libres with « payé » and
  « reste ».
- Capped by **literal** `max-h` classes (1 row below `sm:`, 3 above; coarse heights too) with « Tout afficher (N) ».
  A module-load assertion fails if the row heights change without the classes.
- A failed read says « Les séances n'ont pas pu être lues. » + « Réessayer », never « Aucune séance enregistrée. ».
- The header's toggle has a real basis (`grow basis-64`): with `flex-1` + `min-w-0` it shrank to nothing at 320/390
  and the two buttons sat on top of « Historique · N à compléter ».

## Not covered

- Midnight default date, the secretary role in a browser, and a cheque on the sheet — see `qa/plan.md`.
