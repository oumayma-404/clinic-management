# OpenDental → app migration — blueprint

Decided 2026-12-13 (/think-solution): **the old OpenDental number becomes the patient's app N°.**
Source: OpenDental 13.1.19 / MySQL 5.5, datadir of PC « BOX3 ».

## Summary

Every imported patient keeps his OpenDental number as his app `Patient.Number` (dossier 12388 = N° 12388); new
patients continue after the highest (12391…). The database already supports a supplied number — trigger
`fn_patients_assign_number` keeps a positive `Number` and moves `PatientNumberCounters.LastNumber` past it — so the
only product change is **one gated door** on patient creation. Everything else is a vendor script on this PC that reads
the MySQL copy and writes through the public API, the way the TDental import did. Other cabinets see nothing: no UI
sends the new field, and the « Ancien logiciel » tab only renders when a patient has lines.

## What the data holds (hot copy of 2026-12-12, profiled 2026-12-13)

| OpenDental | Rows | Goes to |
|---|---|---|
| `patient` | 12,390 (11,889 live, 501 `PatStatus=4` deleted → skipped) | `Patient` |
| `appointment` future (`AptStatus=1`, ≥ today) | 91 | real `Appointment` |
| `appointment` past: 33,263 done · 4,107 broken · 1,278 unscheduled · 383 planned | ~39,000 | history « Consultation » / « Rendez-vous » |
| `procedurelog` done (`ProcStatus=2`) + `procnote` | 5,266 + 5,958 | history « Consultation » (acts of that day) |
| `procedurelog` planned (`ProcStatus=1`) | 18,657 | history « À faire » |
| `treatplan` + `proctp` | 2,147 + 22,254 | history « Devis » |
| `payment`/`paysplit` + `adjustment` | 3,672 + 4,983 | history « Paiement » / « Ajustement » |
| `patient.BalTotal` | 317 owe 637k · 1,950 in credit | one history line « Solde » — never a créance |
| `labcase` | 2,207 | history « Labo » |
| `commlog` | 786 | history « Communication » |
| `toothinitial` (0 missing · 2 primary · others) | 3,449 · 2,103 · 121 | history « Dents » (one line per patient) |
| `recall` | 7,605 (157 future) | history « Rappel » |
| `document` | 857: 693 OD statements (skip) · 140 jpg · 9 png · 2 dcm · 42 « Credit Approval » · 13 exe (skip) | `PatientFile` — files live in `\\BOX3\OpenDentImages` (`AtoZfolderUsed=1`), **not in this copy** |
| `provider` | 3 practitioners | names in history; future RDV → `DoctorId` (one has no app doctor today) |

Old-number evidence: `ChartNumber` used by 21 patients (phones/dates), `SSN` holds 1..1188 for 175 early patients
(pre-OpenDental paper numbers → a note), so the dossier number is `PatNum`. **Confirm with the cabinet.**

## Files to modify (repo — worktree from origin/main, branch `feature/opendental-import-number`)

- `api/ClinicManagement.Domain/Entities/Patient.cs` — `AdoptImportedNumber(int number)`: only before the first save
  (`Number == 0`), `1 ≤ number ≤ 999 999` (`SearchTerm` reads up to 6 digits, so a bigger one could not be searched).
- `api/ClinicManagement.Application/Features/Patients/Commands/CreatePatientCommand.cs` — `int? ImportedNumber`.
  Handler: refused unless the caller runs the clinic (Admin or Manager, the existing `RunsTheClinic` rule); pre-check
  « number taken in this clinic » → `Result` conflict code `patient_number_taken`; the save's unique violation on
  `IX_Patients_ClinicId_Number` maps to the same code (the constraint is DEFERRABLE, so it fires at commit).
- `PatientFromRequest.cs` — **unchanged, deliberately**: it is shared with the CSV import, so the number is applied
  in the handler after `Build`, and the CSV path can never carry one.
