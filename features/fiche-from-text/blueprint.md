# Blueprint: « Remplir la fiche » from typed or dictated text (option C: reader + AI)

Status: **Part 1 built** (2026-12-03, local branch, not pushed): reader, corpus of 114 sentences, endpoint,
tests, and the « Remplir la fiche » box in the fiche. Parts 2–3 next. Options page:
https://claude.ai/artifact/5DjyjwvRpV8td5aBF1ZHYh

## Summary

- The doctor types (or dictates, in French) one text. The **reader** fills the fiche at once, using the clinic's
  own act list, drug list and the tooth numbers.
- Whatever the reader leaves unread goes to a **free open model on our own server**. The model only **rewrites**
  it into plain dental wording. The reader then reads that rewrite under the same rules, and a check holds it
  against the doctor's original words.
- What survives comes back as **suggestions**: one tap adds each. Nothing saves until « Enregistrer ».
- Why this shape: the reader is the **one** owner of matching and checking. The model never names an id and never
  writes a field, so the worst it can do is propose a row the doctor declines.

## Her decisions (2026-12-03)

| Decision | Her words |
|---|---|
| Option C, reader + AI | « it's humans we're talking about, i think c reader + ai is needed » |
| Free, self-hosted model (Hugging Face), no subscription, no money spent | original ask |
| French dictation only; darija dropped | « we do not care about darija anymore, dictate in french » |
| Typing and dictation both fill the fiche | original ask |

## Decisions made here (reversible)

| Decision | Why |
|---|---|
| The reader is C# on the server, not TS in the browser | `web/` has no test runner. A sentence corpus needs xUnit. It is one owner, and it runs on LAN installs too. |
| The model returns **text**, never ids or fields | The reader stays the single gate. An invented catalogue id or field is impossible by construction. |
| AI results are suggestions (« Ajouter », « Tout ajouter »), never auto-filled | They arrive seconds later; auto-fill would move the fiche under the doctor's hands, and the riskier half deserves a tap. |
| Money is not read: Payé by hand; prices from the catalogue or the RDV's agreed price | A misheard 15/50 would reach la caisse. |
| Drugs only from the clinic's list; an unknown drug goes to the notes | An ordonnance is a legal paper. |
| Plans (« revoir », « prochaine séance », « à prévoir », « dans 2 semaines ») go to the notes, never become an act | An act on a fiche is a claim of work done today, and money. |
| A tie between two acts goes to the notes | No guess where a guess bills. |
| The AI call is synchronous, with a timeout and one call at a time | No Hangfire job, no table, no migration. Rewriting a few fragments is seconds, not the minutes Whisper needs. |
| The model is chosen by measurement on her ~30 sentences | Candidates (all free): **Qwen3-4B-Instruct-2507** (Apache-2.0, default), Qwen3-1.7B (Apache-2.0, faster), Phi-4-mini-instruct (MIT). |
| The AI exists on hosted cabinets only; LAN installs get the reader alone | A clinic PC cannot carry a 3 GB model beside PostgreSQL. |
| Voice: Whisper small first, Parakeet v3 timed later | Whisper is built; Parakeet is a speed bet to measure, not to assume. |

## Delivery: three parts, each shippable alone

| Part | What | Where it runs |
|---|---|---|
| 1 | Reader + « Remplir la fiche » box (typing) | every deployment |
| 2 | AI for the rest: model worker + suggestions panel | hosted only, off by default |
| 3 | Voice: `feature/seance-dictation` rebased; its text feeds the same box | hosted only, off by default |

---

## Part 1: the reader

### Files to create (API)

