# « Remplir la fiche » — what shipped, and why it is that way

The doctor types (Part 3: dictates) the séance in French, presses « Remplir la fiche », and the open fiche fills
itself: acts, teeth, faces, notes, médicaments, examens. Option C, the owner's call (2026-12-03): **a reader first,
then — on the hosted deployment only — the deployment's own model for what the reader could not place**, offered as
suggestions the doctor taps. Plan: [`blueprint.md`](blueprint.md). Status: [`progress.md`](progress.md).

## Part 1 — the reader (every deployment)

- **Deterministic and pure.** `FicheTextReader` reads against the cabinet's **active** acts and drugs plus
  `FicheLexicon`'s built-in dental words; the séance's day is an input, never the clock. Same text, same fiche.
- **Nothing the doctor wrote is lost.** What it cannot place goes to the notes verbatim. A plan, money, a warning,
  a negation or dated history is a note, never an act — « revoir la 36 » is not work done today.
- **It ADDS, it never replaces.** An act already on the fiche gets the new teeth, never a second card (it would be
  billed twice). Read acts are grouped first, so each group fills exactly one card. Every act goes through the
  fiche's own reducer and the « Aussi prévu » chip's own path, so pricing, devis and bridge rules apply as they do
  to a hand-picked act.
- **The result and « Annuler » are a line in the box, never a toast.** Over the open fiche a toast cannot be
  pressed (Radix puts `pointer-events: none` on the body). « Annuler » is withdrawn at the first work outside the box
  and when the fiche's server copy changes — its snapshot would revert that work too.
- **The box clears after a fill**, so a second press cannot add the acts twice. No `maxLength` in the browser: the
  server refuses past 2 000 characters in French, and a cap would cut a paste in silence.
- **The words read stay on screen under the box (« Votre texte »)**, typed and dictated alike, oldest first, until the
  fiche closes — asked for from use (2026-12-05): with the field emptied, the doctor had nothing to check the filled
  fiche against. Work elsewhere ends « Annuler », never the words. « Annuler » moves the last fill's words out of the
  list and back into the field, so they are never in two places. A typed fill that moved nothing keeps its text in
  the field and adds no entry; a dictation always adds one, since its draft leaves either way.
- **Written the way a dentist types between patients** — five tolerances added from one real séance (2026-12-05,
  corpus `REAL-01`…`REAL-05`), each of which had sent the whole line to the notes:
  - « soin de carie**,** dents 16 et 36 » — after a comma, « dent(s) » is a weak act word that joined no act, and
    `Barred` read it as a finding standing between the act and its teeth. A lone filler word is no finding now.
  - « dents 16 et 36 patient anxieux » — a clause opened by « dent(s) » gives its teeth to the act before it
    (`TeethLeadEnd`); the rest is the next thing said. Only after « dent(s) »: « 46 douleur » is a complaint.
  - « doliprannne » — a held key. A drug word ≥ 6 letters also matches with repeated letters squeezed
    (`FicheText.Squeeze`).
  - « 3*7 » / « 3x7 » — 3 a day for 7 days (`PosologyParser.TryTimesForDays`), and « * » between two numbers is no
    longer a clause stop. Bare, it needs a dose said or a second number > 6, so « 2x3 » alone is not read.
  - A note is quoted **as written**: pieces with only punctuation between them are one piece (`JoinParts`), so
    « 3*7 » never comes back as « 3, 7 ».
