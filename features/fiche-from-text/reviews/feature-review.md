# Feature Review: fiche-from-text (« Remplir la fiche », Parts 1–4)

**Status:** INCOMPLETE
**Challenged:** No
**Date:** 2026-12-07
**Parent Branch:** main (origin/main is 4 commits ahead: patient number + letterhead fix; snapshot merges cleanly)
**Merge Base:** 73db679a
**Files Reviewed:** 141 changed files (+24 781 / −70); reviewed 16 564 diff lines after excluding the migration
Designer, the model snapshot, lock files, `features/**`, PNGs, `*.md` and the corpus JSON.

**Review method — functional first, as asked.**
- **Reader, over the wire:** 258 sentences sent to `POST …/dental-records/read-text` on the test copy (:5096,
  `clinic_fiche_qa`, the standard 41-act catalogue, 25 drugs), each with the result a dentist expects.
- **AI suggestions:** `POST …/suggest` on every sentence the reader left unread (the real llama worker).
- **The fill, in a browser:** the 11 worst misreads typed into a real fiche (headed Chrome), with and without a
  live treatment.
- **Code review agents:** four, with ROP replaced by this repo's `Result<T>` idiom: code quality + error handling,
  business logic, breaking changes, and device & UX.
- Probe files: `scratchpad/review/corpus*.mjs`, `run.mjs`, `reader-run*.txt`, `ai-run*.txt`, `browser-run.txt`,
  `shot-R*.png`.

**Functional result (reader):** about 60 % of the sentences give exactly the expected fiche. The misses are not
random; they come from 12 rules (below). The v2 core works when the sentence is clean: « première séance d'implant
sur la 36 », « 2e séance couronne 26 », « bilan pré-implantaire », « surfaçage 3e quadrant », « total 120 »,
« il a payé 50 », drugs with posology all read right.

## Findings

### Finding 1
- **Severity:** Critical
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 457
- **Anchor:** `FicheTextRun.ReadClause`
- **Comment:** **A negation is read as the act done, and the act is billed.** All 8 of 8 negation sentences add the act:
  « pas d'extraction aujourd'hui », « pas de détartrage », « sans extraction », « extraction non faite »,
  « extraction 36 annulée », « le patient a refusé l'extraction », « on n'a pas fait l'extraction de la 36 »,
  « pas de radio ». In the browser (R01), « pas d'extraction aujourd'hui » puts an « Extraction simple » card on the
  fiche at 60 DT. `ReadClause` checks warnings, money and plans, but never `FicheLexicon.NegationMarkers`. Those
  markers are read only by `ReadContext` (the AI gate) and by the drug pass. notes.md says « a negation … is a note,
  never an act », and no corpus row tests it for an act. Fix: treat a negation (plus « annulé », « refusé »,
  « non fait ») like a plan in `ReadClause`, so the clause becomes a note with no act. Add NEG-xx corpus rows.