- `api/ClinicManagement.Application/Features/Patients/IPatientRepository` + `Infrastructure/Repositories/PatientRepository.cs`
  — `NumberTakenAsync(clinicId, number)` (counts archived rows too).
- `api/ClinicManagement.UnitTests/Features/Patients/PatientNumberInputTests.cs` — rewrite the guard: Update and the CSV
  import still carry no number; Create carries exactly one door, `ImportedNumber`, and it is gated. A property named
  `ImportedNumber` would slip past today's `GetProperty("Number")` check silently — the test must name it.
- `features/patient-number/notes.md` — « never typed » becomes « never typed in the UI; an importer run by the cabinet's
  admin may carry the old software's number, which must be free ». Spec AC-7 listed reusing the old dossier number as
  out of scope; record why it is now in.
- `web/components/patient/legacy-history-view.tsx` — today every category outside Diagnostic/Consultation/Ordonnance/Radio
  falls into one flat « Autres » list; with hundreds of lines per patient that is unreadable. Render each other category
  as its own table (Titre · Détails · Date; cards below `lg`), in a fixed order: Devis, À faire, Paiement, Ajustement,
  Solde, Labo, Rendez-vous, Communication, Dents, Rappel. Unchanged for cabinets with no such lines.

**No migration.**

## Files to create (vendor tool, outside git — `C:\dev\clinic-migration\opendental\`)

- `extract.mjs` — fixed `SELECT`s through `docker exec <container> mysql --batch` → `extract/*.tsv` (unescape `\t \n \\`).
- `plan.mjs` — builds `plan.json` + `plan.csv` without touching the server except one paged `GET /patients` to match
  the cabinet's existing patients. Per patient: `number`, action (`creer` / `existant:<id>` / `ignorer`), fields,
  history lines, files, future RDV, anomalies. Prints totals to reconcile against the table above.
- `import.mjs` — runs the plan: create (`importedNumber`), history (≤ 500 per call, de-duplicated against a `GET` by
  `date|category|title|details`), files, future RDV. Port the pacing/retry/stop rules of `web/lib/legacy-import/run.ts`
  (6 lanes, 429 = slow down + pause, 3→60 s retries, stop on 401/402/403/423/426). `state.json` after every write.
  **The old number is the idempotency key**: a `patient_number_taken` answer means « already created » → look it up
  by N° and continue.
- `renumber/` — the 37 existing patients, Wael pattern (`precheck → capture → rehearse → commit → verify` + undo file).
- Reuses `../lib.mjs` (sign-in + TOTP).

## Field mapping (patient)

| App | From |
|---|---|
| `LastName` / `FirstName` | `LName` / `FName` (97 have no first name → placeholder, listed in the plan) |
| `DateOfBirth` | `Birthdate` when > 1900 (3,739) |
| `PhoneNumber` (+ region) | `WirelessPhone` → `HmPhone` → `WkPhone`; 8 digits → TN; `+`/`00` → parsed; 168 « other » → notes |
| `AdditionalPhones` | the second distinct phone (2 patients) |
| `Email` | `Email` (49) |
| `Gender` | « Female » only when `Gender=1` (975); empty otherwise — OpenDental's default is male (11,413) |
| `RegisteredOn` | `DateFirstVisit` if ≤ today, else first appointment/act date ≤ today, else omitted (max seen: 2026-12-16) |
| `Notes` | « Importé d'OpenDental (dossier n° 12388). » + `AddrNote`, `patientnote.Treatment`, old paper n° from `SSN`, status (inactive / non-patient / deceased) |
| `ImportedNumber` | `PatNum` |

## Order on switch day

1. Cabinet closes OpenDental, **stops the MySQL service**, copies the whole `data` folder + `OpenDentImages` (cold copy:
   the hot copy crashed `appointment`, 1 row lost).
