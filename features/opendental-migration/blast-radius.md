# Blast radius — `feature/opendental-import-number`

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `CreatePatientCommand.ImportedNumber` | new optional field on the create body (tri-state not involved: absent = today) | `PatientsController.CreatePatient` (binds the command whole), `DemoScenarioPatients`, `PatientImportRowReader` (build commands, never set it), web `patientsApi.create` (never sends it) | unaffected — absent means the trigger numbers as before; `Without_An_Imported_Number_Nothing_Changes` |
| 2 | `CreatePatientCommandHandler` | gate + `AdoptImportedNumber` + unique-violation catch | the one create path behind « Ajouter un patient », the RDV dialog's « Nouveau patient », and the relay | must re-test — full suite green (7 938); the catch fires only when `ImportedNumber` is set |
| 3 | `PatientFromRequest.Build` | shared builder (create + CSV import + demo) | CSV import, demo cabinet | unaffected — deliberately not changed, so the CSV path cannot carry a number |
| 4 | `Patient.AdoptImportedNumber` / `MaxImportedNumber` | new entity method | none outside the handler | unaffected — new |
| 5 | `IPatientRepository.NumberTakenAsync` | new interface member | one implementation (`PatientRepository`); tests mock with Moq | unaffected — additive |
| 6 | `Patient.Number` (DB trigger, counter) | a positive value is kept and lifts `PatientNumberCounters` | relay return, archive restore (both reserve blocks above `MAX`) | unaffected — trigger unchanged, no migration; a high N° only moves the floor up |
| 7 | `PatientNumberInputTests` | the « no door takes a number » guard | — | must change — rewritten to name `ImportedNumber` as the one gated door |
| 8 | `web/components/patient/legacy-history-view.tsx` | « Ancien logiciel » tab | `web/app/patients/[id]/page.tsx` only; TDental cabinet's lines (Consultation / Ordonnance / Radio / Diagnostic) | must re-test — known categories render as before; only the « Autres » list is split into named groups |