### Finding 2
- **Severity:** Critical
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 706
- **Anchor:** `FicheTextRun.FirstPlan`
- **Comment:** **Past work is read as today's work.** 7 of 7 history sentences add the act: « extraction 36 faite
  hier », « … le mois dernier », « … il y a 2 ans », « a eu une extraction de la 36 en 2020 », « ancienne extraction
  36 », « dévitalisation 46 déjà faite », « couronne 26 posée l'an dernier ». Browser R10 shows an Extraction card at
  60 DT. `OtherDayStart` only catches a written date (« le 10/11 »). Fix: add the relative-past markers (hier, avant-
  hier, déjà, ancien·ne, il y a N, en YYYY, l'an/le mois dernier, la semaine dernière) to the held-tail rules.

### Finding 3
- **Severity:** Critical
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.Steps.cs
- **Line:** 126
- **Anchor:** `FicheTextRun.MarkStepLabels`
- **Comment:** **A one-word step name inside another act creates a séance of the crown, and the fill records it on the
  patient's real crown.** « Scellement », « Empreinte » and « Préparation » are steps of « Couronne / bridge » only,
  so the « one owner » rule takes them for that act with no act word said. Affected sentences: « scellement de
  sillons 36 46 », « empreinte gouttière », « empreinte pour prothèse », « préparation canalaire 46 » and
  « scellement couronne provisoire 11 », which also loses the provisional crown. In the browser, the patient has a
  live crown devis on 26. R02: the fiche links the crown and marks « Scellement » (the LAST séance, so the crown is
  finished and charted). It also adds the sealant to the crown's devis: « Prix du traitement » goes from 500 to
  580 DT (screenshot `shot-R02.png`). R11 does the same with « Préparation ». Fix: give a step name to the single
  owner only when the label is at least two words, or when nothing else in the clause is an act. Never let a label
  match start inside another act's name.

### Finding 4
- **Severity:** Critical
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.Acts.cs
- **Line:** 263
- **Anchor:** `FicheTextRun.ReadActPart`
- **Comment:** **The original complaint still happens: the séance number is lost, and the whole Implant is billed.**
  There are two ways to lose it:
  - **The number goes to the act before it.** « détartrage et première séance implant 36 » and « extraction 18 et
    première séance d'implant 36 » give #1 to the détartrage or the extraction, not to the implant.
  - **Money right after the séance eats it** when there is no comma. With « implant 36 première séance total
    1500 », « … payé 300 » or « couronne 26 deuxième séance total 500 », the number is dropped and a junk note
    « Implant 36 première » is written.

  With no live treatment, the fill then sees no séance said and adds the WHOLE « Implant dentaire »:
  - R03: one card, Total 1 500,000.
  - R04: détartrage + implant, Total 1 560,000.

  With a live treatment, no step is chosen and the band takes its default step. Fix:
  - an ordinal followed by « de/d' » + an act, or by an act directly, belongs to the NEXT mention;
  - the money cut (`PullBack`/`MoneyStart`) must not swallow « séance ».

### Finding 5
- **Severity:** Critical
- **Category:** Device & UX
- **File:** web/lib/hooks/use-dictation-recorder.ts
- **Line:** 140
- **Anchor:** `useDictationRecorder` (unmount cleanup), with `useDirtyGuard(open, onOpenChange, filledFromBox)` in patient-record-modal.tsx:545
- **Comment:** **A dictation in progress is thrown away without a word when the fiche closes.** Closing by Escape,
  an outside tap, the X, the back gesture, or « Terminer la séance » unmounts the recorder. The unmount sets
  `cancelledRef`, so `onstop` never uploads. Recording fires no `input` event, so the dirty guard never asks. Up to
  3 minutes of speech are lost, and so is the `unsent` audio waiting for « Réessayer ». Fix: on unmount, stop without
  cancelling so the upload completes. Also pass `recording || uploading || unsent` into the guard.

### Finding 6
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 43
- **Anchor:** `FicheTextRun.Merge` / `FicheTextRun.Money`
- **Comment:** **The owner's own phrasing does not set the Total.** These are not read:
  - « le total doit être 120 », « total doit être 120 » and « le total doit être de 120 dinars »;
  - « total : 120 » and « Total : 120 DT »;
  - « payé : 50 »;
  - « le prix total est 120 »;
  - « il a donné 50 », « paiement 50 », « versement de 50 » and « il paie 50 ».

  « total devrait être 1200 » IS read, so the rule is inconsistent. With a colon, the words split into two notes,
  « Total » and « 120 DT » (R08). Browser R07/R08: the Total stays 60,000. Fix: join a marker-only clause with an
  amount-only clause across « : ». Add « doit être », « fait », « égal », « paie », « donné », « paiement »,
  « versement » to the money markers.

### Finding 7
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.Steps.cs
- **Line:** 100
- **Anchor:** `FicheTextRun.MarkStepLabels`
- **Comment:** **« contrôle implant 36 » adds a second act and does not pick the control séance.** The phrases
  « contrôle implant 36 », « contrôle de l'implant 36 » and « contrôle greffe 36 » each read « Contrôle / suivi »
  plus the act with no séance. « séance de contrôle implant 36 » reads « Séance orthodontique (contrôle /
  activation) ». In browser R05, the patient has a live implant: two cards, and the band shows no « Contrôle
  post-opératoire ». Only the full « contrôle post-opératoire implant 36 » works. Fix: « contrôle » next to a
  multi-séance act is that act's control step (« Contrôle … » label), not the « Contrôle / suivi » act.

### Finding 8
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheLexicon.cs
- **Line:** 30
- **Anchor:** `FicheLexicon` (« enleve|enlevee|enlever » → extraction) and `FicheTextRun.Resolve` (Acts.cs:492)
- **Comment:** **« enlevé » and « dent » send the act to the wrong extraction.**
  - **Surgical instead of simple.** « enlevé la dent 36 », « dent enlevée 36 », « extraction dent 36 » and
    « extraction de la dent 36 » become « Extraction chirurgicale (sagesse / dent incluse) » at 200 DT instead of
    « Extraction simple » at 60 DT (browser R06). « dent » matches « dent incluse ».
  - **Extraction for something else.** « tartre enlevé », « nerf enlevé sur la 46 » and « carie enlevée 36 » read
    « Extraction simple ».
  - **The AI agrees.** It proposes the same wrong extraction for the first two.

  Fix:
  - « dent(s) » must never count as an act word for « dent incluse »;
  - « enlevé » counts as extraction only when its object is a tooth number or « dent », never tartre, nerf, carie,
    plombage or couronne.

### Finding 9
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.Steps.cs
- **Line:** 126
- **Anchor:** `FicheTextRun.MarkStepLabels` / near-word act matching
- **Comment:** **« réobturation (canalaire) » reads two wrong acts.** « réobturation canalaire 46 » gives « Soin de
  carie » and « Traitement de canal », 240 DT in browser R09. « réobturation 46 » gives « Soin de carie ». The
  catalogue step « Réobturation canalaire » (Retraitement endodontique, séance 2) is never chosen. Fix: try the
  step-label match before splitting the word into its near words (« obturation », « canal »).

### Finding 10
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheText.cs
- **Line:** 119
- **Anchor:** `FicheText.Tokenize`
- **Comment:** **A decimal amount is cut into two tooth numbers.** « total 11,25 » sets Total to 11, and « payé
  45,55 » sets Payé to 45. Both halves are valid FDI teeth, so the comma splits them. The wrong amount lands in a
  money field with nothing held. Fix: after a Total/Payé marker, or before a money unit, keep `n,nn` as one amount.

### Finding 11
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 489
- **Anchor:** `FicheTextRun.ReadClause` → `ReadMoneyPart(start, to)`
- **Comment:** **Money swallows the acts said after it.**
  - « payé 50 extraction 46 » reads no extraction.
  - « extraction 46 payé 50 composite 36 » loses the composite.
  - « soin carie 36 total 90 extraction 46 total 60 » loses the extraction.
  - « augmentin 1g 3x7 payé 30 » loses the 7 days and the Payé (note « 7 payé 30 »).

  The words survive as a note, but the act is not on the fiche. Fix:
  - end the money part at the next act or drug head;
  - never pull the money start back over a posology number.

### Finding 12
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.Acts.cs
- **Line:** 492
- **Anchor:** `FicheTextRun.Resolve`
- **Comment:** **Two acts with close names make the reader read nothing.** The cabinet has « Facette » and « Facette
  (par élément) ». « facette 11 », « facette 11 21 », « première séance facette 11 21 » and « collage des facettes
  11 21 » all give no act, and the AI gives none either. An exact act name, even one contained in a longer name,
  should win. Otherwise, pick the act whose extra words are absent from the sentence.

### Finding 13
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Infrastructure/Services/FicheAi/LlamaServerFicheRewriter.cs
- **Line:** 1
- **Anchor:** `LlamaServerFicheRewriter` prompt / `FicheSuggestionCheck`
- **Comment:** **The suggestions rescue little.** Out of 12 informal phrasings:
  - 3 rescued: « obtu 16 », « ogmentin 1g », « carie traitée sur 26 ».
  - 5 the reader already read.
  - None for « nettoyage des dents », « arrachage de la 48 », « désenfouissement 36 » or the facettes.
  - The wrong « Extraction » confirmed for « tartre enlevé » and « nerf enlevé ».

  Each answer took 4–18 s on the CPU. Nothing is logged by design, so it is impossible to tell whether the model
  answered nothing or the gate dropped it. Fix:
  - add those words to the lexicon (« nettoyage » → détartrage, « arrachage » → extraction);
  - add a prompt example where « enlevé » is not an extraction;
  - count gate drops in a metric (a number, no text).

### Finding 14
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/record/apply-fiche-reading.ts
- **Line:** 263
- **Anchor:** `chooseStep`
- **Comment:** **A step name missing from the patient's treatment silently picks another step.** The reader always
  sends the label and its catalogue rank. When the patient's steps were edited (no « Bilan pré-implantaire »),
  `byLabel ?? steps[rank-1]` records whatever step 1 is now, and the « n'a pas d'étape » hold can never fire. Fix:
  when `stepLabel` is set, require a label match; never fall back to the rank. (Read in the code, not driven.)

### Finding 15
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/record/apply-fiche-reading.ts
- **Line:** 424
- **Anchor:** `applyFicheReading`
- **Comment:** **Two séances of one treatment in one text keep only the last.** « première séance d'implant 36,
  deuxième séance d'implant 46 » on one implant treatment on 36 + 46: `chosenStepId` is overwritten by step 2 while
  the result line names both séances. Step 1 is lost, with no hold. Fix: once this fill has chosen a step, hold any
  other step of the same line. (Read in the code, not driven.)

### Finding 16
- **Severity:** Major
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheText.cs
- **Line:** 97
- **Anchor:** `FicheText.Tokenize`
- **Comment:** **Arabic-script digits crash the read, and the error log contains the doctor's characters.**
  « extraction ٣٦ » returns a generic 400 (driven). The API log holds `FormatException: The input string '٣٦' was
  not in a correct format` — patient text in a log, against « Never log the text ». The cause: `char.IsDigit`
  accepts every Unicode digit, but `int.Parse` / `decimal.Parse` accept only ASCII. One catalogue name with such a
  digit would break every read for that cabinet. Fix: `char.IsAsciiDigit`, or map digits with
  `char.GetNumericValue`. Never log the exception message on this path.

### Finding 17
- **Severity:** Major
- **Category:** Breaking Change
- **File:** .github/workflows/deploy-hosted.yml
- **Line:** 482
- **Anchor:** step « Pull images and bring the stack up »
- **Comment:** **Turning on dictation makes every deploy compile whisper.cpp on the production server.** The build
  runs with `-j$(nproc)` and no cap, which deploy/README says must never happen. A failed clone or compile stops the
  whole release under `set -e`, although the workers « must warn, never fail the deploy ». Fetching a model changes
  the context hash, so the next deploy rebuilds. The Dockerfile header says « built on the CI runner », which is
  false. Fix: build `speech` in CI and push it to GHCR like api/web/console. Failing that, warn instead of failing
  and leave `models/` out of the hash.

### Finding 18
- **Severity:** Major
- **Category:** Breaking Change
- **File:** desktop/ClinicManagement.DesktopShell/MainWindow.xaml.cs
- **Line:** 191
- **Anchor:** `MainWindow.WebView_PermissionRequested`
- **Comment:** **Merging this PR releases a new Windows app to every cabinet.** Any `desktop/**` change that lands on
  main runs `client-installer.yml`, and every installed app self-updates silently. The change itself is small (the
  microphone permission). Fix: move the desktop change to its own PR and release it on purpose, or get the owner's
  OK for the fleet update first.

### Finding 19
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/record/fiche-quick-entry.tsx
- **Line:** 140
- **Anchor:** `FicheQuickEntry` (withdraw effect), `disabled={disabled || busy}` at 331/342
- **Comment:** **A keyboard user loses « Annuler » at the first key after a fill.** At every width with a keyboard,
  every fill path leaves focus on the dialog container:
  - the field and the button are disabled while busy;
  - the draft's button and the suggestion's « Ajouter » unmount.

  The next key, even Tab, counts as « work elsewhere » and withdraws « Annuler ». Fix:
  - after a fill, focus « Annuler »;
  - use `readOnly` + `aria-busy` instead of `disabled`;
  - do not count Tab, the arrow keys or Shift as work.

### Finding 20
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/record/seance-dictation.tsx
- **Line:** 378
- **Anchor:** `DictationDraft` « Ignorer » (and « Retirer » at 288/313)
- **Comment:** **One tap destroys a transcribed dictation.** « Ignorer » sits 8 px from « Modifier » and discards
  at once: there is no confirm and no undo, and the draft is never listed again. Fix: a confirm that names it
  (« Ignorer la dictée de 1:42 ? »), or a few seconds of « Dictée ignorée · Annuler ».

### Finding 21
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/components/record/seance-dictation.tsx
- **Line:** 103
- **Anchor:** `SeanceDictation.refresh`
- **Comment:** **A failed read of the dictation list looks like « no dictation ».** On a Wi-Fi drop the list stays
  `[]`, and the 10 s poll never runs on an empty list. A ready draft is invisible, so the dentist may dictate
  again. Fix: a one-line « Les dictées n'ont pas pu être lues · Réessayer ».

### Finding 22
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/lib/hooks/use-dictation-recorder.ts
- **Line:** 129
- **Anchor:** `useDictationRecorder.start`
- **Comment:** **On a tablet, the screen going to sleep cuts the dictation and nothing says so.** Nothing in the code
  asks the screen to stay awake. Nothing listens for the microphone being cut (track `ended`/`mute`) or the page
  going to the background (`visibilitychange`), so the strip keeps counting over a silent recording. Fix:
  - keep the screen awake with `navigator.wakeLock` while recording;
  - on `ended`/`mute` or a hidden page, stop, upload what was captured and say so in the strip.

### Finding 23
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheLexicon.cs
- **Line:** 189
- **Anchor:** `FicheLexicon.SeanceOrdinals` / `FicheTextRun.SeanceOrdinals`
- **Comment:** These séance phrasings are not read:
  - « dernière séance de la couronne 26 »;
  - « étape 2 implant 36 », « séance une implant 36 », « 1 ere seance », « 1° séance »;
  - « retrait du drain abcès 36 » (the label is « Contrôle et retrait du drain »);
  - « premier rendez-vous implant 36 », which reads nothing at all.

  With a live treatment, the band then takes its default step. Add « dernière » (resolved in `chooseStep` to the
  last step), « étape N », « séance une/deux », « 1 ere » and « 1° ».

### Finding 24
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/ToothTextParser.cs
- **Line:** 1
- **Anchor:** `ToothTextParser` (range)
- **Comment:** « soin carie de la 11 à la 13 » gives teeth 11 and 13, and 12 is missing. « de 36 à 38 » works, but the
  form with « la » does not.

### Finding 25
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 489
- **Anchor:** `FicheTextRun.ReadMoneyPart` / `JoinParts`
- **Comment:** Words that were read are also copied into the notes:
  - « mettre le total à 150 » sets Total 150 and also writes that note;
  - « total devrait être 1200 » and « payé en espèces 50 » do the same;
  - « carie 16 MOD composite », « extraction 36 sous anesthésie locale » and « détartrage + polissage » are read as
    the act and also kept as a whole-sentence note, which is sent to the AI.

  The notes fill with repeats. Keep only the unread words (« espèces » may stay, since it is the payment method).

### Finding 26
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/record/apply-fiche-reading.ts
- **Line:** 185
- **Anchor:** `groupActs`
- **Comment:** These come from reading the code:
  - Two séances of the same act and tooth merge into one group (`stepRank: a.stepRank ?? b.stepRank`), so the
    second séance disappears with no hold and no note.
  - On a reopened, saved fiche, the fiche's own step reads « déjà faite » (line 272: `doneDate` is checked before
    `fixed`).
  - A « payé X » below what the note already collected is written as is. The next save is then refused, by the
    reading of the code.

