# « Remplir la fiche » v2 — better ears, a reader that knows séances and money (Option 1)

Owner's pick, 2026-12-07, after three dictations on the test copy failed. Options page:
https://claude.ai/artifact/PcsSwM3TqmueGQCKYQQaZP

## Why

| Where it broke | Evidence (test copy, 07/12) |
|---|---|
| Speech model (Whisper small q5_1, 2 cores, default greedy decoding) | « emploi » ← implant · « dos et thèses » ← douze et treize · « de l'hyprin de mille de fois » ← Doliprane 1000, 3 fois · « ces jours » ← sept jours · « onxyux » ← anxieux |
| Reader, séances | « première séance d'implant » → « Implant dentaire » whole. `VocabularyAct` is `(Id, Name)`: no step is known |
| Reader, money | « Il a payé 1500 » → a note. Every money clause is a note by design (`FicheTextRun.cs:453-487`) |

A bigger Whisper is out: 90 s of speech took > 15 min on 2 cores with medium or large-v3-turbo
(`deploy/speech/fetch-model.sh:15-18`). Option 2 (the model rereads the whole séance) and a larger free model on
a 32 GB server stay possible later; Option 3 (an outside service) was declined.

## Summary

Three independent pieces, each shippable alone:

1. **Speech** — Parakeet TDT 0.6B v3 (CC-BY-4.0, int8 ONNX through sherpa-onnx, CPU) as a second worker image
   speaking the existing worker contract, **adopted only if it beats Whisper on the owner's own sentences**.
2. **Séances** — the reader learns each act's step labels and « première / 2e séance (d') X », and the fill links
   the séance to the patient's treatment line and picks that step, through the treatment band's own path.
3. **Money** — the reader returns « total X » and « payé X »; the fill applies them through the « Total » field's
   own `setTotal` action and the « Payé » / « Encaissé sur le traitement » setters.

One owner of meaning stays the rule: the reader turns words into fields; the browser applies them through the
paths a hand edit takes; nothing is saved before « Enregistrer ».

## Piece 1 — speech

### Measure first (no product code)

- A list of ~20 sentences, the owner's own way of speaking: séances of multi-séance acts, teeth said as numbers,
  drugs and posology, money, a note. Written in `features/fiche-from-text/qa/speech-sentences.md`.
- She dictates them on the test copy. A **scratch capture proxy** (scratchpad, :8092) sits between the test API
  (`Dictation__WorkerUrl`) and the Whisper worker, saves each upload, forwards it unchanged. No product change;
  audio never leaves this PC and is deleted after the run.
- A scratch script runs every file through: Whisper small as deployed · Whisper small with `--beam-size 5` ·
  Parakeet v3. For each it records the time and **what the reader made of it**: acts, teeth, drugs, posology,
  money right / wrong, against the sentence list. Word error rate is printed too, but the fiche is the metric.
- **Decision rule:** Parakeet replaces Whisper if it gets at least as many fiche fields right and is no slower.
  Otherwise keep Whisper with whatever flag measured best. Report the table to the owner before switching.

### If Parakeet wins

| File | Change |
|---|---|
| `deploy/speech-parakeet/Dockerfile` (new) | `python:3.12-slim` + `sherpa-onnx` (pinned) + ffmpeg + `server.py`; runs as uid 1654, read-only, no network needed at run time |
| `deploy/speech-parakeet/server.py` (new) | ~80 lines: `POST /inference` (multipart `file`, `response_format=json` → `{"text": …}`), `GET /health`; converts with ffmpeg to 16 kHz mono WAV; one recogniser loaded at start; no logging of text |
| `deploy/speech-parakeet/fetch-model.sh` (new) | the int8 `sherpa-onnx-nemo-parakeet-tdt-0.6b-v3` files, SHA-256 pinned, like `deploy/speech/fetch-model.sh` |
| `deploy/docker-compose.hosted.yml` | the `speech` service builds the new image (same profile `dictation`, same port, same 2 CPU / 1.5 GB cap); the Whisper image and its fetch script are **removed**, not kept beside it |
| `api/.../WhisperServerTranscriber.cs` | renamed `SpeechWorkerTranscriber` (it speaks the worker contract, not Whisper); `prompt` still sent — the worker uses it as hotwords if sherpa-onnx accepts them for this model, ignores it otherwise |
| `deploy/README.md`, `features/seance-dictation/notes.md` | model, why, measured table, the CC-BY attribution line |

The API's `ISpeechTranscriber` seam, the job, the retries, the sweep and the browser recorder do not change.

## Piece 2 — séances

### What the fill does

| Patient's state | « première séance d'implant, 12 et 13 » | « deuxième séance d'implant » |
|---|---|---|
| One live treatment line for Implant dentaire (devis or followed treatment) | link the séance to that line (`handlePlanItemLink`) and pick step 1 « Bilan pré-implantaire » | same line, step 2 |
| Two such lines | the teeth said pick the line; no teeth or no match → words kept, « à relire » | same |
| Appointment already names the step | same step → nothing more · different step → words kept as a note, nothing changed | same |
| Séance already linked to another treatment line | words kept as a note, never relinked | same |
| No live treatment line for that act | **act not added**; words kept, « à relire »; the result line says no treatment is followed for it | same |