2. `extract` + `plan` on the cold copy; she checks the plan (matches for the 37, anomalies).
3. `/check-prod-integrity` baseline.
4. With her OK: SQL renumber of the 37 existing patients — matched → their `PatNum` (+ `CreatedAt` = OD first visit,
   Tunis noon), unmatched → after the highest `PatNum`; `PatientNumberCounters.LastNumber` = highest `PatNum` of the
   cold copy (deleted ones included, so no old number is ever handed out again). From then on a patient typed at the
   desk gets 12391+, so the import never races the desk.
5. `import` (evening, or with the rate boost — a prod `.env` change, her OK). ~12k patients × ~2.5 calls.
6. `/check-prod-integrity` after: only this cabinet's rows moved.
7. Delete every copy of the data from this PC (`Downloads\data*`, scratch copies, the MySQL container + image).

## Potential pitfalls

- **PC de secours:** the cabinet has 2 registered relays, 0 number promises today. Re-check `RelayNumberPromises` on
  switch day; the renumber SQL writes no relay change-log row, so the PC re-copies itself (Wael precedent).
- **Old numbers 1–37** are taken by the 37 patients typed on 27–28/11 → step 4 must run **before** the import.
- **Duplicates inside OpenDental** (227 name groups) are separate dossiers with separate numbers → all created
  (`allowDuplicate`), listed in the plan, never merged.
- **Future RDV:** reminders will go out under the cabinet's reminder settings, and to Google if connected — tell the
  cabinet. The practitioner with no app doctor → their RDV carry the name in notes unless the cabinet adds one first.
- **Past visits are never appointments** (37k « Nouveau rendez-vous » notifications, review prompts, Google pushes,
  the progress job) and **never fiches / devis / payments** (`PatientLegacyHistoryEntry`'s rule: an old visit must not
  create money, chart marks or debts).
- **Limits:** Category ≤ 60, Title ≤ 300, Details ≤ 4 000 → split long notes; ≤ 500 lines per call, all-or-nothing.
- **A patient holding history lines cannot be deleted or merged** → test imports are cleaned with SQL, on the test stack only.
- **Encoding:** tables are `utf8_general_ci`; the plan must flag any mojibake (`Ã©`) before import.
- **Rate limit** 600/min per cabinet, shared with the desk.

## Test strategy

- **Unit** (`CreatePatientCommandHandler`): number kept on the entity; refused for secretary / doctor; refused ≤ 0 and
  > 999 999; taken → `patient_number_taken`; `null` → today's behaviour (the existing suite stays green).
- **Database** (test stack — `UnitTests` never touch a DB): create 12388 → N° 12388; next desk patient → 12389+; create
  500 afterwards → kept, counter unchanged; 12388 again → 400 `patient_number_taken`.
- **Dry run on the real copy:** totals reconcile with the table above.
- **Rehearsal** on the isolated stack (:5099/:3099) seeded with 37 patients N° 1–37: renumber → import → re-run
  creates nothing; 20 patients checked side by side with OpenDental; search « 12388 » finds that patient first; a new
  patient gets the next N°.
- **Browser:** « Ancien logiciel » tab with the new groups at 320 / 390 / 1440 px, plus the web gate
  (`check:responsive`, `tsc --noEmit`, `build`).
- **Prod:** integrity before/after.

## Built (2026-12-13)

- Repo: `ImportedNumber` on `CreatePatientCommand` (gated, no migration) + the « Ancien logiciel » groups. Uncommitted.
- Tool: `C:\dev\clinic-migration\opendental\` — `extract` · `plan` · `fetch-existing` · `renumber/` · `import` · `README.md`
  (the switch-day steps). Changes from the blueprint: a desk patient matched to OpenDental gets one « Fiche OpenDental »
  line (his typed record is not overwritten); a « first visit » before 2000 is kept in the notes, not used as the
  opening date (7 typos such as 1957, 1974); an RDV whose OpenDental doctor has no app doctor is listed, not booked.
- Rehearsal: `qa/plan.md`, `qa/run-*.md`.
