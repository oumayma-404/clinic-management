# Endodontie dans la fiche et sur l'odontogramme — blueprint

> **Status:** blueprint 2026-12-15, not started. Option 1 of three, picked by the owner from the visual comparison
> (https://claude.ai/artifact/FtPq46nYcftpZNEijFNyfD). Code facts below were read on `origin/main` (`d900b8c4`).
> ⚠️ The usual checkout (`feature/security-remediation`) is ~381 commits behind main: **build in a worktree from
> `origin/main`**, never on that branch.

## Summary

An endodontic act (« Traitement de canal », « Retraitement endodontique ») carries a typed **endo record** on the
act itself: diagnosis and tests per tooth, one line per canal (name, longueur de travail in mm, point de
référence, lime finale + conicité, cône maître, état), and what this séance did (digue, rinçage, pâte, obturation,
incidents). It is stored as **one JSON column on `DentalRecordActs`**, so it rides `SetActs`, the archive, the
PC de secours relay and the purge with no new table. Séance 2 pre-fills from the tooth's last endo record. The
odontogramme reads the same fiches and shows, per tooth, the canals with their LT, the séances, and **« en
cours » until every canal is bouché** — which also fixes a live defect: today a « Traitement de canal » ticked
« à continuer » charts a finished canal treatment from séance 1.

## What endo records (the vocabulary, in plain words)

| Group | Fields | Notes |
|---|---|---|
| Diagnostic (per tooth) | pulpe · apex | AAE 2009 terms, the ones taught: pulpe normale, pulpite réversible, pulpite irréversible symptomatique / asymptomatique, nécrose, dent déjà traitée, traitement déjà commencé · apex normal, parodontite apicale symptomatique / asymptomatique, abcès apical aigu / chronique, ostéite condensante. The 2025 AAE/ESE draft (« mild / severe pulpitis ») is not final — revisit when published. |
| Tests (per tooth) | froid (normal · prolongé · aucune réponse) · percussion (+/−) · palpation (+/−) | all optional |
| Canal (per tooth, 1–6 rows) | nom · LT mm · point de référence · lime finale ISO · conicité % · cône maître ISO · état | état = « En cours » · « Bouché » · « Non accessible » |
| Séance (per act) | digue · rinçage (NaOCl, EDTA, CHX, sérum, activation) · pâte entre séances (aucune, Ca(OH)₂, autre) · pansement provisoire · obturation (cône unique, condensation latérale, verticale à chaud, thermoplastique) · ciment (text) · incidents (lime fracturée, perforation, dépassement, canal non trouvé, butée/marche) | |

## Decisions (made — reversible, so not asked)

| Question | Decision | Why · rejected |
|---|---|---|
| Where it is stored | `DentalRecordAct.Endo`, one JSON `text` column, null = no endo data | Acts are rebuilt with new ids on every save (`DentalRecord.SetActs`), so nothing can FK to one. ❌ Child table: an `Include`/`ThenInclude` to forget at 3 sites, `xmin` scaffold, and canal rows re-inserted every save. ❌ `OwnsMany`: `ClinicArchiveStore.OwnedNavigations` still skips owned **collections** on main, so archives and recovery points would drop every canal in silence. Precedent: `ToothNumbers`/`PonticToothNumbers` (JSON text), the perio blueprint. |
| Per act or per tooth | Per act, keyed **by tooth inside** (`Teeth[]`) | An act can name two teeth. Normalised like the bridge lists: a tooth not in `ToothNumbers` is dropped, never refused. |
| Which acts show the section | `isEndoAct`: catalogue category folds to « Endodontie », **or** `resultingCondition === "TraitementDeCanal"`, **or** the act already carries endo data | The last term is « never hide data that exists » (`never-trade-a-capability-for-space`). Coiffage stays out (Soins conservateurs, charts nothing). The server stores what it is sent and never decides this. |
| Odontogram « en cours » | `TraitementDeCanal` is charted on a tooth **only when its canals are closed** (every canal Bouché or Non accessible, at least one Bouché). No canal rows → charts exactly as today | Same « a restoration records work that is DONE » rule as `ToothChartingRules`, per tooth instead of per devis act. Its twin `ClearDiagnosesForTreatedTeethAsync` is driven off the states, so a « Lésion périapicale » / « À traiter » stays until obturation — which is right. Legacy rows carry no endo, so they are untouched. |
| Default canal state | « Bouché » when the act is **not** ticked « à continuer », « En cours » when it is; overridable per canal | The catalogue seeds endo as one séance (`ProcedureTypeCatalogSeed`, Cochrane note). Defaulting « En cours » would leave every one-séance endo un-charted. |
| Séance 2 | When an endo act gets a tooth, its block is seeded from that tooth's **latest endo record on another fiche** (diagnosis, canals with LT/référence/lime/cône, état carried) and tagged « Repris de la séance du JJ/MM ». No history → canals seeded from the tooth type | One owner: `latestEndoSeed`. Read from `dentalRecordsApi.list(patientId)`, which the modal already calls. |
| Canals by tooth type | Incisive/canine: « Canal » · 14/24: V, P · 15/25 and lower premolars: « Canal » · 16/17/26/27: MV, DV, P (+ chip MV2) · 18/28: MV, DV, P · 36/37/46/47: MV, ML, D (+ chip DL) · 38/48: M, D · deciduous: « Canal » | A suggestion, always editable. Names free text ≤ 6 chars, unique per tooth. |
| Diagnosis on the chart | **No new `ToothCondition` members** | 18 members already, 5 mirrors each (`CONDITIONS`, order, family, `TOOTH_SYMBOLS`, `NEEDS_TREATMENT`), and a hue budget near the ΔE floor. `LesionPeriapicale` + « À traiter » already chart the need; the precise diagnosis is shown in the tooth's endo panel. |
| Units / precision | LT in mm, one decimal, 5,0–40,0; ISO 6–140; conicité 2–12 %; comma or dot accepted, comma displayed | Inside the JSON, so no `verify-schema` decimal-precision exception. |
| Contrôle 6/12 mois | Panel line « Radio de contrôle à 6 mois : <mois> », with « Planifier » opening the normal booking dialog (patient + motif « Contrôle endo 36 ») | A recommendation, never stated as booked (`never-state-the-next-step-as-a-fact`). No recall job in v1. |
| Audit | No per-canal detail in the journal | Same as every act field today (`DentalRecordAct` is not audited; the fiche row lists field names). |
| Roles | Same as the fiche | No new endpoint. |
| Realtime | Nothing new | Lives in `Features/Patients`; broadcasts `patients` like every fiche save. |
| Dictation (`feature/fiche-from-text`) | Out of scope | Unmerged; it will conflict on `use-session-acts.ts` and the modal — rebase it after this lands. |

## Screens

**Fiche de soins — act card** (`record/act-card.tsx`, open card, after the tooth chips)
- A section « Endodontie · dent 36 » per tooth (purple-tinted, as in the mockup), with the « Repris de la séance du
  02/12 » tag when seeded from history.
- Row 1: « Nerf (pulpe) » and « Bout de la racine » selects. Row 2: three segmented controls (froid, percussion,
  palpation).
- Canal table: Canal · LT (mm) · Référence · Lime finale · Cône · État. **Below `@lg` of the dialog container it
  is one card per canal** (`frontend-web.md` § 6, § 10.2). « + Ajouter un canal » plus the tooth's suggested chip
  (MV2 / DL). Removing a row: icon button named « Retirer le canal MV, dent 36 ».
- « Cette séance »: toggle chips (digue, rinçage set, pâte, pansement provisoire, obturation + ciment, incidents).
  Choosing an obturation technique sets every « En cours » canal of the act to « Bouché » (one tap; still
  editable).
- Targets: `coarse:min-h-11` per control; inputs `md:text-sm`; aria-labels name canal and tooth
  (« Longueur de travail canal MV, dent 36 »).

**Odontogramme**
- Tooth sheet (`odontogram.tsx`, the « Dent NN » sheet): an « Endodontie » block — status (« En cours · pâte
  Ca(OH)₂ depuis le 02/12 » or « Bouché le 16 déc. 2026 · 2 séances »), last diagnosis, canal table (Canal · LT ·
  Référence · Lime · cône), séances (date + one line each), the contrôle line.
- Tooltip, both views: « Traitement de canal · en cours » / « · bouché », then « MV 20,5 · ML 20,0 · D 21,5 mm ».
- « Symboles »: a tooth with endo **in progress** draws the canal glyph **dashed in `--chart-mark-done`** (a new
  in-progress variant of `TraitementDeCanal`'s glyph; the existing dashed variant is the red « à faire » one).
  Bouché → the existing solid glyph, from the charted state as today.
- « Cases »: the in-progress tooth takes the existing dashed `outline-primary` ring that `teethUnderTreatment`
  already uses for « traitement en cours ».
- « Actes réalisés » popover: the act line gains « · MV 20,5 · ML 20,0 · D 21,5 mm ».

## Files to create

**API**
- `Domain/ValueObjects/EndoRecord.cs` — `EndoRecord`, `EndoTooth`, `EndoTests`, `EndoCanal`, `EndoSession`
  (sealed records) + `Normalize(IReadOnlyCollection<int> actTeeth)` (drop foreign teeth, trim names, dedupe canals
  by folded name, cap 6 canals, empty → null).
- `Domain/Enums/Endo*.cs` — `PulpDiagnosis`, `ApicalDiagnosis`, `ColdResponse`, `EndoCanalState`, `Irrigant`,
  `IntracanalMedication`, `ObturationTechnique`, `EndoIncident`. Stored **by name** in the JSON: never rename a
  member (say so in each file's summary).
- `Domain/Services/EndoRules.cs` — `FirstRefusal(EndoRecord) : string?` (French sentence, the ranges above). The one
  owner of the ranges: the parser returns it as a `Failure`, the entity ctor throws it as a backstop.
- `Domain/Services/EndoCharting.cs` — `ChartsCanalTreatment(EndoRecord? endo, int tooth) : bool`, four branches
  like `BridgeCharting`: no record → true · tooth absent → true · no canals → true · otherwise all closed and ≥ 1
  Bouché.
- `Application/DTOs/EndoRecordDto.cs` — the wire shape (enums as strings), used for **both** read and input.
- `Application/Features/Patients/EndoMapping.cs` — `ToDomain(EndoRecordDto?) : Result<EndoRecord?>` (unknown enum
  name → French refusal), `ToDto(EndoRecord?)`.
- `Infrastructure/Persistence/EndoJson.cs` — converter + `ValueComparer`, **camelCase write, case-insensitive read**,
  enums as strings.
- Migration `AddDentalRecordActEndo` — `AddColumn<string>("Endo", "DentalRecordActs", "text", nullable: true)`. No
  backfill, no default needed (nullable is what keeps the old API inserting during a zero-downtime deploy). Check
  the scaffold for `xmin`.

**Web**
- `web/lib/endo/endo-vocabulary.ts` — the string unions + French labels, one owner (C# mirror test reads it).
- `web/lib/endo/default-canals.ts` — `defaultCanalsFor(tooth)`, `suggestedExtraCanals(tooth)`,
  `defaultReferenceFor(tooth, canal)`.
- `web/lib/endo/tooth-endo.ts` — **the one fold**: `toothEndoHistory(records, tooth)`,
  `endoInProgressTeeth(records)`, `latestEndoSeed(records, tooth, excludeRecordId)`, `isEndoAct(act, catalogue)`.
- `web/lib/endo/mm.ts` — `parseMm("20,5") → 20.5 | null`, `formatMm(20.5) → "20,5"`.
- `web/components/record/endo/endo-section.tsx`, `endo-tooth-block.tsx`, `endo-canal-row.tsx` (row + card form),
  `endo-session-chips.tsx`.
- `web/components/odontogram-endo-panel.tsx` — the tooth sheet block.

## Files to modify

| File | Change |
|---|---|
| `Domain/Entities/DentalRecordAct.cs` | `Endo` property; ctor normalises it against `ToothNumbers` and runs `EndoRules` as backstop; `DentalRecordActInput` gains **`EndoRecord? Endo = null` last** |
| `Application/Features/Patients/DentalRecordActParser.cs` | `Parse`: map + validate `Endo` (French refusal), positional build carries it. `BuildToothStates`: after `BridgeCharting.ConditionFor`, `continue` when the condition is `TraitementDeCanal` and `!EndoCharting.ChartsCanalTreatment(a.Endo, tooth)` |
| **`Application/Features/Patients/ToothChartingSync.cs:86-98`** | ⚠️ re-lists all 12 positional args — switch to a `with` expression. Left as is, every re-draw drops `Endo` and re-charts « Traitement de canal » from séance 1 |
| `Application/DTOs/DentalRecordDto.cs` | `DentalRecordActDto.Endo`, `DentalActInput.Endo` (absent = null = no endo; the modal always sends it) |
| `Application/Features/Patients/DentalRecordMappingExtensions.cs` | read `Endo` back |
| `Infrastructure/Persistence/Configurations/DentalRecordActConfiguration.cs` | the column + `EndoJson` converter/comparer |
| `Application/Features/Patients/PatientDossierPackager.cs` | `endodontie.csv`: one line per canal per act (date, praticien, dent, diagnostic, canal, LT, référence, lime, cône, état, obturation) — the patient's legal copy |
| `web/lib/api/types.ts` | `EndoRecordDto` family; `endo?: EndoRecordDto \| null` on `DentalRecordActDto` and `DentalActInput` |
| `web/components/record/use-session-acts.ts` | `SessionAct.endo`; `emptyAct`; `actFromDto` passes `endo` **whole**; reducer actions (`setEndoTooth`, `setCanal`, `addCanal`, `removeCanal`, `setEndoSession`); `withTeeth` seeds a new tooth (`latestEndoSeed` → `defaultCanalsFor`) and stashes a removed tooth's block client-side so re-adding it in the same edit restores it |
| `web/components/patient-record-modal.tsx` | `parsedActs` sends `endo` whole (null when none); loads the patient's records once when an endo act is armed |
| `web/components/record/act-card.tsx` | mounts `EndoSection` when `isEndoAct` |
| `web/components/record/fiche-merge.ts` | confirm `canonicalAct` compares `endo` **deeply** (nested arrays of objects); fix if it compares by reference |
| `web/components/odontogram.tsx` | endo panel in the tooth sheet; tooltip line; `endoInProgress` beside `underTreatment` for the ring; pass in-progress to the symbol glyph — inside **both** `symbolBox` and `boxesBox` (N35's rule) |
| `web/components/tooth-symbols.tsx` | `TraitementDeCanal` in-progress variant (dashed, `--chart-mark-done`) |
| `web/components/odontogram-acts-chart.tsx` | LT line in the per-tooth popover |
| `web/scripts/check-responsive.mjs` | `endo-fold-has-one-owner` (no second canal/LT grouping outside `lib/endo/tooth-endo.ts`) · `endo-passes-through-whole` (`actFromDto` and `parsedActs` move `endo` as one value, never sub-field by sub-field — N36 checks top-level keys only) |
| `features/e2e-hot-paths/scenarios.md` | rows FICHE-45…, ODO-… (keep existing prefixes: `check-coverage.mjs:67` hard-codes them) |
| `Domain/CLAUDE.md`, `web/components/CLAUDE.md` | one line each pointing here |

## Key signatures

```csharp
public sealed record EndoRecord(IReadOnlyList<EndoTooth> Teeth, EndoSession? Session)
{
    public EndoRecord? Normalize(IReadOnlyCollection<int> actTeeth);   // null when nothing is left
}
public sealed record EndoTooth(int Tooth, PulpDiagnosis? Pulp, ApicalDiagnosis? Apical, EndoTests? Tests,
    IReadOnlyList<EndoCanal> Canals);
public sealed record EndoTests(ColdResponse? Cold, bool? Percussion, bool? Palpation);
public sealed record EndoCanal(string Name, decimal? WorkingLengthMm, string? ReferencePoint,
    int? MasterFileIso, int? TaperPercent, int? MasterConeIso, EndoCanalState State);
public sealed record EndoSession(bool? RubberDam, IReadOnlyList<Irrigant> Irrigants,
    IntracanalMedication? Medication, bool? TemporaryFilling, ObturationTechnique? Obturation,
    string? Sealer, IReadOnlyList<EndoIncident> Incidents);

public static class EndoRules    { public static string? FirstRefusal(EndoRecord record); }
public static class EndoCharting { public static bool ChartsCanalTreatment(EndoRecord? endo, int tooth); }

// DentalRecordActInput: …, bool IsUnfinished = false, EndoRecord? Endo = null);
```

```ts
// web/lib/endo/tooth-endo.ts
export interface ToothEndoHistory {
  status: "en-cours" | "bouche" | null
  closedOn: string | null                       // date of the fiche that closed the last canal
  diagnosis: { pulp: PulpDiagnosis | null; apical: ApicalDiagnosis | null } | null   // latest
  canals: EndoCanalDto[]                        // latest known row per canal name
  seances: { recordId: string; date: string; summary: string }[]
}
export function toothEndoHistory(records: DentalRecordDto[], tooth: number): ToothEndoHistory | null
export function endoInProgressTeeth(records: DentalRecordDto[]): Set<number>
export function latestEndoSeed(records: DentalRecordDto[], tooth: number, excludeRecordId?: string):
  { tooth: EndoToothDto; fromDate: string } | null
export function isEndoAct(act: SessionAct, catalogue: ProcedureTypeDto[]): boolean
```

Refusals (French, no `code` — nothing branches on them): « Longueur de travail du canal MV (dent 36) : entre 5 et
40 mm. » · « Lime finale du canal D (dent 36) : taille ISO entre 6 et 140. » · « Conicité … : entre 2 et 12 %. »
· « Dent 36 : 6 canaux au plus. » · « Nom de canal vide (dent 36). » · « Valeur inconnue : … ».

## Blast radius

| # | Touching | Other consumers | Verdict |
|---|---|---|---|
| 1 | `DentalRecordActInput` (+`Endo` last) | `DentalRecordActParser` (positional), `ToothChartingSync` (positional), `PlanCarriedActPricing` / `FicheExtraPlanActs` (`with`), `DemoCabinetBuilder` | must change: the two positional sites; others unaffected (`with` / optional param) |
| 2 | `DentalRecordActDto` / `DentalActInput` (C# + TS) | mapping, `actFromDto`, `parsedActs`, N36, ~12 test files building `DentalActInput` | must change both directions; tests unaffected (optional) |
| 3 | `BuildToothStates` | create, update, `ToothChartingSync` (4 callers) | must re-test: endo in progress → no state; legacy rows unchanged |
| 4 | `ClearDiagnosesForTreatedTeethAsync` | driven off the states | must re-test: « Lésion périapicale » kept until bouché |
| 5 | `odontogram.tsx` `ToothCell` | N35, N37, ring, tooltip, both drawings | must change + re-test both tabs × both views |
| 6 | `tooth-symbols.tsx` canal glyph | `tooth-symbol-covers-every-condition`, legend | must change (variant); legend gains « en cours » only when present |
| 7 | `fiche-merge.ts` | « Recharger » after a 409 | must re-test (deep compare) |
| 8 | `use-session-acts.ts` `withTeeth` / `patchAct` | bridge roles, surfaces, `IsUnfinished` | must re-test: bridge roles and surfaces untouched |
| 9 | `PatientDossierPackager` | dossier ZIP | must change (`endodontie.csv`) |
| 10 | Archive, relay, purge, `verify-schema` | derived from the EF model | unaffected — a column on an existing table |
| 11 | Realtime keys | `RealtimeResourceResolverTests` | unaffected — no new `Features/<Area>` |
| 12 | `feature/fiche-from-text` (unmerged) | same two web files | conflict to resolve on its rebase |

## Potential pitfalls

- **`ToothChartingSync`'s positional copy** (row 1): the one place `Endo` can vanish while every test of the fiche
  passes, and its symptom is the exact bug this feature fixes coming back.
- **JSON casing**: camelCase write, case-insensitive read (the ordonnance trap in root `CLAUDE.md`). Enums by name.
- **`ValueComparer`** on the column, copied from `ToothNumbers` — without it EF may not see an edit inside the record.
- **Decimal comma**: « 20,5 » and « 20.5 » both parse; display always « 20,5 »; never `parseFloat` on raw input
  (« 20,5 » → 20).
- **N36 is top-level only**: a sub-field dropped in a hand-written mapping passes it. Hence « pass `endo` whole » and
  the reflection-derived round-trip test below.
- **A removed tooth chip drops its block** on save (normalise, never refuse). Within one edit, re-adding the tooth
  restores it from the client stash — typed LTs must not vanish on a mis-tap.
- **Upper vs lower naming** (MV/DV/P vs MV/ML/D) comes from the tooth number, never from a dentition switch;
  deciduous teeth default to one « Canal ».
- **Retraitement on a devis** is already withheld by `ToothChartingRules` until its 2 steps are done; the endo rule
  adds a per-tooth condition on top. Both must say yes to chart.
- **Dense entry at 320 px and at 730 px tall** (owner's laptop): the canal table must become cards inside the
  780 px dialog by `@container`, not by viewport; nothing in the section may set the dialog's min-width
  (`RecordSection` trap: `shrink`, `basis-*`, `min-w-0`).
- **Never `DateTime.Today` / `new Date().toISOString().slice(0,10)`** for « depuis le » or the contrôle month —
  `ClinicClock` / `todayLocalIso()`.

## Test strategy

**Unit (`api/ClinicManagement.UnitTests`)**
- `EndoRecordTests` — every range refused with its sentence; foreign tooth dropped; duplicate canal names folded;
  7th canal refused; empty record → null.
- `EndoChartingTests` — the four branches; a mixed tooth (MV bouché, D en cours) charts nothing; « Non accessible »
  alone charts nothing; two-tooth act charts only the closed tooth.
- `EndoRoundTripTests` (model: `UnfinishedActRoundTripTests`) — aggregate keeps it; DTO carries it; an untouched
  re-save keeps it; a `with` copy keeps it; **a fully-populated record built by reflection over every property of
  every endo record type** survives DTO → input → parse → entity → DTO unchanged, so a future sub-field is covered
  the day it is declared.
- `ToothChartingSyncTests` — a re-draw keeps `Endo` and keeps withholding the state.
- Handler (`DentalRecordActHandlerTests`) — invalid LT refused, nothing committed.
- `EndoVocabularyMirrorTests` — every C# endo enum member ↔ `web/lib/endo/endo-vocabulary.ts`, both directions
  (model: `OdontogramConditionMirrorTests`).
- Dossier — `endodontie.csv` lines for a two-canal act.

**Wire** — the JSON round-trips byte-stable (casing, nulls, « 20.5 » as a number); archive → restore brings `Endo` back.

**Browser (`/test-in-browser`, then `/fix-qa-findings`)** — the rules live in `.tsx`, so these are browser rows:
- New endo act on 36 → MV, ML, D seeded with références; type « 20,5 »; save; reopen → identical.
- **Edit only the note and save → every canal survives** (tier 0).
- Ticked « à continuer » → canals « En cours »; odontogram: dashed glyph (Symboles), ring (Cases), no « Traitement
  de canal » state, « Lésion périapicale » still there.
- Séance 2 on 36 → « Repris de la séance du … », values carried; choose « Cône unique » → all « Bouché »; save →
  solid glyph, ring gone, lesion closed.
- Tooth sheet shows the canal table and both séances; tooltip shows the LTs.
- A non-endo act (détartrage, coiffage) shows no section; a bridge act's roles still work.
- « Recharger » after a 409 keeps the typed canals.
- Regression sweep: rows 3–8 of the blast radius.
- 320 / 390 / 820 / 1180 / 1440 px, 730 px tall, coarse pointer (44 px).

**Gate** — full unfiltered `dotnet test` · `check:responsive` + `tsc --noEmit` + `npm run build` ·
`check-coverage.mjs` · `verify-schema` before and after the migration.