The last row is deliberate: adding « Implant dentaire » whole would chart an implant on the day of the bilan —
exactly the complaint. The fiche cannot start a treatment today (`startTreatment` is only called from the
patient's treatment screen); making it do so is a separate decision for the owner.

A step label said alone works when it belongs to one act only: « bilan pré-implantaire 36 », « pose de
l'implant ». « Contrôle post-opératoire » belongs to several acts → needs the act name, else « à relire ».

### Files

| File | Change |
|---|---|
| `FicheTextReading.cs` | `VocabularyAct(Guid Id, string Name, IReadOnlyList<string> Steps)`; `ReadAct` gains `int? StepRank`, `string? StepLabel` |
| `Queries/FicheReadingRequest.cs` | `LoadVocabularyAsync` copies `ProcedureType.DefaultSteps` labels, in order |
| `FicheVocabularyIndex.cs` | indexes step-label words per act (marked as step words, so they never name a different act) |
| `FicheLexicon.cs` | séance ordinals: `premiere/premier/1re/1ere/1er`, `deuxieme/2e/2eme/seconde/second`, … `cinquieme`; `seance N`; « première séance » is not a plan (« prochaine séance » still is) |
| `FicheTextRun.Acts.cs` | an act mention with an ordinal-séance phrase or a step label in its clause carries `StepRank` / `StepLabel`; a step label alone resolves to its one act |
| `ToothTextParser.cs` | an ordinal followed by « séance » is never a tooth ordinal (« première molaire » still is) |
| `DTOs/FicheReadingDto.cs`, `ReadFicheTextQuery.cs`, `web/lib/api/fiche-reading.ts` | the two fields, both directions |
| `web/components/record/apply-fiche-reading.ts` | `FicheFillTarget` gains `planItems`, `linkedPlanItemId`, `appointmentStepId`, `linkPlanItem(id)`, `chooseStep(id)`; a stepped read act resolves per the table above **before** the ordinary act path, then fills teeth on the card the link created (never a second card) |
| `web/components/patient-record-modal.tsx` | builds those target members from its own state and handlers; undo snapshot adds `linkedPlanItemId` + `chosenStepId` |
| `readingFromSuggestions` | sets the new fields null — a model suggestion never picks a step |

### Key signatures

```csharp
public sealed record VocabularyAct(Guid Id, string Name, IReadOnlyList<string> Steps);
public sealed record ReadAct(
    Guid ProcedureTypeId, string ProcedureName, IReadOnlyList<int> Teeth, IReadOnlyList<int> PonticTeeth,
    string? Surfaces, bool IsUnfinished, string Evidence, int? StepRank, string? StepLabel);
```

```ts
interface FicheFillTarget {
  // …existing…
  planItems: readonly PlanItemOption[]
  linkedPlanItemId: string | null
  appointmentStepId: string | null
  linkPlanItem: (itemId: string) => void
  chooseStep: (stepId: string) => void
}
```

## Piece 3 — money

### Rules

| Said | Read as | Applied |
|---|---|---|
| « total 1500 », « le total c'est 1500 », « 1500 au total » | `Total = 1500` | `dispatch({ type: "setTotal", total })` after the acts, so the split sees the new cards. No « Total » field (séance wholly on a treatment, or no named act) → note |
| « payé 1500 », « il a payé 1500 », « réglé / versé 1500 » | `Paid = 1500` | séance with own-priced acts only → « Payé »; séance wholly on a treatment → « Encaissé sur le traitement »; mixed séance, or Paid > the séance total → note |
| « reste à payer 100 », « réglé » with no amount, two different totals | — | note, as today |

Amounts: digits, « 1 500 », « 1500 dt / dinars », decimals with « , », and number words — **`FicheText` has no
« cent » / « mille » today**, so « mille cinq cents » and « Doliprane mille » are unread. Add both (also helps
drug strengths). A money clause read into a field is consumed like an act clause; the words stay visible in
« Votre texte ».

### Files

| File | Change |
|---|---|
| `FicheTextReading.cs` | `FicheTextReading` gains `ReadMoney? Money`; `sealed record ReadMoney(decimal? Total, decimal? Paid, string Evidence)` |
| `FicheText.cs` | « cent(s) », « mille » in number words, compounds (« mille cinq cents », « deux mille ») |
| `FicheTextRun.cs` (money branch, `MoneyStart`) | a total/paid marker with one amount → `Money`; anything else keeps today's note path |
| `FicheSuggestionCheck.MaySuggest` | unchanged: a money fragment is still never sent to the model |
| DTO + mapper + TS twin | `money` both directions; `readingFromSuggestions` sets null |
| `apply-fiche-reading.ts` | applies money last; `moved` and the summary line count it; `FicheFillTarget` gains `wholeSeanceOnTreatment`, `setAmountPaid`, `setAmountCollectedOnPlan` |
| `patient-record-modal.tsx` | wires those; undo snapshot adds `amountPaid` + `amountCollectedOnPlan` (`restoreActs` already undoes the split) |

## Potential pitfalls

- **Second card.** `handlePlanItemLink` dispatches `applyPlanItem`, which adds the treatment act's card. The read
  act must then go to that card (`focusAct` + `addReadDetails`), never through `addFromProcedure`.
- **Order inside one fill.** Link → step → acts → total → paid. `setTotal` before the acts splits over the old
  cards; « Payé » before the total trips `overpaid`.
- **`handlePlanItemLink` resets `chosenStepId`** — choose the step after linking, in the next render's target.
- **Undo is a snapshot.** Every new setter the fill uses must be in it, or « Annuler » leaves a link or a « Payé »
  behind.
- **A fiche already on a note d'honoraires** refuses any cost change at save (`DentalRecordBillingGuard`, « Corriger
  la note »). A read total does the same as a typed one; no special case.