| File | Purpose |
|---|---|
| `api/ClinicManagement.Application/Features/Patients/FicheReading/FicheTextReader.cs` | Pure, deterministic reader. No I/O, no clock: the séance's day is an input. |
| `.../FicheReading/FicheTextReading.cs` | The vocabulary records and the result records. Named `FicheTextReading`, not `FicheReading`, which is the namespace. |
| `.../FicheReading/FicheVocabularyIndex.cs` | The clinic's active acts and drugs, folded (lower case, no accents) and indexed by word. |
| `.../FicheReading/FicheText.cs` | Folding and tokens (« trente-six » → 36, « 1/2 », « 2x/j »). |
| `.../FicheReading/FicheTextRun.cs` + `.Acts` · `.Drugs` · `.Examens` · `.Dates` | One reading pass, split by field. |
| `.../FicheReading/FicheLexicon.cs` | Built-in French dental words (see § Lexicon). |
| `.../FicheReading/ToothTextParser.cs` | Teeth and faces from text. |
| `.../FicheReading/PosologyParser.cs` | « 2 fois par jour », « 2x/j », « matin et soir », « pendant 7 jours », « 7j », « 1 mois ». |
| `.../FicheReading/FicheReadingRefusals.cs` | `fiche_text_empty`, `fiche_text_too_long` (cap: 2 000 characters), `fiche_day_invalid`. |
| `.../Queries/ReadFicheTextQuery.cs` | Loads the vocabularies, runs the reader. Never logs. |
| `api/ClinicManagement.Application/DTOs/FicheReadingDto.cs` | Wire shape: `FicheReadingDto`, `FicheReadActDto`, `FicheReadPrescriptionLineDto` (the web `PrescriptionLine`'s field names). |

Place everything under `Features/Patients/`, never a new `Features/<Area>` folder: a new area emits a realtime
key that `clinic-hub.ts` must declare (`RealtimeResourceResolverTests`), and queries broadcast nothing anyway.

### Files to modify (API)

- `api/ClinicManagement.API/Controllers/DentalRecordsController.cs`: `[HttpPost("read-text")]`, body
  `{ text, day }` (`day` = the fiche's date, « YYYY-MM-DD »; absent = the cabinet's today; malformed = refused,
  never replaced by today). It inherits the class policy `AnyClinicRole`, the same audience as `[HttpPost]` create.
  `[AllowedInDemo]` (it persists nothing), `[RequestSizeLimit(64 KB)]`. **Not** `[AllowsWithoutSubscription]`:
  it fills a fiche an expired cabinet cannot save (`PreviewFicheOrdonnance`'s reasoning).
- `DemoExemptionCoverageTests` (`DentalRecords.ReadText` reviewed) and `ClinicalRecordAccessTests` (classified
  `AnyClinicRole`): both guards failed on the new action until it was listed.

### How the reader reads

1. **Normalise**: lower case, accents removed (`FormD`), punctuation kept as clause boundaries, « trente-six » → 36.
2. **Clauses**: split on `.` `;` `,` `+` newlines and « et » between two act mentions.
3. **Per clause, find**, in this order:
   - **plan markers** → the whole clause goes to the notes, verbatim;
   - **important markers** (« important », « allergie », « attention ») → important notes;
   - **examen verbs** (« prescrire », « demander », « faire faire ») + an examen word → examens;
   - **drugs**: brand or DCI from the clinic's list (fuzzy), then posology from the same clause;
   - **acts**: the clinic's act names (token overlap) plus lexicon synonyms (fuzzy, distance ≤ 1 for words of 5+
     letters, ≤ 2 for 8+); best score wins, and a tie means no act;
   - **teeth and faces** attach to the act of their clause. If the clause starts with a tooth, teeth precede their
     act (« 36 compo »); otherwise they follow it (« compo 36 »).
   - **modifiers** on the clause's act: « à continuer », « non terminé » → `IsUnfinished`; « pontique 15 » →
     pontic teeth.
   - **dates**: a date equal to the séance's day is a heading and is skipped; any other date makes its clause a
     note (« contrôle le 15/12 » is the next visit, « extraction 48 le 10/11 » is history). A year left out is
     the one closest to the séance.
   - **warnings**: a drug beside « allergie », « contre-indiqué », « sous … », « arrêter » is never a line.
   - **money**: « payé 50 », « reste 30 » are notes, never a figure (« extraction 46 réglé »: 46 stays a tooth).
4. **Leftovers**: every clause, or part of one, that produced nothing goes to `Notes` verbatim, and also to
   `Unread` (the subset the AI may try). Plans, money and important notes are never `Unread`. No note twice.

### Teeth (`ToothTextParser`)

- Numbers 11–48 and 51–85 that pass `FdiTooth.IsValid`; lists (« 14 15 16 », « 14, 15 et 16 »).
- Ranges (« 14 à 16 », « 14-16 », « de 13 à 23 »), in **arch order**: crossing the midline goes 13 · 12 · 11 · 21 · 22 · 23.
- Names: « incisive centrale / latérale », « canine », « première / deuxième prémolaire », « première / deuxième /
  troisième molaire », « dent de sagesse », with « en haut / en bas / supérieure / inférieure / maxillaire /
  mandibulaire » and « à droite / à gauche ». A name with no side or no arch gives **no** tooth.
- Not a tooth: a number followed by a unit (mg, g, ml, cp, fois, j, jours, semaines, mois, ans, dt, dinars, %, h)
  or preceded by a money word (« payé », « prix », « reste », « avance »).
- Faces: `M O D V L P` and « mésiale, occlusale, distale, vestibulaire, linguale, palatine ».

### Lexicon (`FicheLexicon`)

- **Act synonyms name the WORDS of an act, never an act**: « compo, composite, amalgame » → the word
  « obturation », « enlevé, arraché, avulsion » → « extraction », « dévit, pulpectomie, endo » → « canal
  dévitalisation endodontique »; whichever act of
  this clinic carries that word is the one meant. So a renamed seeded act keeps matching as long as its name
  keeps the word. (The category / resulting-condition key planned here was not needed and was dropped:
  `VocabularyAct` is `(Id, Name)`.)
- A clinic's **own** act names always match directly, so a custom act needs no lexicon entry.
- Plan, important, unfinished and examen-verb markers, and the posology vocabulary.

### Web (Part 1)

| File | Change |
|---|---|
| `web/lib/api/fiche-reading.ts` (new) | `ficheReadingApi.read(patientId, text, day)`: `day` is the fiche's own date, so dated work is judged against the séance and not against today |
| `web/components/record/fiche-quick-entry.tsx` (new) | Textarea « Écrire ou dicter la séance » + « Remplir la fiche ». Full width at 320 px, 44 px targets on a coarse pointer, no helper text. The box clears after a fill, so a second press cannot double the acts. |
| `web/components/record/apply-fiche-reading.ts` (new) | **The one owner** of how a reading enters the fiche (rules below). Returns the snapshot used by « Annuler ». |
| `web/components/patient-record-modal.tsx` | Mount `<FicheQuickEntry>` at the top of the body, above the acts. Pass the booked acts, `dispatch` and the note / prescription setters. |

**Rules in `applyFicheReading`** (as built), all through the reducer so every fiche rule keeps applying:

- **Read acts are grouped first**: two mentions of one act that share a tooth, or where either names none, are
  one act. Merged until stable, so each group either fills a card that existed before the fill or creates
  exactly one (the reducer assigns the keys, so a card made earlier in the same fill cannot be found again).
- **An act already on the fiche** (same `procedureTypeId`: a card sharing a tooth, else one with no teeth yet,
  typically booked on the RDV) gets the details: `focusAct`, then **`addReadDetails`**, a new additive action
  (teeth through `withTeeth`, faces, « non terminé », pontiques on a bridge only). It is **not** added twice,
  which would bill twice.
- **Else a booked act the doctor removed** comes back through the « Aussi prévu » chip's own path
  (`putBookedActBack`: its agreed price, or the devis act); **else** `addFromProcedure` with `agreedCost: null`
  (N14). Both focus the card they fill, so `addReadDetails` lands on it.
- An act the catalogue no longer offers: its words go to the notes.
- ⚠️ Never `patchAct` with `toothNumbers`: it skips `withTeeth` (per-tooth pricing, pontic trimming).
- **Médicaments**: append as `PrescriptionLine` (`kind: "medicament"`, `medicationId`, `dci`, `name = brand + form`,
  `dosage = strength`), skipping a `medicationId` already present. **Examens**: append as `kind: "examen"`.
  Open the section.
- **Notes / important notes**: append, dropping empty entries (the dictation branch's `setNotes` shape). Open
  the section.
- **« Annuler »**: snapshot acts, focus, notes, important notes, prescription lines and which sections were open
  before applying; « Annuler » restores them through `restoreActs` + the setters. Only the last fill can be undone
  (an older snapshot predates the fills after it).
  ⚠️ **A line in the box, not a toast** (changed while building): over the open fiche a toast cannot be pressed —
  Radix sets `pointer-events: none` on the body, the press lands on the overlay, and the overlay is outside the
  fiche. Making toasts pressable over every dialog was the alternative and was refused: on a coarse pointer the
  toasts sit bottom-centre, over the sheets' sticky « Enregistrer », which they then block for their lifetime.
  The line is withdrawn at the first press, key or typing outside the box, and when the fiche's server copy
  changes, because its snapshot would otherwise revert that work too.
- A devis-carried act (`billedOnPlan`) keeps its 0, and `markAddToPlan` applies as it does to a hand-picked act,
  because both go through the same actions.

---

## Part 2: AI for the rest

### API

| File | Purpose |
|---|---|
| `Application/Common/Interfaces/IFicheTextRewriter.cs` (new) | `Task<FicheRewrite> RewriteAsync(IReadOnlyList<string> fragments, FicheRewriteHints hints, CancellationToken ct)` |
| `Application/Common/Interfaces/IFicheAiAvailability.cs` (new) | `bool IsConfigured`, `Task<bool> IsReachableAsync(ct)` |
| `Features/Patients/Queries/SuggestFromFicheTextQuery.cs` (new) | Rewrite → read each rewrite → check → suggestions. Caps: ≤ 10 fragments, ≤ 300 characters each. |
| `Features/Patients/FicheReading/FicheSuggestionCheck.cs` (new) | **The gate on model output** (below). |
| `Infrastructure/Services/FicheAi/LlamaServerFicheRewriter.cs` (new) | `POST {WorkerUrl}/v1/chat/completions` on llama.cpp's `llama-server`: temperature 0, JSON-schema output `{ fragments: [{ index, text }] }`, `cache_prompt: true`, `max_tokens` 256, timeout. One call at a time: a process-wide `SemaphoreSlim(1)`, waited at most `QueueWaitSeconds`, else `fiche_ai_busy`. |
| `Infrastructure/Services/FicheAi/FicheAiConfig.cs` (new) | `FicheAi:WorkerUrl` (empty = off), `FicheAi:TimeoutSeconds` (45), `FicheAi:QueueWaitSeconds` (10) |
| `Infrastructure/Services/FicheAi/FicheAiAvailability.cs` (new) | `GET {WorkerUrl}/health`, 3 s timeout, cached 15 s (the `DictationAvailability` shape) |
| `Infrastructure/Extensions.cs` | `AddHttpClient("fiche-ai").ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler())`: deliberately **not** behind `PublicEgressGuard`, which refuses the private compose address (dictation commit `5f4d7240` is the precedent). |
| `DentalRecordsController.cs` | `[HttpPost("suggest")]` |
| `FicheReadingDto` | gains `aiAvailable`, so the browser knows whether to ask, with no extra probe endpoint |

Refusal codes `fiche_ai_unavailable`, `fiche_ai_busy`, `fiche_ai_failed`: the browser branches on them only to stay
quiet. The text is already in the notes, so nothing is lost.

**What the model receives**: a fixed French instruction (« réécris chaque fragment en mots dentaires simples, avec
les numéros de dents écrits ; n'ajoute rien qui n'est pas dit »), the clinic's act names and drug names, and the
unread fragments. **Never** the patient's name, record or history.

### `FicheSuggestionCheck`: what the model may not add

| Model output | Kept when |
|---|---|
| A tooth | it is written in the original fragment, **or** `ToothTextParser` derives it from a tooth phrase there |
| Faces | written in the original |
| A drug | its brand or DCI is also named in the original (fuzzy) |
| Posology numbers | they appear in the original |
| An act | always proposed: mapping words to an act **is** the model's job. Shown as a suggestion with its source words; the doctor taps it. |
| A rewrite the reader cannot read | nothing |

### Deploy

| File | Change |
|---|---|
| `deploy/fiche-ai/Dockerfile` (new) | `llama-server` from a pinned llama.cpp release, built for AVX2 (`GGML_NATIVE=OFF`), uid 1654, `--no-webui`, no prompt logging |
| `deploy/fiche-ai/fetch-model.sh` (new) | Downloads the chosen Q4_K_M GGUF from Hugging Face, checks a pinned SHA-256; the model stays out of git, the image and the deploy tar |
| `deploy/docker-compose.hosted.yml` | Service `fiche-ai`, `profiles: [fiche-ai]`, internal network only, `cpus: ${FICHE_AI_CPUS:-2}`, `mem_limit: ${FICHE_AI_MEMORY:-4g}`, model mounted read-only; api env `FicheAi__WorkerUrl: ${FICHE_AI_WORKER_URL:-}`; no `depends_on` from the api |
| `.github/workflows/deploy-hosted.yml` | Build the image where `.env` names the profile (the speech worker's pattern) |
| `deploy/README.md` | § « Remplissage IA de la fiche »: on / off, expected seconds, cores used |

Server budget (6 vCPU, 11.6 GB, measured 2026-11-03, about 1.3 GB in use): fiche-ai 2 cores / 4 GB, speech 2
cores / 1.5 GB, the rest for the API, web and PostgreSQL. Both workers are capped.

### Web

| File | Change |
|---|---|
| `fiche-reading.ts` | `.suggest(patientId, fragments)` |
| `web/components/record/fiche-ai-suggestions.tsx` (new) | One row per suggestion: what (« Extraction simple · dent 46 »), its source (« d'après : j'ai enlevé la première molaire en bas à droite »), « Ajouter ». « Tout ajouter » when there are 2 or more. While waiting: one quiet line. On busy / unavailable / failed: nothing. Accepting a row goes through `applyFicheReading` and removes its source words from the notes. |

### Docs

- Root `CLAUDE.md`: « There is no AI subsystem » becomes « One self-hosted model on the same server rewrites unread
  fiche text; nothing leaves the server ».
- `api/ClinicManagement.Infrastructure/CLAUDE.md` « AI — removed »: keep the history and add the rule.
  `FicheAi:WorkerUrl` may only name a worker on the server that already holds the record, never an outside
  endpoint, because the 2004-63 argument is unchanged. ⚠️ This does **not** settle the hosting question (the
  VPS itself is in London, outside Tunisia); it only adds no new transfer.
- `features/fiche-from-text/notes.md` when shipped.

---

## Part 3: voice

- Rebase `feature/seance-dictation` (local only, `7954b96b` + `5f4d7240`) onto `origin/main`. Re-scaffold its
  migration if the snapshot conflicts, and check it for the `xmin` trap.
- `seance-dictation.tsx`: « Ajouter aux notes » becomes « Remplir la fiche ». The transcript goes into
  `FicheQuickEntry` and runs the same read → suggest path.
- `DictationTranscriptionJob`: build the Whisper prompt from the clinic's own act and drug names (≤ 200 tokens)
  instead of the fixed `DictationConfig.DefaultPrompt`.
- Afterwards, time Parakeet v3 (NVIDIA, CC-BY-4.0, needs a credit line) on 5 of her recordings, behind the
  existing `ISpeechTranscriber` seam. Switch only if it is faster and as good.

---

## Key signatures

```csharp
public sealed record FicheVocabulary(IReadOnlyList<VocabularyAct> Acts, IReadOnlyList<VocabularyDrug> Drugs);
public sealed record VocabularyAct(Guid Id, string Name);
public sealed record VocabularyDrug(Guid Id, string BrandName, string Form, string Strength, IReadOnlyList<string> Dcis);

public static class FicheTextReader
{
    public const int MaxLength = 2000;
    public static FicheTextReading Read(string text, FicheVocabulary vocabulary, DateOnly seanceDay);
}

public sealed record FicheTextReading(
    IReadOnlyList<ReadAct> Acts,
    IReadOnlyList<ReadPrescriptionLine> Medications,
    IReadOnlyList<string> Examens,
    IReadOnlyList<string> Notes,           // everything not understood, plans included, verbatim
    IReadOnlyList<string> ImportantNotes,
    IReadOnlyList<string> Unread);         // the part of Notes the AI may try (never plans or important notes)

public sealed record ReadAct(Guid ProcedureTypeId, string ProcedureName, IReadOnlyList<int> Teeth,
    IReadOnlyList<int> PonticTeeth, string? Surfaces, bool IsUnfinished, string Evidence);

// MedicationId only when exactly one catalogue entry fits; otherwise a free-text line the doctor completes.
public sealed record ReadPrescriptionLine(Guid? MedicationId, string Name, string Dosage, string? Dose,
    string? TimesPerDay, string? Duration, string? DurationUnit, string? Route, IReadOnlyList<string>? Dci,
    string Evidence);

public class ReadFicheTextQuery : IRequest<Result<FicheReadingDto>>
{ Guid PatientId; string Text; string? Day; }   // Day = « YYYY-MM-DD », the fiche's date
public sealed record SuggestFromFicheTextQuery(Guid PatientId, IReadOnlyList<string> Fragments)
    : IRequest<Result<FicheSuggestionsDto>>;

public sealed record FicheRewriteHints(IReadOnlyList<string> ActNames, IReadOnlyList<string> DrugNames);
public sealed record FicheRewrite(IReadOnlyList<RewrittenFragment> Fragments);
public sealed record RewrittenFragment(int Index, string Text);
```

Vocabulary loading: `IProcedureTypeRepository.GetFilteredAsync(clinicId, includeInactive: false, paging: null)`
and `IMedicationCatalogRepository.GetAllAsync(includeInactive: false, paging: null)`. `paging: null` is the
first-class « read everything » case, the same as the act pickers.

```ts
export interface FicheReadingDto {
  acts: FicheReadActDto[]; medications: FicheReadPrescriptionLineDto[]; examens: string[];
  notes: string[]; importantNotes: string[]; unread: string[]
  // Part 2 adds aiAvailable: boolean
}
// FicheReadPrescriptionLineDto = PrescriptionLine's fields (kind "medicament", timesPerDay/duration "" when unsaid)
// + evidence.
export function applyFicheReading(reading: FicheReadingDto, ctx: FicheApplyContext): FicheSnapshot
```

## Wiring

- **Part 1**: no DI. `FicheTextReader` is static and pure; the query handler takes the patient, act and drug
  repositories and `ICurrentClinicResolver`.
- **Part 2**: in `Infrastructure/Extensions.cs`:
  - the `fiche-ai` named client (unguarded handler);
  - `IFicheTextRewriter` → `LlamaServerFicheRewriter` (scoped);
  - `IFicheAiAvailability` → `FicheAiAvailability` (singleton);
  - `FicheAiConfig` bound from `FicheAi`.
  
  Both are registered whether or not the worker is configured. An empty URL means `aiAvailable: false`, and
  `suggest` refuses with `fiche_ai_unavailable`.

## Potential pitfalls

- **N14**: every `addFromProcedure` dispatch must mention `agreedCost` within 8 lines.
- **Double billing**: an act booked on the RDV is already a card, and the reading must fill it, never add a second.
- **`patchAct` with `toothNumbers` skips `withTeeth`**: always focus, then `selectMany`.
- **Numbers that are not teeth**: doses, durations, ages, prices. The unit and money-word rules are the first
  corpus cases to write.
- **Arch order for ranges across the midline**: « 13 à 23 » is not 13…23 numerically.
- **A renamed seeded act** silently loses its lexicon synonyms. `FicheLexiconCoverageTests` (below) catches the
  lexicon drifting from the seed; a clinic's own renames still match by name and category.
- **A billed fiche** refuses added acts on save (`DentalRecordBilledActsUnchangedTests`). The reading may still
  add cards; the existing correction flow answers, exactly as for a hand-added act.
- **The prescription is tri-state**: the reading only edits `prescriptionLines` state, and the modal's existing
  send logic decides what goes on the wire.
- **Never log the text.** It is patient data: no `{Text}` in a log template, and no prompt logging in
  `llama-server` (no `-v`).
- **Qwen3 thinking mode**: use the *Instruct-2507* variant (non-thinking) or pass `enable_thinking: false`.
  Otherwise hundreds of reasoning tokens cost a minute.
- **Cold prompt**: the first call per clinic pre-fills the instruction and the clinic's lists. `cache_prompt`
  makes the following calls pay only for the fragments. Measure both.
- **Demo cabinet**: no `FicheAi` URL in the demo overlay, so the reader only.
- **Shared working tree**: run `git status --short` before staging; other sessions edit `patient-record-modal.tsx`
  often.

## Test strategy

**Unit (xUnit, no database), all in the unfiltered suite:**

| Class | Pins |
|---|---|
| `FicheTextReaderCorpusTests` ✅ | `FicheReaderCorpus.json`, 114 sentences (drafted; hers to correct), each with its expected reading — plus: every unread fragment is one of the notes character for character, every act and line quotes the doctor's own words, a catalogue line carries its entry word for word, reading twice gives the same fiche, no note twice. The heart of the feature. |
| `ToothTextParserTests` ✅ | lists, ranges, midline crossing, 51–85, invalid 19, units / money / dates / degrees / % excluded, tooth names with and without a side, faces, pontiques |
| `PosologyParserTests` ✅ | « 2x/j », « 3/j 7j », « 2 fois par jour », « matin et soir », « toutes les 8 h », « pendant 1 mois / une semaine », nothing said → nothing |
| `FicheLexiconCoverageTests` ✅ | every canonical synonym word and every qualifier appears in a seeded act name; every seeded act is read from its own name; every seeded drug from its brand + strength (the derived guards against drift; red-proofed) |
| `ReadFicheTextQueryTests` ✅ | another clinic's patient refused; inactive or another clinic's acts and drugs never matched; repositories asked for active entries, unpaged; `fiche_text_empty` / `fiche_text_too_long` / `fiche_day_invalid` by code, before any read; the séance's day decides dated work |
| `FicheSuggestionCheckTests` | a tooth not in the original is dropped; a drug not named is dropped; an unreadable rewrite gives nothing; an act is proposed with its source words |
| `SuggestFromFicheTextQueryTests` | with a fake rewriter: timeout → `fiche_ai_failed`, busy → `fiche_ai_busy`, unconfigured → `fiche_ai_unavailable`; never throws |
| `FicheAiEgressTests` | the `fiche-ai` client is unguarded on HostedMultiTenant while the default client stays guarded (copy of `SpeechWorkerEgressTests`) |

**Browser (e2e, new FICHE-45… rows in `features/e2e-hot-paths/scenarios.md`, under `LAYER:BROWSER`):**

- type the example sentence → « Remplir la fiche » → act cards with teeth and faces, the ordonnance line, the
  notes; save → re-open → all present;
- an act booked on the RDV gets the teeth and is not added twice; its agreed price is kept;
- « Annuler » restores the fiche exactly;
- a devis-carried act keeps « Payé sur le traitement »;
- AI: against a stub worker (a tiny HTTP stub returning fixed JSON), the suggestion appears, « Ajouter » adds it
  and removes its words from the notes; with the worker down, nothing shows and the words stay in the notes.

**Model choice (manual, not CI):** a script runs the corpus's unread fragments through the 2–3 candidates on 2
capped cores. Record the share right and the seconds (cold and warm) in `notes.md`, then pick.

**Gate:** unfiltered `dotnet test -c Release` (temp `BaseOutputPath`), `npm run check:responsive`,
`npx tsc --noEmit`, `npm run build`, `node e2e/scripts/check-coverage.mjs`, and an eye pass at
320 / 390 / 820 / 1180 / 1440 px, plus a 730 px-tall laptop.

## Owed by her

- About 30 sentences the way her doctors write or dictate a séance. I can draft them for her to correct.
- Her OK before anything is pushed (feature branch + PR, never main), and before enabling the worker on prod.