### Finding 27
- **Severity:** Minor
- **Category:** Breaking Change
- **File:** api/ClinicManagement.Infrastructure/Migrations/20261203215545_AddSeanceDictations.cs
- **Line:** 9
- **Anchor:** `AddSeanceDictations`
- **Comment:** The migration's timestamp is older than main's `20261204194522_AddPatientNumber`, which is already on
  prod. EF still applies it and the snapshot merges cleanly, but `RelayBuildInfo.Current` (« newest migration »),
  `migrations list` and rollback targets will misdescribe the schema. Re-timestamp it after 20261204194522 before
  merging, and rename the history row on the QA databases.

### Finding 28
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.API/BackgroundJobs/DictationTranscriptionJob.cs
- **Line:** 103
- **Anchor:** `DictationTranscriptionJob.TranscribeAsync`
- **Comment:** Several small robustness issues in the dictation jobs:
  - **A MinIO error escapes the job.** The catch only handles `IOException`, so the row stays « Transcribing »
    until the sweep (about 15 minutes per attempt).
  - **A failed enqueue looks like a failed upload.** In `DictationsController.Create:85`, the enqueue runs after
    the commit; if it throws, the answer is a 5xx and the retry creates a duplicate dictation.
  - **The sweep can kill a live attempt.** `DictationSweepJob` hard-codes 15 minutes, but the configured timeout
    may be up to 3 600 s.
  - **Queued rows are re-sent too eagerly.** The 2-minute threshold re-enqueues every waiting row during a backlog.
  - **The audio can be orphaned.** `CreateDictationCommand:107` deletes the blob with the request's token, which is
    already cancelled when the client aborted.