- **« séance » is a noise / heading / plan word today** (`FicheLexicon.cs:73,101,108,116`). The ordinal phrase must
  be read before those rules see it; « prochaine séance » must stay a plan.
- **Corpus rows that change on purpose**: MONEY-01 (« payé 50 dt » becomes `Paid = 50`). Every other row must stay
  green; the full unfiltered suite is the gate.
- **Parakeet writes numbers as words or digits** depending on the audio; the reader must handle both (hence
  « cent » / « mille »).
- **CC-BY-4.0** needs an attribution line where models are credited (`deploy/README.md`).

## Blast radius

| Symbol touched | Other consumers | Verdict |
|---|---|---|
| `VocabularyAct` | `ReadFicheTextQuery`, `SuggestFromFicheTextQuery`, `DictationTranscriptionJob` (`DictationVocabulary`) | must re-test: the dictation prompt must still list act names only, not step labels (560-char cap) |
| `ReadAct` / `FicheTextReading` | `FicheSuggestionCheck` (re-reads), `ReadFicheTextQuery` mapper, `readingFromSuggestions` | must re-test |
| Money branch in `FicheTextRun` | `HoldsActs` / `MaySuggest` | must re-test: money still never reaches the model |
| `setTotal` / `distributeSessionTotal` | « Total » field | no change to the reducer |
| `handlePlanItemLink`, `chosenStepId` | treatment band « Changer ▾ » | must re-test: the band shows the step the fill chose |
| Speech worker contract | `WhisperServerTranscriber`, `DictationAvailability` (`/health`) | must re-test with the real worker, not the e2e stub |

## Test strategy

- **Corpus** (`FicheReaderCorpus.json`), new rows:
  - STEP-01 « première séance d'implant 12 et 13 »
  - STEP-02 « 2e séance implant 36 »
  - STEP-03 « bilan pré-implantaire 46 »
  - STEP-04 « contrôle post-opératoire » alone → « à relire »
  - STEP-05 « première molaire » still a tooth
  - STEP-06 « prochaine séance implant » still a plan
  - MONEY-04 « total 1500 »
  - MONEY-05 « le total c'est mille cinq cents dinars »
  - MONEY-06 « il a payé cette fois-ci 1500 »
  - MONEY-07 two totals → note
  - REAL-06..08: the owner's three dictations of 07/12, as written by the adopted speech model.
- **Unit**: `FicheReadingRequest` loads step labels in order; `DictationVocabulary` unchanged; number words
  with « cent » / « mille ».
- **Corpus test**: compares `stepRank`, `stepLabel` and `money` too.
- **Browser** (the fill rules live in `.tsx` / `web/lib`, so `verification.md` § 4b applies): `/test-in-browser`
  plan, one run:
  - séance 1 picked on a patient with an implant treatment
  - the appointment's own step kept
  - no treatment → not added, result line
  - two implant lines chosen by teeth
  - « total » → « Total » and the split
  - « payé » → « Payé »; wholly on treatment → « Encaissé sur le traitement »
  - « Annuler » restores link, step, prices and paid
  - regression: a plain typed fill, a dictated fill, suggestions « Ajouter »
- **Gate**: full unfiltered unit suite, `check:responsive` + `tsc --noEmit` + `npm run build`, then the browser
  run.

## Order of work

1. The sentence list and the capture proxy, so the owner can dictate while the reader work goes on.
2. Reader: number words, money, séances, with corpus rows, then the full suite.
3. Fill: séances and money in `apply-fiche-reading.ts` and the modal, then the gate and the browser run.
4. Speech: run the comparison on her recordings; switch only on the decision rule; real-worker browser check.
5. Notes: `notes.md` § Part 1 / Part 3, `progress.md`.
