# Numéro patient — what shipped

Each patient has a plain number, 1, 2, 3… per cabinet, shown as « N° 247 » in the patient list and beside the name on
the patient page. Automatic, read-only, never reused. Search finds it (« 247 », « N° 247 ») and lists that patient
first; the header lookup asks from one digit.

## The database gives the number, not the application

`trg_patients_assign_number` (BEFORE INSERT on `Patients`) gives the next number from `PatientNumberCounters`, one row
per cabinet. So **every** insert path gets one without knowing about it: the form, the CSV import, the « Ancien
logiciel » import, the demo builder, an archive restore, the PC de secours return. A C# counter would have had to be
remembered at each of those — this repo's dominant defect shape.

- The counter row is locked until the insert commits → two patients created at once get two numbers. Measured on a DB
  copy: 3 sessions × 200 creates at once, 0 errors, 1…604 with no gap.
- A deleted patient's number is **never** given again: the counter only moves forward.
- An insert that already carries a number (archive restore, PC de secours) keeps it, and the counter moves past it.
- A lost or stale counter row heals from `MAX(Number)` on the next insert.
- **Two writers number outside the trigger**, and both go through `fn_patients_reserve_numbers(clinic, count, floor)`,
  which hands out a block above `GREATEST(counter, MAX, floor)`: the archive restore and the PC de secours return.
  `fn_patients_next_number` is the same function with a count of 1. The SQL names live in
  `Persistence/PatientNumbering`, and `PatientNumberPersistenceTests` checks the migration declares every one.

## Three decisions that look wrong and are not

- **The counter is not a column on `Clinics`.** The settings forms round-trip that row's `xmin`; bumping it on every
  new patient would refuse an admin's settings save with a 409.
- **The counter table is not in the EF model.** The archive, the relay digest and the cabinet purge are all derived
  from the model; an unmapped table stays out of all three. It goes with the cabinet through an FK cascade.
- **The uniqueness is a `DEFERRABLE INITIALLY IMMEDIATE` constraint, not a unique index.** Ordinary saves still check it
  per statement. The relay's applies run `SET CONSTRAINTS ALL DEFERRED`, so a return that renumbers one patient and
  gives the freed number to another lands whole. It carries the model index's name, which is what `verify-schema`
  matches on.

## Search

- `SearchTerm.ToPatientNumber` reads « 247 », « N° 247 », « #247 » — **at most 6 digits**, so an 8-digit phone typed
  without spaces stays a phone search.
- A number term also matches phones and names containing those digits; `PatientRepository.OrderForList` puts the
  patient with that exact N° first, then the chosen sort, then `Id`. A name term leaves the order untouched.

## Archive restore

A restored patient keeps its N° when it is free. When another patient holds it (given after the archive was made), or
the archive predates the feature and carries none, those patients take fresh numbers in one reserved block, oldest
first; the restore's warnings name each move (« N° 5 → N° 6 »). Restoring the same archive twice changes nothing.

## PC de secours

`ClinicRelayRowStore.Handback` keeps the cloud's `Number` when a return upserts a patient (`ReturnKeptColumns`), and
renumbers a patient created on the PC during the cut when the cloud gave that number meanwhile
(`RenumberTakenPatientNumbersAsync`) — **including to a patient deleted since**, or the deleted N° would come back.
Several are renumbered in creation order, from one reserved block. The rule is declared in `ClinicRelayScope.ReturnKept`.
An old PC build that predates the column cannot renumber anyone — at worst it burns counter values (a gap), never a
duplicate.

The PC runs the backfill on its own copy, and raw SQL writes no change log, so after an update lands `RelayUpdater`
clears `LastDigestAtUtc`: the next tick compares digests at once instead of an hour later.

## Deploy

- Backfill: oldest first per cabinet (`CreatedAt`, then `Id`), no gap.
- It rewrites every patient row once, so a patient form open at deploy time gets one « Recharger » (409).
- `PatientNumberCounters` is in the prod integrity skill's volatile list: it moves with every new patient.

## Screen

- The « N° » column shows from `xl` (1280). Below it, the N° sits on the Nom cell's second line, so a 1024/1180 tablet
  with the rail open gains no width.
- Screen readers hear « Numéro de patient »; the eye reads « N° ».

## The old software's dossier number (2026-12, `features/opendental-migration`)

A cabinet moving from another software keeps its dossier numbers: an imported patient's N° **is** his old number
(12388 stays 12388), and new patients continue after the highest. One door, gated:

- `CreatePatientCommand.ImportedNumber` — admin or gestionnaire only, 1–999 999, refused with `patient_number_taken`
  when a patient of the cabinet (archived included) holds it; a race on the unique constraint answers the same code.
- `Patient.AdoptImportedNumber` is the only C# writer of `Number`, and only before the insert.
- No migration: the trigger already keeps a positive value and lifts `PatientNumberCounters.LastNumber` to it.
- ⚠️ Not in `PatientFromRequest`, not in the CSV import, not on update. `PatientNumberInputTests` holds that.
- ⚠️ A cabinet's existing patients may already hold the low numbers — the import plan renumbers them first (prod SQL,
  with the owner's OK), or they collide.

## Not done, on purpose

Documents and PDFs, the agenda, the pickers, the CSV export, editing the number, a per-year format, sorting by number
— see `spec.md` § Out of Scope.
