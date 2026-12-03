# Blast radius: « Remplir la fiche » (Part 1, the reader)

Written before the edits. Verdicts per `.claude/rules/regression-safety.md`.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `DentalRecordsController` + `POST read-text` | new action under the class policy `AnyClinicRole` | `DemoExemptionCoverageTests` (reviewed writes), `SubscriptionExemptionCoverageTests`, the `WriteGate` gates (subscription, attendance lock, relay lease, money mask) | must change: `DemoExemptionCoverageTests` gains `DentalRecords.ReadText` (it persists nothing, like `fiche-ordonnance-preview`). Not subscription-exempt: an expired cabinet cannot save the fiche either (the preview's precedent) |
| 2 | `Features/Patients/FicheReading/*`, `Queries/ReadFicheTextQuery` | new, under `Patients` | `RealtimeResourceResolver` (key from namespace) | unaffected: no `.Commands` namespace, so no realtime key and no `clinic-hub.ts` change |
| 3 | `IProcedureTypeRepository.GetFilteredAsync`, `IMedicationCatalogRepository.GetAllAsync` | existing reads, `paging: null` | act and drug pickers | unaffected: called, not changed |
| 4 | `IdempotencyMiddleware` | stores a POST's answer for replay | every POST the client sends | unaffected: the fiche save already stores the same words; nothing new in kind |
| 5 | `components/patient-record-modal.tsx` | the fiche modal, edited often by peers | fiche create / edit / save, N14 · N26 · N27 · N36 | must re-test: create, edit and save a fiche with and without the box; `git status` before staging |
| 6 | `use-session-acts.ts` actions (`addFromProcedure`, `focusAct`, `selectMany`, `patchAct`, `restoreActs`) | the fiche's act reducer | act cards, the procedures picker, the booked-act prefill | unaffected: consumed, not changed |
| 7 | N14 `agreed-cost-reaches-the-fiche` | guard over every `.ts`/`.tsx` | the new `apply-fiche-reading.ts` dispatch | must change: the dispatch carries `agreedCost` |
| 8 | `PrescriptionLine` (`web/lib/documents.ts`) | ordonnance line shape | `prescription-line-row`, `FicheOrdonnanceEmitter` (camelCase JSON), N32 | unaffected: a read line has exactly the shape a catalogue pick gives |
| 9 | `features/e2e-hot-paths/scenarios.md` + `check-coverage.mjs` | derived coverage guard | new FICHE rows | must change: every new row gets a browser test in the same commit |
| 10 | `ClinicalRecordAccessTests` | drift guard: every action of the clinical controllers classified | `DentalRecordsController.ReadText` | must change (found by the full suite, missed above): classified `AnyClinicRole`, the audience of the create it feeds |
