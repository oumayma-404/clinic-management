# Dictée de séance: implementation blueprint (option A)

**Status:** blueprint, not started · **Decided with the owner 2026-11-18** · options page:
https://claude.ai/artifact/YQA215FtKHQoeeLxs2hW3w (v5, option A)

## Summary

At the end of a séance the dentist presses **« Dicter »** in the fiche de soins and speaks for up to three
minutes. The audio goes to our own server and waits in a queue. A **free speech-to-text model from Hugging Face**,
running in a small worker container beside the API (capped at 2 of the VPS's 4 cores), writes it out. The text
comes back to the open fiche as a **draft**: « Ajouter aux notes » puts its lines into « Notes de séance », and the
dentist's ordinary save records them.

There is no summary model, no Claude and no outside company: a dictation already *is* notes. Nothing is written
into the fiche by the system, and the audio is deleted as soon as it has been written out.

### Decisions taken in this blueprint (reversible, stated so they can be challenged)

| # | Decision | Why |
|---|---|---|
| D1 | One mode only: **dictation, ≤ 180 s**. No whole-consultation recording in v1 | Option A. Whole consultations need a summary model (options C/D) |
| D2 | **`AnyClinicRole`** may dictate | The clinical-record charter is « record yes, erase no » (`AuthorizationPolicies.AdminOrDoctor`'s own warning; `ClinicalRecordAccessTests` fails otherwise). The v3/v5 page's « doctors and admins only » was wrong |
| D3 | **No per-clinic switch** in v1 | Nothing leaves the server and only the dentist's own voice is recorded. Availability is install config (`Dictation:WorkerUrl`). A `Clinic.DictationEnabled` flag is a later, additive column |
| D4 | **Hosted only** in v1. `SelfHostedLan` reports « non configuré » and the button is not rendered | Only the hosted compose file defines the worker. A Windows-service worker for the LAN install is a later packaging task |
| D5 | The draft lives on **its own row** (`SeanceDictation`) and is **never written into the fiche** by the job | `xmin` is per row: a job writing `DentalRecord.Notes` would spend the token of the fiche the dentist has open, and their next save would be refused with « modifié par quelqu'un d'autre » (the `AppointmentProgressJob` trap) |
| D6 | A dictation is marked **used only after the fiche save succeeds** | If the modal closes before saving, the draft reappears on reopen instead of being lost |
| D7 | The row is **working data, excluded from the clinic archive**, and purged after 7 days | The accepted text lives in `DentalRecord.Notes`, which is archived. The audio key is transient |
| D8 | Engine = **whisper.cpp `whisper-server`** (MIT, C++) in our own image, unless Stage 0 says otherwise | Light on CPU, no Python runtime, one model file, a `--threads` cap. Swappable behind `ISpeechTranscriber` |

---

## Stage 0: the test that picks the model (about a day, free, no product code)

The dentist who asked records **10 dictations** of real séances (her phone is fine), saying what she would type
into the notes. Run every candidate locally on this machine, **pinned to 2 threads** to mimic the worker cap:

| Candidate | Licence | Why it's in the test |
|---|---|---|
| `openai/whisper-small`, language `fr` | MIT | Plain French dictation; light |
| `openai/whisper-large-v3-turbo`, language `fr` | MIT | Best French; is it fast enough on 2 cores? |
| `TheBiggyBang/whisper-small-tunisian-derja` | Apache-2.0 | In case she dictates in a French–Tunisian mix |
| `linagora/linto-asr-ar-tn-0.1` (Vosk) | Apache-2.0 | Best commercially-usable Tunisian; a different engine |

For each recording × model, record:
- **Her grade:** usable as is / needs fixes / wrong.
- **Seconds to transcribe** on 2 threads.
- **French in Arabic script:** whether French words came out in Arabic script. The Tunisian fine-tunes were trained with the `ar` language token, and the whisper-small-tunisian card warns about this.
- **Dental terms:** tooth numbers (« trente-six » → 36), MTA, coiffage, composite.
- **Silence:** any invented sentence. Whisper's classic French one is « Sous-titres réalisés par la communauté d'Amara.org ».

**Exit:** a model where most dictations grade « usable » or « needs fixes », and a 90-second dictation finishes in
≤ 3 min on 2 threads. Record the result in `features/seance-dictation/stage0.md`. Then pick the engine:
- **A Whisper model wins:** D8 stands.
- **LinTO wins clearly:** add a Vosk-server worker and a second `ISpeechTranscriber` implementation (the seam below already allows it).

---

## Files to create

### Domain
- `api/ClinicManagement.Domain/Entities/SeanceDictation.cs`: the aggregate (see *Key signatures*). `ClinicId` + `PatientId`, so it is tenant-filtered and auditable.
- `api/ClinicManagement.Domain/Enums/DictationStatus.cs`: `Queued = 0, Transcribing = 1, Ready = 2, Used = 3, Discarded = 4, Failed = 5`. Persisted through `HasConversion<int>()`: **append, never insert**.
- `api/ClinicManagement.Domain/Repositories/ISeanceDictationRepository.cs`

### Application, `Features/Dictations/`
The folder name fixes the realtime key: **`dictations`**.
- `Commands/CreateDictationCommand.cs`: validate and store the audio, create a `Queued` row, return its DTO.
- `Commands/MarkDictationUsedCommand.cs`: `Ready → Used`. Called by the browser **after** the fiche save succeeds (D6).
- `Commands/DiscardDictationCommand.cs`: `Ready|Failed → Discarded`.
- `Queries/GetPatientDictationsQuery.cs`: the patient's `Queued|Transcribing|Ready|Failed` rows from the last 7 days, newest first, `.ThenBy(Id)`.
- `Queries/GetDictationAvailabilityQuery.cs`: `{ available, reason }`, where reason is `not-configured` or `worker-unreachable`. LEARNINGS § « Distinguish "not configured" from "network unavailable" ».
- `DictationRules.cs`: `MaxSeconds = 180`, `PendingWindowDays = 7`, `MaxAttempts = 3`, `StuckAfter` thresholds.
- `DictationText.cs` (pure): normalises the worker's text into note lines:
  - trim and collapse whitespace;
  - one line per sentence;
  - drop a short, closed list of known Whisper silence phrases.
  - ⚠️ No clinical rewriting. It must never invent or reorder content.
- `DictationRefusals.cs`: each French sentence beside its code (`SubscriptionRefusals`' shape). Codes:
  - `dictation_unavailable`, `dictation_too_long`, `dictation_bad_audio`
  - `dictation_nothing_heard`, `dictation_worker_failed`, `dictation_not_found`
- `DTOs/SeanceDictationDto.cs`: `Id, Status, CreatedAt, DurationSeconds, Lines (string[] | null), FailureCode, Version`.
- `Common/Interfaces/ISpeechTranscriber.cs` + `IDictationAvailability.cs` (see *Key signatures*).

### Infrastructure
- `Persistence/Configurations/SeanceDictationConfiguration.cs`:
  - index `(ClinicId, PatientId, Status, CreatedAt)`;
  - `Text` as `text`;
  - `AudioStorageKey` nullable;
  - FK to `Patient` with **cascade**, because a dictation is working data and must not block deleting a patient.
- `Repositories/SeanceDictationRepository.cs`
- `Services/Speech/WhisperServerTranscriber.cs`:
  - typed `HttpClient` to `Dictation:WorkerUrl`, 5-minute timeout;
  - multipart `POST /inference` (`file`, `language`, `response_format=json`, `temperature=0`) → `{ text }`;
  - throws `SpeechWorkerException` on a transport error or non-2xx.
- `Services/Speech/DictationAvailability.cs`: `IsConfigured` reads config only. `ProbeAsync` is a cached `GET /` with a 2 s timeout.
- `Migrations/<ts>_AddSeanceDictations.cs`: ⚠️ delete the scaffolded `AddColumn<uint>("xmin")` lines.

### API
- `Controllers/DictationsController.cs`, class-level `[Authorize(Policy = AnyClinicRole)]`:
  - `POST api/patients/{patientId}/dictations` (multipart: `audio`, `durationSeconds`), `[RequestSizeLimit]` from the door's cap. On success, **the controller enqueues** the job (`MedicalDocumentsController`'s `PdfGenerationJob` precedent keeps Hangfire out of Application).
  - `GET api/patients/{patientId}/dictations`
  - `POST api/dictations/{id}/used`
  - `POST api/dictations/{id}/discard`
  - `GET api/dictations/availability`
- `BackgroundJobs/DictationTranscriptionJob.cs`: `[Queue("dictation")]`, `[AutomaticRetry(Attempts = 0)]`. Retries are ours (`AttemptCount`), so they are testable without Hangfire internals.
- `BackgroundJobs/DictationSweepJob.cs`, recurring every 5 min, `UseSystemWide("dictation sweep")`:
  - re-enqueue a `Queued` row older than 2 min (the enqueue after commit was lost);
  - re-enqueue a `Transcribing` row older than 10 min (the worker died mid-job);
  - mark `Failed` past `MaxAttempts`;
  - purge rows past 7 days: delete the blob, clear the text.

### Web
- `web/lib/api/dictations.ts`: create (multipart), list for a patient, `markUsed`, `discard`, `availability`. All go through `client.ts`, so a dropped connection is `ApiError(status: 0)`.
- `web/lib/hooks/use-dictation-recorder.ts`: the `MediaRecorder` lifecycle.
  - Format: `MediaRecorder.isTypeSupported` picks `audio/webm;codecs=opus`, falling back to `audio/mp4` (Safari and iOS WKWebView).
  - Limits: auto-stop at `MaxSeconds`, which the server serves rather than the client restating it. An elapsed timer.
  - Typed errors: permission denied, no device, unsupported.
- `web/components/record/seance-dictation.tsx`:
  - **Button:** « Dicter », a 44 px target on a coarse pointer.
  - **Recording bar:** red dot, `m:ss`, « Terminer », « Annuler ».
  - **Pending row:** « Transcription en cours… ».
  - **Draft card** (`Brouillon` · `À vérifier`): read-only lines, plus « Modifier » (inline textarea), « Ignorer » and « Ajouter aux notes ».
  - **Refusals:** a French sentence per code.
- `features/seance-dictation/notes.md` (after ship) and Playwright specs (see *Test strategy*).

### Deploy
- `deploy/speech/Dockerfile`: whisper.cpp at a **pinned tag**, built with `whisper-server` and **ffmpeg** (`--convert`, because browsers send webm/opus or mp4/aac and whisper.cpp reads 16 kHz WAV). Built **on the CI runner** and pushed to GHCR like `api`/`web`/`console`, never on the VPS (deploy/README « Why the build does not happen on the server »).
- `deploy/speech/fetch-model.sh`: downloads the Stage 0 model into the `speech_models` volume and checks a **pinned SHA-256**. Run once per server by the operator.

---

## Files to modify

| File | Change |
|---|---|
| `api/.../Middleware/SecurityHeadersMiddleware.cs:133-140` | `microphone=()` → `microphone=(self)`; rewrite the comment, which says the product has no microphone surface |
| `deploy/Caddyfile:133` (app site) | same change. ⚠️ **`:221` (console) and `console/next.config.ts` stay `microphone=()`**, since the console has no reason to hear anything |
| `api/.../Common/Files/FileTypeCatalog.cs` + `FileUploadProfile` | three audio entries with signatures, all accepted **only** by a new `Dictation` door capped at 5 MB, so the patient drawer does not start accepting audio: WebM (EBML `1A 45 DF A3`), Ogg (`OggS`), MP4 audio (`ftyp` at offset 4) |
| `api/.../Features/Meta/Queries/GetUploadPolicyQuery.cs` | serve the `dictation` profile if the door table is enumerated there; check its name map |
| `api/.../Persistence/ApplicationDbContext.cs` | `DbSet<SeanceDictation>` |
| `api/.../Persistence/ClinicArchiveScope.cs:67` | add `SeanceDictation` to `Excluded` with its reason (D7). Otherwise `ClinicArchiveScopeTests` fails on `AudioStorageKey` |
| `api/.../Infrastructure/Extensions.cs` | register the repository, `ISpeechTranscriber` (typed client), `IDictationAvailability` |
| `api/ClinicManagement.API/Program.cs:623-625` | a **second** `AddHangfireServer(o => { o.ServerName = "dictation"; o.Queues = ["dictation"]; o.WorkerCount = 1; })`; the existing server keeps the `default` queue. Register `DictationSweepJob` beside the other recurring jobs (`:1166-1322`), gated on `IDictationAvailability.IsConfigured` |
| `web/lib/realtime/clinic-hub.ts:15-47` | declare `dictations` (`RealtimeResourceResolverTests` compares both directions) |
| `web/components/patient-record-modal.tsx:2617-2700` | mount `<SeanceDictation>` in « Notes de séance »; the section opens itself when a draft exists (the rule at `:732`); after a successful save, call `markUsed` for the dictations inserted in this session (D6). The save payload does **not** change, so `fiche-merge.ts` / N49 is unaffected |
| `desktop/.../MainWindow.xaml.cs:172-179` | handle `CoreWebView2.PermissionRequested`: **Allow** `Microphone` only when the request's origin is the configured clinic `BaseUrl`; **Deny** every other kind and origin explicitly |
| `mobile/android/.../AndroidManifest.xml` + `MainActivity.kt:382-388` | `RECORD_AUDIO`; `onPermissionRequest` grants `RESOURCE_AUDIO_CAPTURE` for the app's own origin after the runtime permission, denies everything else |
| `mobile/ios/.../Info.plist:44-48` + `ShellViewController.swift:380-397` | `NSMicrophoneUsageDescription` (French); `requestMediaCapturePermissionFor` → `.grant` for `.microphone` on the app origin, else `.deny`. ⚠️ Never compiled here, so `ios-shell.yml` is its first compiler |
| `deploy/docker-compose.hosted.yml` | the `speech` service (below); `Dictation__WorkerUrl: http://speech:8080` on `api` |
| `.github/workflows/deploy-hosted.yml` | build and push the `speech` image with the other three |
| `deploy/README.md` | « Dictée de séance »: the service, the model fetch, the CPU cap, what « non configuré » means |
| `CLAUDE.md` (root) + `api/ClinicManagement.Infrastructure/CLAUDE.md` « AI — removed » | ⚠️ « No code in this product reaches an inference endpoint » stops being true. Restate it: **no outside inference; one internal speech worker, on our own server, that no request leaves the deployment to reach** |

### The worker service (compose sketch, not final YAML)

```
speech:
  image: ghcr.io/<owner>/clinic-speech:<tag>
  command: whisper-server --model /models/<stage0-model>.bin --threads 2 --convert --host 0.0.0.0 --port 8080
  cpus: "2"            # the cap that keeps the agenda fast
  mem_limit: 2g
  volumes: [speech_models:/models:ro]
  networks: [internal] # no published port; not on any egress allow-list
  healthcheck: GET /
```

---

## Key signatures

```csharp
// Domain
public sealed class SeanceDictation : AggregateRoot<Guid>   // match the base the other clinical entities use
{
    public Guid ClinicId { get; private set; }
    public Guid PatientId { get; private set; }
    public DictationStatus Status { get; private set; }
    public string? AudioStorageKey { get; private set; }   // null once written out or failed
    public string AudioContentType { get; private set; }
    public int DurationSeconds { get; private set; }
    public string? Text { get; private set; }              // normalised lines joined by '\n'; cleared by purge
    public string? FailureCode { get; private set; }
    public int AttemptCount { get; private set; }
    public DateTime CreatedAt { get; private set; }

    public static SeanceDictation Create(Guid clinicId, Guid patientId, string audioKey, string contentType, int durationSeconds);
    public void StartAttempt();                 // Queued|Transcribing → Transcribing, AttemptCount++
    public void Complete(string normalisedText); // → Ready, AudioStorageKey = null
    public void Fail(string code);               // → Failed, AudioStorageKey = null
    public void MarkUsed();                      // Ready → Used (idempotent on Used)
    public void Discard();                       // Ready|Failed → Discarded
    public void Purge();                         // Text = null, AudioStorageKey = null
}

// Application
public interface ISpeechTranscriber
{
    /// Throws SpeechWorkerException when the worker is unreachable or answers non-2xx.
    Task<string> TranscribeAsync(Stream audio, string contentType, CancellationToken ct);
}
public interface IDictationAvailability
{
    bool IsConfigured { get; }
    Task<bool> IsReachableAsync(CancellationToken ct);   // cached a few seconds
}
public sealed record CreateDictationCommand(Guid PatientId, Stream Audio, string FileName,
    string ContentType, long Length, int DurationSeconds) : IRequest<Result<SeanceDictationDto>>;
```

### Job flow: `DictationTranscriptionJob.RunAsync(Guid dictationId)`

1. `RunAs(nameof(DictationTranscriptionJob))`. Look up the owning clinic, then `UseClinic(id)` (`PdfGenerationJob:42-54`).
2. Load the row. If it is not `Queued` or `Transcribing`, return: the job is idempotent, so a sweep re-enqueue is harmless.
3. `StartAttempt()`, then save.
4. Download the audio and call `ISpeechTranscriber`.
5. On success:
   - `DictationText.Normalize`;
   - empty → `Fail(dictation_nothing_heard)`, otherwise `Complete(text)`;
   - save;
   - delete the blob (best-effort, after the save);
   - `IRealtimeNotifier.NotifyEntityChangedAsync(clinicId, "dictations")`.
6. On `SpeechWorkerException`:
   - below `MaxAttempts`: put it back to `Queued` and save; the sweep re-enqueues it;
   - at the limit: `Fail(dictation_worker_failed)`, then notify.
7. ⚠️ Every catch that returns or saves carries `when (ex is not ConflictException)`.

---

## Wiring

- **DI:** `AddInfrastructure` registers `ISeanceDictationRepository`, `IDictationAvailability`, and `AddHttpClient<ISpeechTranscriber, WhisperServerTranscriber>`. When `Dictation:WorkerUrl` is absent, the transcriber is still registered but `IsConfigured == false`. Every entry point checks that first and refuses with `dictation_unavailable`, so no request ever reaches a client with no base address.
- **Hangfire:** a dedicated `dictation` queue with **one** worker keeps transcriptions serial. Together with the container's `cpus: 2`, a queue of dictations at closing time is a wait for the dentist, never a slow agenda for everyone else.
- **No `DeploymentProfile` capability:** whether a worker exists is operator configuration, not a property of the deployment kind (`IOsPushAvailability`'s split, for the same reason).
- **Residency:** the worker is on the internal compose network, so nothing new reaches `DataResidencyAssurance`'s egress list.
- **Subscription:** creating a dictation is a write, so `SubscriptionGateMiddleware` refuses it on an expired cabinet. No exemption: `SubscriptionExemptionCoverageTests` classifies the new actions as gated.

---

## Blast radius (written before the first edit, per `regression-safety.md` § 1)

| # | Touching | Other consumers | Verdict |
|---|---|---|---|
| 1 | `PermissionsPolicy` constant + Caddy app site | every API response; the app pages behind Caddy | must change: both in one commit; console stays `()` |
| 2 | `FileTypeCatalog` / `FileUploadProfile` | patient drawer, cachet/logo, medical-document PDF, CSV doors; `FileTypeCatalogTests`; `GetUploadPolicyQuery` | unaffected: audio entries are accepted by the new door only. Must re-test: the drawer's `accept` still has no audio |
| 3 | `Program.cs` Hangfire servers | `PdfGenerationJob`, `NotificationJob` and every recurring job on `default` | must re-test: they still run on the first server |
| 4 | `clinic-hub.ts` key set | `RealtimeResourceResolverTests` | must change (mirrored set) |
| 5 | `ClinicArchiveScope.Excluded` | archive, restore, `ClinicArchiveScopeTests`, `ClinicPurgePlanTests` | must change: exclusion with reason; purge still removes the rows (derived from the EF model) and the blobs (`DeleteByClinicAsync` prefix) |
| 6 | New entity with `PatientId` | `ClinicalRecordAuditCoverageTests`, `TenantScopeFilterTests`, `ConcurrencyConflictTests`, patient deletion (`PatientRepository.cs:416-432` hand-list) | must change: auditable; cascade on patient delete, so it is **not** added to the blocking list |
| 7 | `patient-record-modal.tsx` | the fiche save (unchanged payload), N49, the `focusNotes` deep link | must re-test: create and edit fiche, notes strip pencil, 409 « Recharger » path |
| 8 | Desktop `PermissionRequested` | `ExternalNavigation` (tel:, downloads), the failed-navigation panel | must re-test: a tel: link and a download still behave |
| 9 | Android/iOS WebView permission hooks | file chooser (`onShowFileChooser`), camera intent | must re-test: the file upload still opens |
| 10 | Root `CLAUDE.md` « no AI subsystem » | every future session's assumption | must change: restated, not deleted |
| 11 | Migration | `verify-schema` | must re-test: run before and after, diff; no `xmin` column |

---

## Potential pitfalls

- **Safari and iOS record `audio/mp4`, never webm.** The door must accept the `ftyp` signature and the worker image must carry ffmpeg (`--convert`), or every iPhone and iPad dictation fails at the worker with a bland 500.
- **`MediaRecorder` in the Windows app** needs the `PermissionRequested` allow. WebView2's default *prompt* would also work, but an explicit origin check is the only way to deny camera, screen and microphone requests from any page other than the clinic's.
- **Whisper invents text on silence.** French models emit stock subtitle credits. Trim leading and trailing silence (ffmpeg `silenceremove` in the image, or whisper.cpp's VAD if the pinned version has it on the server) and drop the closed list in `DictationText`. The dentist validates anyway; that is a backstop, not the fix.
- **The Tunisian fine-tunes expect `language=ar`.** For French dictation that can produce Arabic-script French. `Dictation:Language` is configuration and Stage 0 sets it.
- **The enqueue happens after the commit, in the controller.** If it is lost (process killed between the two), the row sits `Queued`. The sweep's 2-minute re-enqueue is the recovery, so do not drop it as « belt and braces ».
- **Never return the audio.** There is no download endpoint, so `PatientFileAccessCoverageTests`' read-ledger obligation never arises. Adding one later would need `PatientRecordAccessLedger`.
- **Logs:** `LogTemplateCoverageTests` bans patient-identifying placeholders. Log the dictation id and status, never the text.
- **`DentalRecord.Notes` is a list.** « Ajouter aux notes » appends one entry per line, never one long string, or the notes strip shows a wall of text on one dated line.
- **Do not touch the fiche commands.** Marking used after the save is a separate call (D6), precisely so neither replace-whole-list fiche command gains a field.
- **A 409 on `markUsed` is noise.** Send no version: the job never writes a row after `Ready`, so there is nothing to protect.
- **Queue position is not promised.** The pending row says « Transcription en cours… », never « prête dans 2 min ». Stating a wait would be the « state the next step as a fact » trap.

---

## Test strategy

### Unit (`api/ClinicManagement.UnitTests`, unfiltered suite as the gate)
- **Domain:**
  - every legal transition, and every illegal one throwing (`Used → Ready`, `Discarded → Used`);
  - `Complete` and `Fail` clear `AudioStorageKey`;
  - `Purge` clears both.
- **`CreateDictationCommand`:**
  - tenant check on the patient;
  - `dictation_unavailable` when not configured;
  - `dictation_too_long` when `DurationSeconds > MaxSeconds`;
  - the validator refuses a PNG renamed `.webm`;
  - `UploadAsync` gets the clinic id;
  - the blob is deleted when the save fails (store-blob-then-persist rule).
- **`DictationTranscriptionJob`** (mocks: repo, `IFileStorage`, `ISpeechTranscriber`, `IRealtimeNotifier`, `IAuditActorProvider`, `ITenantScope`):
  - `Queued → Ready` with the blob deleted and `dictations` notified;
  - `RunAs` and `UseClinic` called before any read;
  - empty text → `Failed(nothing_heard)`;
  - the worker throws → back to `Queued` with `AttemptCount + 1`; the third attempt → `Failed(worker_failed)`;
  - a `Used` row → no-op.
- **`DictationSweepJob`:** each of the four sweep rules, and system-wide scope declared.
- **`DictationText.Normalize`:** sentence split, whitespace, the silence-phrase list, and that it never reorders.
- **Guards expected to trip and be satisfied, not exempted:**
  - realtime keys; audit coverage; archive scope; purge plan;
  - tenant filter; concurrency token; controller authorization + `ClinicalRecordAccessTests` (`AnyClinicRole`);
  - subscription exemptions; storage-key clinic id; log templates; `SystemWideCallerCoverageTests`.

### Browser (`e2e/`, per `verification.md` § 4b, since the draft → notes → save chain lives in `.tsx`)
- Chrome with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<fixture.wav>`.
- In CI, a **stub worker** container answering a fixed French sentence, so no model is downloaded.
- New rows in `features/e2e-hot-paths/scenarios.md` (`check-coverage.mjs` holds them):
  - DICT-1: dicter → draft appears → « Ajouter aux notes » → Enregistrer → the notes contain the lines, and the dictation is `Used`.
  - DICT-2: « Ignorer » → `Discarded` → the draft does not reappear.
  - DICT-3: close the modal without saving → reopen → the draft is still there (D6).
  - DICT-4: worker stopped → the French refusal is shown, no spinner forever.
  - DICT-5: an existing fiche edited while a dictation transcribes → its save is **not** refused (D5).
- **Gate:** `npm run check:responsive` + `npx tsc --noEmit` + `npm run build`, then an eye pass at 320/390/820/1180/1440 px with a coarse pointer emulated, and at 730 px of height (the owner's laptop).

### Schema
- `dotnet run -- verify-schema` before and after the migration; diff the two.

### Manual, once, on a real device each
- Windows app, Android shell, an iPhone (Safari), and the iOS shell once `ios-shell.yml` compiles it.
- In each: grant, deny, then re-grant the microphone.