### Finding 29
- **Severity:** Minor
- **Category:** Code Quality
- **File:** api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextRun.cs
- **Line:** 1066
- **Anchor:** `FicheTextRun.Display`
- **Comment:** Dead code and duplicates that will drift:
  - `FicheTextRun.Display` is dead: an exact copy of `PosologyParser.Display`, never called.
  - `ToothTextParser.OrdinalSuffixes` copies `FicheLexicon.OrdinalSuffixes`.
  - `DictationQueries.PendingWindow` and `DictationSweepJob.PurgeAfter` hold the same 7 days twice.
  - `decimal.Parse` in `Money.cs:110` overflows on a 30-digit amount; use `TryParse`.

### Finding 30
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/fiche-quick-entry.tsx
- **Line:** 395
- **Anchor:** `FicheQuickEntry` (« Votre texte » `max-h-48`)
- **Comment:** Estimated from the classes, not measured: at 1536 × 730 the box at rest takes about 200 px above
  the first act. After a fill, « Votre texte » (a scroller nested in a scroller) plus the suggestions can fill the
  whole body. Fold « Votre texte » behind « Votre texte (n) » and measure at 730 px.

### Finding 31
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/seance-dictation.tsx
- **Line:** 196
- **Anchor:** `SeanceDictation` (recording strip, availability)
- **Comment:** Smaller dictation and box issues:
  - **The timer is read aloud.** It sits inside `role="status"`, so a screen reader repeats it every second, into
    the recording.
  - **Two « Annuler » with opposite effects.** The recording's « Annuler » has no name of its own; label it
    « Abandonner la dictée ».
  - **Focus is lost.** It is not moved to « Terminer » when recording starts, nor to the textarea after
    « Modifier ».
  - **An unreadable availability hides « Dicter ».** It renders as « not installed » for the life of the fiche.
  - **The result may never be spoken.** The result live region is `display:none` until it has text.

