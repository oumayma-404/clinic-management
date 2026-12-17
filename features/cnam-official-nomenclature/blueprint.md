# Blueprint — the CNAM act list, copied word for word and locked, before the CNAM screens come back

**Status:** APPROVED (option 1, owner, 2026-12-08) · **Parts A + C built** (owner: « implement all now »),
local only · Gate A read (no DCH line changed; the 2008 annex unread) · Gate B open · see [`notes.md`](notes.md)
⚠️ Owner's rule added after approval: CNAM codes are for **documents only** — never on procedure types, devis
or notes. So Part C ships **without the ceiling**.
**Visual report:** https://claude.ai/artifact/Sz8w9W5bCGoyLkKeFzjJ6Q (private to the owner)
**Withdrawal this undoes:** [`features/cnam-ui-withdrawal/notes.md`](../cnam-ui-withdrawal/notes.md), commit `191395de`

> ⚠️ **Superseded on the catalogue's source, 2026-12-09.** The owner replaced CNAM's « Liste des actes » (100
> codes) by the **STMDLP** nomenclature (144 codes, every cotation confirmed) — a PDF a practising dentist gave
> her. Gate B's cotation questions are answered by that decision; the KC acts, the 105-act transcription and
> « no cotation is seeded » below describe the 2026-12-08 state. What shipped is in [`notes.md`](notes.md).

## Summary