- **Not subscription-exempt**: it fills a fiche an expired cabinet cannot save (the ordonnance aperçu's reasoning).
- **Never log the text.** It is patient data.

## Part 2 — suggestions from the deployment's own model (hosted, off by default)

### What the model is, and what it is not

- **A container of the same deployment** — llama.cpp's `llama-server` with a free Hugging Face model, on the compose
  network (`deploy/fiche-ai/`). No third party, no subscription, no new recipient of patient data.
  `FicheAi:WorkerUrl` may only name such a worker. An unset one means no suggestions (every LAN install).
- **It receives** a fixed French instruction, the cabinet's act names, the catalogue drugs written near the
  fragments, and the fragments: at most 10, at most 300 characters each, only those `MaySuggest` lets through (a
  plan, money, a warning or a negation could give nothing). **Never** the patient's name, record or history.
- **It only RENAMES.** It answers text; the reader re-reads that text; `FicheSuggestionCheck` keeps only what the
  doctor's own words carry — teeth, faces, « non terminé », a drug's dose, form and posology (a dose the model added
  cannot survive). The one thing nothing can prove is that the fragment meant THAT act — which is why **nothing
  reaches the fiche before « Ajouter »**.
- **Nothing is logged** but counts, statuses and timings — no fragment, prompt or answer, on the API or the worker
  (no `-v`).

### Decisions that are easy to undo by accident

- **A refusal is a 400 with a code, never a 5xx** (`fiche_ai_unavailable` · `fiche_ai_busy` · `fiche_ai_failed`):
  the browser reads 502–504 as « outcome unknown », and here the outcome is known — the fiche keeps what was read.
- **Neither question is kept by the replay store.** Both routes are `[RecordsNothing]` (the API's
  `IdempotencyMiddleware` neither claims nor keeps them) and the browser sends no `Idempotency-Key`
  (`savesNothing`). Without both, the doctor's words would sit 48 h in `IdempotencyRecords`.
- **One rewrite at a time.** Two prompts on two cores are both slower than two in a row; a second doctor waits
  `QueueWaitSeconds` (30), then is told busy — silently, in the browser.
- **Timeouts are nested on purpose**: 30 s queue + 120 s rewrite = 150 s on the server, 180 s in the browser, so the
  browser never gives up on an answer the server is about to send.
- **A doctor's cancel is not « the server is down ».** An aborted request throws the ordinary retryable
  `ApiError(0)` but does not fire the « injoignable » listeners, which in the Windows app start a check for the PC
  de secours. A cancelled suggest is answered quietly and logged as no fault.
- **The worker's client is not behind `PublicEgressGuard`** — it would refuse the private compose address at connect
  time. `FicheAiEgressTests` holds both halves.
- **The browser asks only when the reading says `aiAvailable`** (configured + `/health` 2xx, cached 15 s), so a
  cabinet with no worker never sees a spinner.

### How the suggestions behave in the box

- **One batch per fill, and batches accumulate** — a new fill never cancels an older one, or dictating in pieces
  would never see a slow CPU model answer. Words an earlier batch already asked about are not sent twice (model time
  is the scarce part); a failed batch frees its words so a later fill may ask again.
- **Undo is last-in, first-out**: « Annuler » takes back the last step only — a fill, or suggestions added on top of
  it — because each undo restores a snapshot. Undoing a fill also aborts and withdraws its batch. Closing the fiche
  aborts every batch.
- **Accepting a suggestion that carries every word of its note takes the note away** (`replacesSource`, exact
  trimmed text). Never for words that went back to the notes because their act left the catalogue.
- **Failures say nothing.** Busy, unavailable, failed and empty answers simply show no row.
- **Suggestions survive a save and work elsewhere**: they are offers; nothing is written until « Ajouter ».

### The model, the prompt and the gate — measured, not assumed

Measured 2026-12-03 on this PC, Qwen3-4B-Instruct-2507 Q4_K_M (2,5 Go) in the official llama.cpp image, 2 cores,
4 Go cap, over 13 real-shaped séances.

- **The prompt is example-led.** The first version stated rules and the model copied the fragments back unchanged.
  Four worked examples (an informal act word → the exact act name + teeth; a misspelt drug → the catalogue name; a
  symptom left unchanged; an act and a diagnosis in one fragment) took it to 8 useful answers out of 13. The one
  wrong act it proposed is the next bullet, and the gate now drops it.
- **The model may complete an act the doctor's words already name, never swap it.** Measured: « surfaçage du
  secteur 3 » came back as a root canal. `FicheSuggestionCheck` now re-reads the source fragment: when it names an
  act, a suggestion naming a different act is dropped. Only a fragment that names no act at all may gain one.
- **Two reader slips the measurement found, both fixed for every deployment.** « canaux préparés » read as
  « réparé » (a plural of a known word was not known: `FicheLexicon.IsKnownWord` now trims one `s`/`x`, like
  `FicheText.Like` does), and « saigne » read as « soigné » (now in `KnownNearMisses`). Corpus rows NOTE-03 and
  NOTE-04 hold both.
- **Context is 4 096 tokens**, not 8 192: the longest prompt measured is ~1 100, and the smaller cache leaves room
  under the 4 Go cap (peak measured 3,55 Go).

### What it costs to run

| | Measured |
|---|---|
| Model load after `up` | ~22 s |
| First suggestion after a start | 35–45 s |
| A later séance, same cabinet | 4–11 s |
| A cabinet after ANOTHER cabinet | +25–30 s — one cache slot holds one cabinet's act list |
| Memory | ~3,5 Go resident (file 2,5 Go) |
| CPU while writing | both cores at 100 % |

- **On a loaded machine a cold prompt can pass the 120 s rewrite limit** (seen once, under <8 tokens/s): that séance
  gets no suggestion, silently, and the next one is warm.
- **Deploys never start it unless `.env` says so** (`COMPOSE_PROFILES=fiche-ai`), it is started apart from the other
  services, and a failure to start only warns — the app does not depend on it. The model file is fetched by hand
  once (`deploy/fiche-ai/fetch-model.sh`) and is never in the deploy tarball. Operator steps:
  `deploy/README.md` § « Remplir la fiche » — suggestions.

### Known limits

- An act is never proven by the words; the tap is the guard.
- A negation — « sans » included — keeps every act out of a fragment, even where the act was done.
- A fragment re-read alone loses the context of an « Ordonnance : » header written above it.
- `WrittenAsADrug` (« Ogmentin 1g »: an unknown word followed by a strength) leaves more text unread on every
  deployment, so the model can spell it; without a model those words stay in the notes, as before.
- A suggestion that only paraphrases (`replacesSource: false`) keeps its note — a paraphrase never costs the
  doctor's words, so the note may need deleting by hand.
- « Déjà dans la fiche » is cleared whenever this box changes the fiche. A manual delete elsewhere leaves it stale
  until the box next changes the fiche.
- The subscription (402) and PC de secours (423) gates treat both questions as writes: an expired or standby cabinet
  is refused, as its save would be.

## Part 4 — séances and money (v2, 2026-12-07)

Owner's pick, Option 1 ([`blueprint-option1.md`](blueprint-option1.md)). The reader learned two things it used to send
to the notes; the fill applies both through the paths a hand edit takes.

- **« Première séance d'implant » is a séance of the treatment, never the whole act.** The reader carries
  `StepRank` / `StepLabel` (from the catalogue's `DefaultSteps`); the fill links the séance to the patient's live
  treatment line for that act and picks that step — through the band's own link action and `chosenStepId`, so the
  band shows the step the fill chose. The step is found by its **name** first, then by its rank.
- **The fiche cannot start a treatment.** A séance said of a multi-séance act with no live treatment line adds
  **no** card: adding the act whole would chart an implant on the day of the bilan, which is the complaint. The words
  stay in the notes and the box says why. Starting a treatment from the fiche is a separate decision for the owner.
- **A séance the fill cannot place is HELD, never guessed.** Each held séance or amount becomes a line under the
  result — « Implant dentaire, séance 2 : <why>, gardé en note » — and its words go to the notes. The reasons: no
  treatment for the act · two treatments and no tooth to choose · the fiche already follows another treatment · a
  saved fiche keeps its treatment · no step of that name · fewer séances than the rank said · the séance is already
  done · the visit was booked on another séance · the visit's séance is already fixed.
- **The line path applies only when a séance was said OR the line has more than one step**, so « détartrage » on a
  one-séance devis line still goes the ordinary way.
- **« total X » sets « Total » through `setTotal`**, after the acts, so the split sees the cards the fill made. Only
  the séance's own acts count — an act carried by a treatment or added to a devis is not priced on the fiche.
- **« payé X » lands where the séance takes money**: « Payé » for the séance's own acts, « Encaissé sur le
  traitement » when it is wholly on a treatment. A mixed séance, a payé above the séance total, or a séance with no
  act is held. ⚠️ Which field exists is decided by **`treatmentMoneyRule`** (`record/treatment-money-rule.ts`), the
  same function the fiche's band reads — the fill and the band cannot disagree.
- **The fill simulates its own dispatches** (`run` = `sessionActsReducer` + `dispatch`), so it knows which cards
  exist before React renders. That is what lets « total 300 » see the card « première séance » just created.
- **« Annuler » restores the band, the step and both money fields** as well as the cards — they are in its snapshot.
- **A booked act of the treatment the fill just linked goes back carried**, never as an extra priced act:
  `bookedActAction` takes the fill's own link, not the band's last render.
- Not done yet: the speech comparison (Whisper small · beam 5 · Parakeet v3) on the owner's own recordings.

### After the review (2026-12-07) — rules the corpus now holds

- **An act said in the negative or in the past is a note, never an act** (`FicheTextRun.Holds.cs`): « pas de
  détartrage », « refusé l'extraction », « extraction 36 faite hier », « ancienne extraction 36 », « … en 2020 ».
  ⚠️ The hold is **clause-local** — « détartrage, pas d'extraction » still reads the détartrage — and **« sans »
  holds only an act said after it**: « extraction 36 sans complication » is an extraction. A drug keeps `IsNegated`.
- **Money ends where the next act or drug starts**, unless « pour / de » binds it: « payé 50 extraction 46 » reads
  the payment and the extraction.
- **A note keeps only the words that were not read**: « extraction 36 sous anesthésie locale » → « Sous anesthésie
  locale », « payé en espèces 50 » → « En espèces ». ⚠️ Words right after the act's own word keep that word
  (« Canaux préparés », « Carie 37 »), or the note reads « Préparés » and means nothing.
- **« dernière séance » is the catalogue's last step**; **« contrôle »** beside an act whose one step is a control
  picks that step (« contrôle implant 36 » → « Contrôle post-opératoire »). A one-word step name of another act needs
  a second word of the label or no other act in the clause, so « empreinte gouttière » is the gouttière.
- **Two acts with close names read the one said whole**: fewest unsaid words wins (« Facette » over « Facette (par
  élément) »).
- **A step's first word alone says the séance when no other step or act name has it** (`StepHeads`): « collage des
  facettes 11 21 » → « Collage définitif », « réobturation 46 » → Retraitement, séance 2. ⚠️ Said with no act, it
  needs a tooth right after it — « remise de l'ordonnance » is not « Remise de la prothèse rebasée ».
- **A word left beside an act that starts exactly one of THAT act's steps names the séance** (`LeftoverStep`):
  « empreinte gouttière » → « Empreintes + enregistrement occlusal », « implant 36 bilan » → « Bilan
  pré-implantaire ». Two steps starting with it (« empreinte pour prothèse ») → no séance, the word stays a note.
- **« détartrage total : 120 »** reads the total: a clause ending on a money word joins the amount after the « : ».
- **A count right before an act is that act's**: « extraction 36 et 2 radios » keeps the note « 2 radios », and a
  note never starts with the « et » that joined it to the act.
- **Any script's digits read as digits** (« ٣٦ » = 36). A failed read is logged as `FicheReadingFailure`: the type
  and the stack, never the message, which can quote the text.

## Part 3 — voice (hosted, off by default)

- **« Dicter » lives in the « Remplir la fiche » box**, under its text field, and its draft's « Remplir la fiche »
  reads the dictated text through the box's own `fill`: one reader, one set of suggestions, one « Annuler ». It used
  to sit above « Notes de séance » and put the lines there as notes, so a dictated « détartrage » never became an act.
- **The draft's text never enters the text field.** It is read straight from the draft, so whatever the doctor had
  typed in the box stays there untouched. « Annuler » then gives the dictated words to the box — after any typed
  text, never over it (the same rule now holds for a typed fill).
- **A dictation is « used » only while its fill stands** — see `features/seance-dictation/notes.md`. The box reports
  `onDictationUsed` / `onDictationUndone`; the fiche marks used, on save, the dictations still on it.
- **A fill counts as a change for « Abandonner les modifications ? ».** The guard learns of changes from `input`
  events, and a dictation fill is a press, so a fiche filled only by a dictation closed on Escape without asking.
  The modal passes `filledFromBox` as the guard's `alsoDirty`. ⚠️ Still true, and older than this feature: a fiche
  changed only by presses (an act picked, a tooth tapped) also closes without asking.
- **The speech worker is primed with the cabinet's own act and drug names** (`DictationVocabulary`, ≤ 560
  characters), so it writes « Augmentin » and « inlay-core » the way the reader will look for them. Catalogue names
  only — the patient is never in the prompt.
- **Two models, two containers, two profiles** (`dictation`, `fiche-ai`): each is built only when its source changed,
  started after production is healthy, and only warns when it does not start.
- Owed: the comparison with Parakeet v3 on the owner's recordings (~30 sentences) — not started, waiting on them.
