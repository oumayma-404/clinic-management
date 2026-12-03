# Blast radius: « Remplir la fiche » (Part 1, the reader)

Written before the edits. Verdicts per `.claude/rules/regression-safety.md`.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `DentalRecordsController` + `POST read-text` | new action under the class policy `AnyClinicRole` | `DemoExemptionCoverageTests` (reviewed writes), `SubscriptionExemptionCoverageTests`, the `WriteGate` gates (subscription, attendance lock, relay lease, money mask) | must change: `DemoExemptionCoverageTests` gains `DentalRecords.ReadText` (it persists nothing, like `fiche-ordonnance-preview`). Not subscription-exempt: an expired cabinet cannot save the fiche either (the preview's precedent) |
| 2 | `Features/Patients/FicheReading/*`, `Queries/ReadFicheTextQuery` | new, under `Patients` | `RealtimeResourceResolver` (key from namespace) | unaffected: no `.Commands` namespace, so no realtime key and no `clinic-hub.ts` change |
| 3 | `IProcedureTypeRepository.GetFilteredAsync`, `IMedicationCatalogRepository.GetAllAsync` | existing reads, `paging: null` | act and drug pickers | unaffected: called, not changed |
| 4 | `IdempotencyMiddleware` | stores a POST's answer for replay | every POST the client sends | unaffected: the fiche save already stores the same words; nothing new in kind |
| 5 | `components/patient-record-modal.tsx` | the fiche modal, edited often by peers | fiche create / edit / save, N14 · N26 · N27 · N36 | must re-test: create, edit and save a fiche with and without the box; `git status` before staging |
| 6 | `use-session-acts.ts` actions (`addFromProcedure`, `focusAct`, `restoreActs`) + new `addReadDetails` | the fiche's act reducer | act cards, the procedures picker, the booked-act prefill | must change: one **additive** action, `addReadDetails` (teeth through `withTeeth`, faces, « non terminé », pontiques on a bridge only). The existing actions are consumed, not changed. `selectMany` / `patchAct` were not used: both replace, and the reading only adds |
| 7 | N14 `agreed-cost-reaches-the-fiche` | guard over every `.ts`/`.tsx` | the planner's dispatch + the chip's `putBookedActBack` (moved into a function shared by the chip and the reading) | must change: both dispatches carry `agreedCost` (`null`, and the booked row's agreed price). N14 green |
| 11 | « Aussi prévu » chip in `patient-record-modal.tsx` | puts a deleted booked act back | the reading's booked-act path | must re-test: the chip's body moved into `putBookedActBack`, now called by both |
| 8 | `PrescriptionLine` (`web/lib/documents.ts`) | ordonnance line shape | `prescription-line-row`, `FicheOrdonnanceEmitter` (camelCase JSON), N32 | unaffected: a read line has exactly the shape a catalogue pick gives |
| 9 | `features/e2e-hot-paths/scenarios.md` + `check-coverage.mjs` | derived coverage guard | new FICHE rows | must change: every new row gets a browser test in the same commit |
| 10 | `ClinicalRecordAccessTests` | drift guard: every action of the clinical controllers classified | `DentalRecordsController.ReadText` | must change (found by the full suite, missed above): classified `AnyClinicRole`, the audience of the create it feeds |
| 12 | `canBeMarkedUnfinished` (new, `use-session-acts.ts`) | shared predicate: may « Acte non terminé » be ticked? | `act-card.tsx` (the checkbox gate, was inline), the reducer's `addReadDetails`, the planner's « 1 acte » count | must change: all three read it (a carried act hides the box, so the text may not tick it). Must re-test: the box on a plain act and on a devis-carried one |
| 13 | `ui/floating-notice.ts` / sonner toasts over a dialog | shared primitive, every dialog and sheet | — | unaffected, deliberately: the undo moved into the box instead of making toasts pressable over dialogs (they would block the sheets' sticky footer on a coarse pointer) |
| 14 | `FicheQuickEntry.loadedFrom` ← the fiche's `stored` | new prop | — | unaffected: read only, to withdraw the undo when the fiche is reloaded |

# Blast radius: Part 2 (the suggestions)

Completed from the diff at the end of Part 2's code — the rows the regression sweep comes from.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 15 | `IdempotencyMiddleware.Applies` + `RecordsNothingAttribute` | middleware on every cabinet POST | every write the browser sends | must change: `ReadText` and `Suggest` marked. Unaffected for every unmarked endpoint (the skip reads endpoint metadata only). `IdempotencyMiddlewareTests` holds the reviewed set — red-proofed |
| 16 | `client.ts` `apiPost` options, `handleRequest(callerSignal)`, `apiPutBinary`'s signal | the API client | every request | unaffected with no options (defaults unchanged). Must re-test: a file upload's « Annuler », and a timeout still raising « injoignable » |
| 17 | `FicheReadingDto.AiAvailable` | new wire field | `fiche-reading.ts` | unaffected: additive |
| 18 | `ReadFicheTextQuery` → `FicheReadingRequest` (shared checks) | Part 1's read | `POST read-text` | must re-test: the whole corpus (unit suite) and FICHE-45 … 51 |
| 19 | `FicheTextRun.WrittenAsADrug` | the reader's « says something » test | every reading, every deployment | must re-test: the corpus — more text stays unread |
| 20 | `DentalRecordsController.Suggest` | new action, class policy `AnyClinicRole` | `ClinicalRecordAccessTests`, `DemoExemptionCoverageTests`, the 402 / 423 gates | must change: both tests gain the row (done). The gates treat it as a write, like the save it feeds |
| 21 | `Extensions.cs`: named client `fiche-ai` | DI | every other client's egress guard | unaffected: `FicheAiEgressTests` asserts every other client keeps it — red-proofed |
| 22 | `applyFicheReading(…, options)` / `consumeNotes` | the one owner of how a reading enters the fiche | the fill, the suggestions | must re-test: a fill, an accepted suggestion, then both undos |
| 23 | `patient-record-modal.tsx` `applyReading` | forwards the options | the fill | must re-test with row 22 |
| 24 | `deploy/docker-compose.hosted.yml` + `deploy-hosted.yml` | the hosted stack | every hosted service | must re-test: `docker compose config` with and without the profile |
| 25 | `FicheLexicon.IsKnownWord` (now also trims one `s`/`x`) | shared predicate: « is this a word we know? » | `FicheSuggestionCheck`, `FicheTextRun`, `FicheTextRun.Drugs`, `FicheVocabularyIndex` | must re-test: the corpus. All four ask « may this word be read as another? », so a known plural refusing a fuzzy match is the same answer for each |
| 26 | `FicheLexicon.KnownNearMisses` (+ « saigne » family, « préparés » family) | word list | every reading, every deployment | must re-test: the corpus — NOTE-03 / NOTE-04 added |
| 27 | `FicheSuggestionCheck.Check`: never swap a named act | the gate on every suggestion | the suggest handler only | must re-test: `FicheSuggestionCheckTests` (new case) + FICHE-52 … 55 |
| 28 | `docker-compose.hosted.yml` fiche-ai context 8192 → 4096, `.env.hosted.example` block | hosted config | fiche-ai only | unaffected: commented-out example; context measured ≥ 3× the longest prompt |