### Finding 32
- **Severity:** Suggestion
- **Category:** Code Quality
- **File:** api/ClinicManagement.Infrastructure/Services/FicheAi/FicheAiAvailability.cs
- **Line:** 31
- **Anchor:** `FicheAiAvailability.IsReachableAsync`
- **Comment:** Refactors that would prevent drift and wasted work:
  - **One availability check.** `FicheAiAvailability` and `DictationAvailability` are near copies. When the cache
    expires, every caller probes the worker at once; one shared `WorkerProbe` with a single in-flight probe fixes
    both.
  - **The French header words belong in `FicheLexicon`.** `FicheTextRun.cs:435` writes them inline, and the copy
    already disagrees about « traitement(s) ».
  - **Cap the fragments first.** `SuggestFromFicheTextQuery` runs a full reader per fragment before `Take(10)`.
  - **One fuzzy rule.** `FicheSuggestionCheck.Near` is a looser second fuzzy rule beside `FicheText.Like`.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 5 |
| Major | 17 |
| Minor | 9 |
| Suggestion | 1 |
| **Total** | 32 |

## Outcome (2026-12-07)

| Finding | Outcome |
|---------|---------|
| 1–17, 19–31 | Applied |
| 18 | Applied as asked: the desktop change left this branch for its own local branch `feature/desktop-dictation-mic` (not pushed) — releasing it is the owner's call |
| 32 | Applied except « one fuzzy rule »: `FicheSuggestionCheck.Near` stays, on purpose — it must take every name the reader would, plus a cut-short name and two slips from 8 letters (« ogmentin »), which `FicheText.Like` refuses |

Verified: full unit suite 8 098 passed / 0 failed; reader corpus 216 rows; wire probes on the QA cabinet 136 / 94 / 6
(corpus2 was 48 before), no row went from pass to fail.
