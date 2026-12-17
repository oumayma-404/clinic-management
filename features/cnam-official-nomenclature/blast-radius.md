# Blast radius — cnam-official-nomenclature

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `DentalActCatalogSeed.Acts` / `ActSeed` | seed read by a shipped migration | `AddDentalCore` (fresh DB), `ClinicCatalogSeeder`, `LocalClinicProvisioning` | must re-test — names kept, ≤ 300 chars asserted; seeder run on a DB copy |
| 2 | `DentalActCatalogSeed.LettreCle` | constant | only `AddDentalCore` | unaffected — kept, private `ShippedLettreCle` added beside it |
| 3 | `SupersededAccordPrealable` | predicate in the startup pass | `ClinicCatalogSeeder` only | must change — now also requires a shipped code (DCH060160–200 never had AP) |
| 4 | `ClinicCatalogSeeder` top-up | startup writer, every clinic | `Program.cs`, `DeferredStartupService`, provisioning | must re-test — DB copy: 2 starts, 2nd wrote nothing |
| 5 | `CnamConventionTariffs.Source` | printed citation | `CnamCatalogSeedTests` | unaffected — string only |
| 6 | `InvoiceLine.DentalActCodeId` | wire field, one writer | `invoice-form-modal.tsx`, `/cnam-ceiling`, `/billing-summary` | unaffected — kept on HEAD (round-trip only); no new writer, by decision |
| 7 | `PatientDto.cnamInfo` / ceiling fields | tri-state patient save | `edit-patient-dialog.tsx`, `UpdatePatientCommand` | must re-test — ceiling inputs gone, round-trip kept |
| 8 | `web/lib/cnam.ts` closed sets | mirrored set | `CnamClosedSetContractTests` (un-skipped) | must change — done, test passes |
| 9 | `document-editor-content.tsx` BS1 print | print path | `check:responsive` N58 (`printPdfBlob`), P1 (`showErrorToast`) | must change — done |
| 10 | `lib/nav.ts` « Codes CNAM » + `zones.ts` pair | nav entry, admin-only | `check:responsive` zone checks | must re-test — browser pass |
| 11 | `DOCUMENT_TEMPLATES` `bulletin-cnam` / `arret-travail` | mirrored type set (N33) | 5 mirrors | unaffected — never removed |
| 12 | `RealtimeResource.DentalActs` | realtime key | `RealtimeResourceResolverTests` | unaffected — never removed |
| 13 | `DOCUMENT_TEMPLATES[...].creatable` (bulletin-cnam, arret-travail) | gallery offer flag | `/documents` gallery + subtitle, patient « Autres documents » menu (`CREATABLE_DOCUMENT_TEMPLATES`) | must re-test — both surfaces derive from it |
| 14 | `CnamReimbursementCalculator.Estimate` / `UnavailableReason` (+ `codeActe`) | shared calculator, 4 call sites | both estimate queries, `CnamBillingCalculator` (2 loops), BS1 editor via the batch read | must change — all four pass the code (2026-12-09); `NotOnCnamList` reported first |
| 15 | `ReimbursementUnavailability.NotOnCnamList` | enum member + TS union | `web/lib/api/dental-acts.ts`, `document-editor-content.tsx` | must change — union + the BS1 line; appended, no exhaustive switch |
| 16 | `CnamActList` (48 codes) | mirrored set | `dch-transcription.json` (`cnamCodes: []`) | must change — `DentalActOfficialTranscriptionTests` asserts set equality both ways |
| 17 | `DENTAL_ACT_CATEGORIES` | mirrored set | `DentalActCatalogSeed` categories + `ConsultationActs` | must change — 11 in seed order; `The_Act_Form_Offers_Exactly_The_Seeded_Categories` parses the `.tsx` |
| 18 | `CnamBillingCalculator` split + ceiling | money read on invoices | `/cnam-ceiling`, `/billing-summary` | must re-test — off-list line wholly out of pocket, consumes no ceiling (`CnamBillingOffListTests`); legacy notes with a code now get a split |
