# Blast radius — « Vérifier ce qui manque »

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `PatientLegacyHistoryEntry.MoveTo` | new domain method | repo, add command, get query, archive export/restore | unaffected — additive; `IAuditable`, so the move is journalled |
| 2 | `IPatientLegacyHistoryRepository.GetTrackedByIdsAsync` | new interface member | 1 implementation, 2 `Mock<>` in `OldSoftwareHistoryTests` | unaffected — mocks are loose, no fake implements it |
| 3 | `PatientLegacyHistoryController.MoveLegacyHistory` | new action | `ClinicalRecordAccessTests` drift guard (classifies every action), `ControllerAuthorizationCoverageTests` | must change — classify it `AnyClinicRole` |
| 4 | `MovePatientLegacyHistoryCommand` | new request in `Features/Patients` | `RealtimeResourceResolverTests` (emits `patients`, already declared) | unaffected — existing area |
| 5 | `fileKey` / `historyKey` moved to `keys.ts`; `fileKey` now NFC-normalises | shared helpers | `sendFile`, `sendFiles`, `addHistory`, the check | must re-test — D2 (« déjà là » on a relaunch) |
| 6 | `run.ts` create retry looks up the dossier marker | the import's create step | every import run (Analyser → Importer) | must re-test — `walk-unattended.mjs` |
| 7 | `plan.ts` `dossierUnits()` + `attachmentFolders()` extracted from `buildPlan` | the plan's folder reading | `buildPlan` (PDFs, radios), the check, « Séparer » | must re-test — D1, D3 (`qa/walk.mjs`) |
| 8 | `plan.ts` `dossierMarkerOf()` replaces the inline regex | notes parsing | `buildPlan` step 4 (cabinet numbers) | must re-test — radios pass |
| 9 | `patientsApi.list({ includeArchived })` | optional param | ~20 callers | unaffected — optional key, omitted by every existing caller |
| 10 | `import-screen.tsx` | the page | `/import-ancien-logiciel` only | must re-test — Analyser/Importer still work |
| 11 | `backupApi.fileManifest()` (new client fn) | read of `GET /api/backup/file-manifest` | the desktop mirror (server side unchanged) | unaffected — no server change |
