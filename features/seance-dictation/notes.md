# Dictée de séance — what shipped

Blueprint: [`blueprint.md`](blueprint.md) (option A, picked 2026-11-18).

## The shape, in one paragraph

In the fiche de soins, « Dicter » (inside the « Remplir la fiche » box, under its text field) records the dentist for
up to 3 minutes. The audio goes to the API, which stores it and queues it; our own speech worker — whisper.cpp with
OpenAI's free Whisper model, in a container on the same deployment — writes it out; the fiche shows the text as a draft
(« Dictée transcrite · À vérifier ») with Ignorer · Modifier · Remplir la fiche. « Remplir la fiche » reads the draft
exactly like typed text (`features/fiche-from-text`): acts, teeth, ordonnance and notes land on the fiche, with the
box's own « Annuler », and the ordinary « Enregistrer » records them. No summary, no Claude, no outside service.

**Until 2026-12-03** the draft's button was « Ajouter aux notes » and put the lines into « Notes de séance » only.

## Decisions that are easy to undo by accident

- **The draft lives on its own row (`SeanceDictation`), and the job never writes the fiche.** A job write would age
  the fiche's `xmin` while the dentist's form is open, and their next save would be refused with « modifié par
  quelqu'un d'autre » — the `AppointmentProgressJob` trap. The browser marks the dictation used **after** its own save
  succeeds; a fiche closed without saving offers the draft again.
- **A dictation is « used » only while its fill stands.** The box reports the fill (`onDictationUsed`) and its
  « Annuler » (`onDictationUndone`); an undone dictation's words go back into the box, and the box's next fill uses it
  again. So the save never marks used a dictation whose words left the fiche, and never re-offers one whose words
  are on it.
- **The worker is primed with the cabinet's own words** (`DictationVocabulary`): « Séance dentaire. » then its act
  names, then its drug names — catalogue names only, never anything about the patient. Whisper keeps 224 prompt
  tokens and drops the FIRST ones past that, so the prompt is cut at 560 characters, acts first (360). An operator's
  `Dictation:Prompt` wins over it (an empty value sends none); a catalogue that cannot be read costs the priming,
  never the dictation (`DictationConfig.DefaultPrompt`).
- **Off unless enabled, at every layer.** An empty `Dictation:WorkerUrl` means no button, no second Hangfire server,
  no sweep job. In compose the worker sits behind the `dictation` profile, so a deploy of this branch starts nothing.
  The api does **not** `depends_on` the worker — a dependency on a profiled service breaks every deploy without it.
- **One dictation at a time.** A dedicated Hangfire queue (`dictation`) on its own server with one worker, and the
  container capped at 2 CPUs. Whisper is CPU-bound and shares the box with every cabinet's agenda.
- **The row is the queue of record.** An enqueue that never reached Hangfire, or a worker restart mid-job, is picked up
  by `DictationSweepJob` (every 5 min): queued > 2 min or transcribing > 15 min is re-sent, failed after 3 attempts.
- **A worker that is down never leaves a dictation stuck on the patient** (reported 2026-12-05: « Dicter » with the
  worker off left a spinner that survived closing and reopening the fiche, with nothing to press). Three layers:
  « Dicter » re-reads the availability **before** recording and says « Le service de dictée ne répond pas » instead
  of recording; the upload is refused with `dictation_worker_unreachable` and **nothing stored** while the probe
  fails (the browser keeps the audio for « Réessayer »); and a dictation still `Queued`/`Transcribing` has
  « Retirer », which discards it and deletes its audio after the save. ⚠️ The probe is cached 15 s, so a worker
  that dies inside that window still queues one — « Retirer » and the sweep's 3-attempt limit cover it. ⚠️ A job
  holding a row the dentist removed meets a conflict on the row's `xmin` at its next save and **stops there**
  (`SaveUnlessRemovedAsync`): the removal wins and no draft is written back.
- **Audio is deleted as soon as the text is saved**, and on a final failure. Drafts (text and any audio) are purged
  after 7 days. `SeanceDictation` is in `ClinicArchiveScope.Excluded`, so it is in no archive and never relayed to a
  PC de secours.
