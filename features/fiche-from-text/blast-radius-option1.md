# Blast radius — Option 1 (séances + money in « Remplir la fiche »)

Written before the first edit, 2026-12-07.

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `VocabularyAct` + `Steps` | reader input | `FicheReadingRequest.LoadVocabularyAsync`, `DictationTranscriptionJob` (names only), `SuggestFromFicheTextQuery` (names only), corpus test (2 ctors) | unaffected — optional last parameter; the dictation prompt still reads `Name` only |
| 2 | `ReadAct` + `StepRank` / `StepLabel` | reader output | `FicheReadingRequest.ToDto`, `FicheSuggestionCheck` (filters acts), `SuggestFromFicheTextQuery` | must change — suggestions carry no step (nulled server-side and in `readingFromSuggestions`) |
| 3 | `FicheTextReading` + `Money` | reader output | `ReadFicheTextQuery.ToDto`, `FicheSuggestionCheck` (re-reads) | must change — mapper; suggestions ignore money |
| 4 | `FicheText` number words (« cent », « mille ») | tokenizer | every parser: teeth, posology, drug strength, dates, corpus | must re-test — whole corpus + `PosologyParserTests` + `ToothTextParserTests` |
| 5 | `_actHitAt` replaced under a step label | act hits | `HasActHead`, `ActHitCovering` → `IsDentalToken`, `Merge` | must re-test — corpus (labels only replace when the act is named) |
| 6 | money branch of `ReadClause` | money → note | `ReadContext` / `MaySuggest` (`MoneyStart`) | unaffected — `MoneyStart` unchanged, money still never reaches the model |
| 7 | `FicheReadActDto` / `FicheReadingDto` wire | DTO ↔ `web/lib/api/fiche-reading.ts` | `apply-fiche-reading.ts`, suggestions panel | must change — both trees |
| 8 | `FicheFillTarget` | fill contract | `patient-record-modal.tsx` (only builder) | must change — new members + undo snapshot |
| 9 | `handlePlanItemLink` / `chosenStepId` | treatment band | « Changer ▾ » band, `applyPlanItem` reducer | must re-test — band shows the step the fill chose |
| 10 | `setTotal` / `amountPaid` / `amountCollectedOnPlan` | money fields | « Total », « Payé », « Encaissé sur le traitement », `overpaid` | must re-test — no reducer change |
