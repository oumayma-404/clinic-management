# Saisie libre — blast radius

Written before the first edit (`regression-safety.md` § 1). Greps run on `origin/main` @ `d900b8c4`.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `DentalRecord.SetActs` (throws on a libre) | replace-whole-list setter | Create (l.288) + Update (l.319) only | must change — both call sites branch on kind |
| 2 | `DentalRecord.RecomputeDerived` (libre: `Cost = AmountPaid`) | derived money field | notes via `DentalRecordInvoiceLines`, closure, « À encaisser », reconcile-money | must re-test (LIBRE-01/02/06) |
| 3 | « Au moins un acte est requis. » | refusal | both handlers, `DentalRecordActHandlerTests` | unaffected for `Kind = Fiche` — unit test keeps it |
| 4 | `UpdateDentalRecordCommand.Kind` | tri-state DTO field | fiche modal save (omits it) | omitted = unchanged — unit test |
| 5 | `CreateDentalRecordCommand.NoVisit` | new flag | none (additive, default false) | unaffected — default keeps inference |
| 6 | `DentalRecordBillingRefusals` libre wording | sentence, same code | `IsCorrectable`, fiche modal « Corriger la note » | must re-test on a fiche |
| 7 | `DentalRecordDto.Kind` | wire field | additive | unaffected |
| 8 | Migration `AddDentalRecordKind` | schema | archive restore (table-driven), PC de secours copy | must re-test — verify-schema before/after |
| 9 | Patient page modal mount (`page.tsx` l.4074) | single mount, 7 openers | notes strip, plans strip, RDV tab, Fiches tab, `?editRecord=`, `?addRecord=`, Historique | must re-test every opener |
| 10 | `patient-undocumented-visits.tsx` → `patient-history.tsx` | band | patient page only (+ a comment in `patient-outstanding-strip.tsx`) | must change the comment; eye pass 320–1440 + 730 tall |
| 11 | `visit-closure-list.tsx` RowActions fiche step | button row | « À clôturer » | must re-test fiche path unchanged |
| 12 | `example-fiche-host.tsx` mounts `<PatientRecordModal>` with no record | guide demo | — | unaffected — no record, nothing to route |
| 13 | `DentalRecordDto.procedureType` on a libre (« Soins dentaires ») | display of a record | `patient-notes-strip` (dated note line), `patient-summary-modal` (fiches list title), `bill-dental-record-dialog` | must re-test — found while writing the QA plan, missed by the first pass |

§ 2 shapes hit: 1 (replace-whole-list setter) · 2 (tri-state DTO) · 8 (migration).