- **Whisper's silence phrases are dropped** (`DictationText`): on silence it writes « Sous-titres réalisés par… »,
  « Merci d'avoir regardé », bracketed markers. A dictation that is only that becomes `Failed` with « Rien n'a été
  entendu » rather than a draft of subtitles credits.
- **The speech client is NOT behind `PublicEgressGuard`, deliberately.** That guard sits on every client's default
  handler and refuses any private address at connect time — which is exactly where the worker lives
  (`http://speech:8080`). Behind it every dictation was re-queued, then failed, with every unit test green; the
  first end-to-end walk found it. The worker URL is operator configuration, never a clinic admin's, so the guard has
  nothing to protect there (`SmtpTransactionalEmailSender` is the precedent). `SpeechWorkerEgressTests` builds the
  real container and holds both halves: this client unguarded, every other client still guarded.
- **Audio has its own upload door** (`FileUploadProfile.Dictation`): WebM, Ogg and MP4 by signature, 8 Mo. These
  entries are kept out of the patient-file catalogue — a dictation is never a patient file.
- **`microphone=(self)`** in the app's Permissions-Policy (middleware + Caddy app site). The console keeps
  `microphone=()`.
- **The shells grant the microphone to the clinic's own pages only** — Windows (`PermissionRequested`), Android
  (`RECORD_AUDIO` + `onPermissionRequest`, audio-only requests), iOS (`requestMediaCapturePermissionFor` +
  `NSMicrophoneUsageDescription`). An older shell still works on Windows (WebView2's own prompt); an older Android app
  refuses, and the page says « Le micro est refusé ».

## Data residency

The audio goes to the same server that already holds the patient record — no new destination. Whisper runs in a
container there; nothing calls out. `api/ClinicManagement.Infrastructure/CLAUDE.md` § « AI — removed » still applies
in full to any **hosted** inference endpoint: never point `Dictation:WorkerUrl` at one.

## The model, measured

90 s of French speech, the real worker image, 2 CPUs, on the dev laptop (2026-11-18, under load from other sessions):

| Model | Time |
|---|---|
| `small` q5_1 (190 Mo) | 184 s |
| `medium` q5_0 | > 900 s |
| `large-v3-turbo` q5_0 | > 900 s |

`small` is the default and the only one usable on 2 cores. Its quality on dental French has **not** been judged by a
dentist yet — the Stage 0 test in the blueprint was skipped on the owner's call (« build it, then we'll try it »).
The prompt (`DictationConfig.DefaultPrompt`) nudges it toward dental vocabulary. Tunisian darija is not expected to
work with this model; the LinTO model (Apache) would need a different engine.

## The migration was re-scaffolded once

`AddSeanceDictations` was scaffolded on 2026-11-18 and re-scaffolded as `20261203215545_AddSeanceDictations` when the
branch was brought onto `fiche-from-text` — main had moved and the old snapshot no longer matched. The `Up()` is
byte-identical to the first one, `xmin` removed by hand as before.

It was then re-timestamped `20261207120000_AddSeanceDictations`, and on 2026-12-17 re-scaffolded again as
`20261217101502_AddSeanceDictations` when main was merged in (main had added `20261215193903` and `20261215200307`);
`Up()` still byte-identical, `xmin` still removed by hand. Either way it must sort after main's last migration (EF applies
migrations in id order; one older than the last applied would be skipped on a database that already has main's).
⚠️ A database that applied the old id holds a history row EF no longer knows: the private `clinic_fiche_qa` was
renamed by hand; any other one must be renamed (or the table dropped and re-created) before this branch starts there,
or the API's startup migration fails on « relation "SeanceDictations" already exists ».

## Not done / owed

- A dentist's real try, on real dictations — the whole value depends on it.
- A browser walk of the draft → fill → save → used chain against a real worker.
- The Windows and Android apps need a release to carry the microphone permission. ⚠️ The Windows half is NOT on this
  branch: any `desktop/**` change on main updates every cabinet's app, so it waits on its own local branch
  `feature/desktop-dictation-mic`, to be released on purpose.
- The `SelfHostedLan` install runs no worker (no packaging).