The 100 `DCH` codes are real (100/100 in CNAM's own list), but the catalogue behind them is not fit to print
on a legal form: 3 extraction acts name the wrong tooth group, 5 fixed-prosthesis codes are missing, 4 acts
carry lettre clé `D` instead of `KC`, 12 labels drop a rule the CNAM prints, and no act carries a cotation.
This blueprint makes `DentalActCatalogSeed` a **verbatim transcription** of the official texts, pins it to a
reviewed transcription file with a test that fails in both directions, corrects existing cabinets
field by field, and re-opens the browser surfaces **only after two gates pass** (the 2024/2025 amendments are
read, and a CNAM-contracted dentist signs the list off).

A cotation nobody has confirmed is **not seeded** — it stays `null`, which the app already renders as
« cotation manquante » and estimates as « — ». That is option 2's safety net, applied row by row.

## What was verified on 2026-12-08 (and how)

| Claim | Grade | Evidence |
|---|---|---|
| 100 codes, same set as CNAM's list | Confirmed | `sources/cnam-RBactes.pdf` pp. 33–36, read as page images |
| Accord préalable flags match CNAM's list (38 AP / 62 sans) | Confirmed | same file |
| DCH020060/070/080 are « chacune des suivantes » incisivo-canin / prémolaire / molaire | Confirmed | page 33, image; the `pdftotext` layout shifts the code column by one row — **never transcribe from extracted text** |
| Cotations of all 105 acts, lettres clés D and KC | Likely | `sources/ministere-nomenclature-juin-2006-copie.pdf` pp. 33–36 — a third-party copy, **older than 5 amendments** |
| DCH060160–200 exist (prothèse conjointe) | Likely | same copy, p. 36; absent from CNAM's 2010 list |
| Cd 30 · Cds 45 · D 3 DT since 01/01/2021 | Confirmed | `sources/cnam-convention-medecins-dentistes-2020.pdf` annex p. 22; unchanged in `sources/cnam-tarifs-dec-2022.pdf` |
| « arrêté du 3 février 2021, JORT 2021-014 » approves the convention | **Not found anywhere** | cited by `CnamConventionTariffs.Source` — remove it |
| VD is absent from the arrêté du 1er juin 2006 art. 4 | **False** | art. 4 lists CD, CDS, VD, D, RD (jurisitetunisie copy). Dropping VD was still right: no text values it |
| Prothèse amovible sans accord préalable since April 2019 | Likely | CNAM communiqué 22/04/2019 via press; CNAM's 2010 file still says AP — dentist question 2 |
| NGAP amended 26/11/2024 (JORT 2024-143) and 18/07/2025 (JORT 2025-094) | Confirmed they exist | annexes **not read** — gate A |

Source SHA-256 (the PDFs are in `sources/`):

| File | SHA-256 |
|---|---|
| `cnam-RBactes.pdf` (cnam.nat.tn/doc/upload/RBactes.pdf) | `a3e6bf0b31fb7fa3cf5a724593b81bdca11232678ced4e3372c0bfe4387a7848` |
| `ministere-nomenclature-juin-2006-copie.pdf` (fichier-pdf.fr copy) | `7f6c8b99d597f3b3215bc9c2b790b1fc3f5880a477aba5eac5c90d9a9608f7ac` |
| `cnam-convention-medecins-dentistes-2020.pdf` (cnam.nat.tn/doc/upload/NOU_CONV_MED_DENTISTE.pdf) | `ca181f865df9c453c81c15f628caf134c2c7f08fda72c7046e41ba0852c33b25` |
| `cnam-tarifs-dec-2022.pdf` (cnam.nat.tn TARIFS-v1dec_2022.pdf) | `5b402eb5dd89efefb20f9080be4464fe54bbd496074bac1857ca96a1eb5bdb0f` |

## Order of work — three parts, two gates

| Part | What | Ships | Blocked by |
|---|---|---|---|
| **A** | Transcription + seed + guard test + field-level correction + citation fixes. Server only, no UI | yes, alone | nothing |
| Gate A | Read the annexes of JORT 2024-143 and 2025-094 (and the 2007/2008/2010 amendments); record every dental line they touch | — | getting the texts (iort.gov.tn, 9anoun, a law library, the STMDLP) |
| Gate B | One CNAM-contracted dentist answers the 6 questions and signs the printed transcription; ideally one reimbursed bulletin (patient masked) | — | the owner's contact |
| **B** | Flip each row's cotation from « à confirmer » to confirmed in the transcription → the seed carries it → the correction fills it in every cabinet | yes | Gates A + B |
| **C** | The browser surfaces come back (catalogue page, BS1 editor, arrêt de travail, CNAM identity, ceiling notice) | yes | Part B |

Part A is safe to ship on its own: no screen reads the catalogue today, so it only makes the data right.

## Part A — files

### Create

- `features/cnam-official-nomenclature/sources/dch-transcription.json` — **the reviewed artifact.** One record
  per act (105), transcribed **from the page images**, never from extracted text:
  ```
  { "code": "DCH020080",
    "designation": "Extraction de plusieurs dents au cours d'une même séance : chacune des suivantes — groupe molaire",
    "section": "II", "category": "Soins chirurgicaux",
    "lettreCle": "D", "cotation": 4, "cotationStatus": "aConfirmer",
    "accordPrealable": false,
    "sourceCnam": "RBactes p.33", "sourceCotation": "Nomenclature 2006 p.33" }
  ```
  `cotationStatus` is `aConfirmer` for all 105 rows until Part B. `sourceCnam` is `null` for DCH060160–200.
  Designations carry their **parent heading** (the official layout nests « Extraction de plusieurs dents… » over
  three lines — a line alone, « Chacune des suivantes : Groupe molaire », is not an act anyone can read).
- `features/cnam-official-nomenclature/sources/README.md` — the table above (file, URL, date, SHA-256, what
  each one is the authority for), and the rule: page images, never `pdftotext`.
- `api/ClinicManagement.UnitTests/Infrastructure/Persistence/DentalActOfficialTranscriptionTests.cs` — see
  Test strategy.

### Modify

- `api/ClinicManagement.Infrastructure/Persistence/DentalActCatalogSeed.cs`
  - `ActSeed` grows `LettreCle`, `Coefficient` (`decimal?`), `Source`. **Keep** `Id`, `CodeActe`,
    `DesignationFr`, `Category`, `RequiresAccordPrealable` by name — the shipped `AddDentalCore` migration
    reads them (see Pitfalls).
  - The 100 rows become verbatim; DCH020060/070/080 fixed; DCH020340–370 → `KC`; DCH060160–200 added under
    `Prothese` (5 rows → 105).
  - `Coefficient` = the transcription's `cotation` **only when** `cotationStatus == "confirmee"`, else `null`.
    In Part A that is every row.
  - The constant `LettreCle = "D"` stops being « the » letter: remove it or rename it `DefaultLettreCle`, and
    make every reader take `a.LettreCle` (the seeder hard-codes the constant today).
  - Add `ShippedDefaults`: a **frozen** copy of what each code shipped with (designation, lettre clé
    `D`, coefficient `null`) — the same role `CnamCatalogSeed.LegacyLetterValues` plays. It is the only way the
    correction can tell « nobody touched this field » from « an admin typed this ».
  - Fix the class docstring (« global » → per-clinic; source pages 33–36, not 33–37).
- `api/ClinicManagement.Infrastructure/Persistence/ClinicCatalogSeeder.cs`
  - First-seed loop: `a.LettreCle`, `a.Coefficient`, and `isProvisional: a.Coefficient is null`.
  - Top up **by code** the acts a clinic lacks (generalise the Cd/Cds block) — this is what brings
    DCH060160–200 to every existing cabinet.
  - `CorrectSupersededDefaultsAsync` gains a third correction, **field by field** (see Key signatures).
- `api/ClinicManagement.Domain/Services/CnamConventionTariffs.cs` — `Source` = « Convention sectorielle des
  médecins dentistes de libre pratique (CNAM/STMDLP), signée le 17/12/2020 ». Drop the arrêté/JORT citation.
- `api/ClinicManagement.Infrastructure/Persistence/CnamCatalogSeed.cs` — the VD comment: VD **is** in art. 4;
  it was dropped because no convention or tariff table values it.
- `api/ClinicManagement.Infrastructure/Migrations/20260831215702_DropCnamNomenclatureCatalog.cs` — same
  sentence, in the docstring only (no change to `Up`/`Down`).
- `api/ClinicManagement.UnitTests/Infrastructure/Persistence/DentalActCatalogSeedTests.cs` — the docstring
  names `The_Two_Catalogues_Are_Disjoint`, which does not exist; the « every act is lettre D » assumption goes.
- `api/ClinicManagement.UnitTests/CLAUDE.md` — same phantom test name.
- `features/dental-core/dental-nomenclature-source.md` — a banner: superseded by
  `cnam-official-nomenclature/sources/dch-transcription.json`; its extraction rows are wrong.
- `QA-GO-LIVE-REPORT.md` — its RD 2.000 / VD 10.000 « from JORT 2021-014 » claim has no source.

### Not touched in Part A

`CnamLetterValues` (no `KC` value is added — no text gives a dentist one, so a KC act estimates « — » through
the existing `NoLetterValue` reason) · the prothèse accord-préalable flags (dentist question 2) · radiology
codes `RAB030040/050/060` (dentist question 4) · every `web/` file.

## Key signatures

```csharp
// DentalActCatalogSeed
public sealed record ActSeed(
    Guid Id, string CodeActe, string DesignationFr, string Category, bool RequiresAccordPrealable,
    string LettreCle, decimal? Coefficient, string Source);

public sealed record ShippedDefault(string DesignationFr, string LettreCle, decimal? Coefficient);

/// What `code` was seeded with before this feature, or null for a code that never shipped (DCH060160–200).
public static ShippedDefault? ShippedDefaultFor(string? codeActe);

/// PURE — the whole correction decision, so it is unit-testable (nothing in UnitTests touches a database).
/// Returns the corrected triple, or null when nothing changes. A field is replaced ONLY while it still holds
/// its shipped default:
///   designation == shipped.DesignationFr               → official designation
///   lettreCle   == shipped.LettreCle                   → official lettre clé   (the 4 KC rows)
///   coefficient == null && official.Coefficient != null → official coefficient   (Part B)
public static OfficialCorrection? CorrectionFor(
    string codeActe, string designation, string lettreCle, decimal? coefficient);

public sealed record OfficialCorrection(string DesignationFr, string LettreCle, decimal? Coefficient);

// ClinicCatalogSeeder.CorrectSupersededDefaultsAsync — applies it, nothing else:
// load the clinic's acts, call CorrectionFor per row, and on a non-null answer call act.Update(...) echoing
// DefaultFee, Category, IsActive and the AP flag unchanged. IsProvisional is left as it is — Confirm() stays a
// human act. One log line per corrected row naming the code and the fields that moved.
```

## Wiring

No DI change. `ClinicCatalogSeeder` already runs on every startup (`Program.cs:1138`,
`DeferredStartupService.cs:79`) and for new clinics (`LocalClinicProvisioning.cs:298`). Part C restores the
web wiring the withdrawal removed (nav entry, `zones.ts` pair, `lib/api/dental-acts.ts`).

## Pitfalls

- **Do not use `UpdatedAt == null` as « untouched » for acts.** The prothèse accord-préalable correction already
  stamped `UpdatedAt` on all 15 DCH060 rows of every clinic seeded before it — under the old predicate those
  rows could never be corrected again. Compare each **field** to `ShippedDefault` instead.
- **Do not gate the label correction on `IsProvisional`.** `ConfirmDentalActsCommand` confirms the whole
  catalogue in one press, so a clinic that clicked it once holds the 3 wrong extraction labels as « confirmed ».
  A label equal to our shipped wrong label is our error, not the admin's answer.
- **`AddDentalCore` reads the live seed.** It inserts `DentalActCatalogSeed.Acts` on a fresh database (then
  `AddPerClinicCatalogs` deletes those rows). Keep the five property names it uses, and keep every
  `DesignationFr` ≤ 300 characters (`DentalActCodeConfiguration`), or a fresh `dotnet ef database update` fails
  inside a shipped migration. The test asserts the length.
- **Ids stay `DeterministicGuid($"{clinicId}:dental-act:{code}")`.** The 5 new codes follow the same rule, so a
  re-run of the top-up can never duplicate them.
- **Never transcribe from `pdftotext` output.** It is how the 3 extraction rows went wrong and how the phantom
  « groupe molaire sans code » line was invented. Page images only; the transcription file names its page.
- **A verbatim designation is long.** Part C's catalogue cards and the BS1 act picker must wrap or clamp, never
  widen the dialog (`frontend-web.md`; the `RecordSection` min-content trap in `CLAUDE.md`).
- **KC has no valeur.** The BS1 still prints « KC 40 »; only the estimate is « — ». Do not invent a KC value.
- **Part C is not a `git revert`.** 17 of the files `191395de` touched have changed since (e.g.
  `treatment-plan-form-modal.tsx` +1 202 lines, `edit-patient-dialog.tsx` +281, `check-responsive.mjs` +903).
  Restore the 9 deleted files from `191395de^`, re-apply the edits to the current versions by hand, then do the
  « Rallumer » list in `cnam-ui-withdrawal/notes.md` (un-skip `CnamClosedSetContractTests`, N33,
  `card-fallback`, the ten `follow-up/cnam-*.md`). Do it in a worktree: `user-management.tsx` and other files
  are dirty on `feature/security-remediation` today.
- **The ceiling has been counting nothing since 2026-09-13** (`cnam-ui-withdrawal/notes.md` § « La conséquence
  qu'un revert ne défera pas »). Part C must say so on the ceiling notice, not show an untouched plafond as fact.
- **Production read before Part A deploys:** count, per clinic, the act rows whose designation, lettre clé or
  coefficient differs from `ShippedDefault` — those are the admins' own edits the correction will leave alone.
  Read-only; `/check-prod-integrity` before and after.

## Test strategy

All in `UnitTests` (no database), plus the gate.

- `DentalActOfficialTranscriptionTests` — reads `features/cnam-official-nomenclature/sources/dch-transcription.json`
  (repository-root walk, as `PhoneRuleCorpusTests` does), and asserts **both directions**:
  - every transcription record has a seed row with the same code, designation, category, lettre clé, AP flag;
    and every seed row has a record (so a code typed into the seed alone fails too);
  - seed `Coefficient` == record `cotation` when `cotationStatus == "confirmee"`, else `null`;
  - exactly 105 DCH codes; DCH020060/070/080 designations contain « incisivo-canin » / « prémolaire » /
    « molaire » respectively; DCH020340–370 are `KC` — the three facts that were wrong, named, so a future
    regression reads as what it is;
  - every designation ≤ 300 characters;
  - each `sources/*.pdf` hashes to the SHA-256 in `sources/README.md` (a swapped source file is a review event).
- `DentalActCatalogSeedTests` — drop the all-D assumption; `ShippedDefaultFor` returns the old wrong label for
  DCH020060 and null for DCH060160.
- `CorrectionFor` (pure, beside the existing `SupersededLetterValue` / `SupersededAccordPrealable` tests):
  - shipped label on DCH020060 → the official label; an admin-typed label → kept;
  - shipped `D` on DCH020340 → `KC`; an admin-typed letter → kept;
  - an already-official row → `null` (this is what makes the startup pass self-terminating);
  - an unknown code (Cd, Cds, a clinic's own act) → `null`;
  - `IsProvisional` and `UpdatedAt` are not inputs — so a confirmed row, and a DCH060 row stamped by the 2019
    AP correction, are corrected like any other.
- The seeder's database half (top-up by code, deterministic ids, `Update` echoing `DefaultFee`/`IsActive`, a
  second startup writing nothing) cannot be reached from `UnitTests`: verify it on a **copy** of a seeded
  database — start once, read the rows back with SQL, start again, confirm zero writes in the log.
- Gate: the unfiltered suite (`BaseOutputPath=<temp> dotnet test … -c Release`), then `verify-schema` before and
  after that first startup.
- Gate B's evidence is filed in `sources/` (the dentist's answers, the reimbursed bulletin with the patient
  masked) and each confirmed row names it in `sourceCotation`.

## Questions for the dentist (Gate B)

1. Sur le bulletin, écrivez-vous le code (DCH020050) et la cotation (D 15), ou seulement la cotation ?
2. Prothèse amovible : faites-vous encore une demande d'accord préalable ?
3. Couronnes, bridges, dents à tenon : la CNAM vous les rembourse-t-elle ? Sous quel code ?
4. Radios (rétro-alvéolaire, panoramique) : quel code et quelle lettre, Rd ou Z ?
5. Avez-vous reçu un changement de cotation en 2024 ou 2025 ?
6. Pouvez-vous nous montrer un bulletin déjà remboursé (patient masqué) ?

Answers 1, 2 and 4 can change Part C's design (prefill the code or not; the AP warning on prothèses; a
radiology section). Answer 3 decides whether DCH060160–200 are offered on the BS1 at all.
