# Saisie libre — build plan (Option 1: a short fiche)

Owner's pick, 2026-12-15, from the options page https://claude.ai/artifact/UbW3pTiHedmQ1eeQ3HETcL.
Written against `origin/main` @ `d900b8c4` (the local `feature/security-remediation` checkout is 381 commits behind
— build from `origin/main`, in a worktree).

## Summary

A « Saisie libre » is a **fiche de soins with no acts**: date · note · encaissé, tied to an RDV or not. It is the
same `DentalRecord` row with `Kind = Libre`, so every reader that already asks « does a fiche point at this RDV? »
— « À clôturer », « À compléter », the minute job, « Retirer », delete-reverts-money, the archive, the Payé column —
treats it correctly with no change. Its money takes the path fiches already take: « Pour : cette séance » → its own
note d'honoraires issued and paid at save; « Pour : devis n° … » → the devis' échéance. The patient page's
« À compléter » band becomes « Historique »: one list of RDVs with nothing recorded, fiches and saisies libres, with
« Payé » on each row.

## Decisions

| By | Decision |
|---|---|
| Owner | Option 1 — a short fiche, not a new record and not a free-text note |
| Owner | Name: « Saisie libre » |
| Owner | « Historique » at the top of the patient page, in place of « À compléter »; fiches + saisies libres + paid per row; organic |
| Owner | « À clôturer », fiche step: « Remplir la fiche » or « Saisie libre » |
| Me (reversible) | Encaissé only, no total → a saisie libre never leaves a « Reste à payer » |
| Me (reversible) | « Pour » shown only when the patient has a treatment that can take money; otherwise an advance shows the devis owed twice |
| Me (reversible) | The note d'honoraires line reads « Soins dentaires », never the typed note (medical secrecy) |
| Me (reversible) | « Fiches de soins » tab stays and lists saisies libres too — nothing removed |
| Me (reversible) | The RDV choice is explicit and « Aucun » is honoured (server inference skipped) |
| Me (reversible) | From « À clôturer » the form opens **in place** (no trip to the patient page) |

## What the user sees

| Where | What |
|---|---|
| Patient page, top | « Historique (N) » band · header « + Fiche de soins » · « + Saisie libre » · rows newest first |
| — an RDV passed with nothing recorded | amber row · « Fiche de soins » · « Saisie libre » |
| — a fiche | date · acts · « Payé 120,000 » (+ « reste 20,000 » when > 0) |
| — a saisie libre | date · first line of the note (else « Saisie libre ») · « Payé 80,000 » |
| — empty patient | header + buttons + « Aucune séance enregistrée. » |
| Saisie libre form | Date (today) · RDV (that day's RDVs + « Aucun ») · Note · Encaissé · Mode (Espèces / Chèque / Carte / Virement; cheque fields as the fiche has them) · Pour (only when a treatment can take money) · « Enregistrer — 80,000 DT » |
| Opening a saisie libre | same form, filled · « Reçu » when money was taken · « Compléter en fiche » · « Supprimer » (existing deletion preview) |
| « À clôturer » → Séances, fiche step | « Remplir la fiche de soins » · **« Saisie libre »** (in place) · row leaves the list on save |
| « À encaisser » | a saisie libre whose auto-billing failed shows « à facturer » → « Encaisser » (existing path) |
| La caisse | « Paiement facture 2026-0153 » on the libre's date, like any note |
| « Fiches de soins » tab | libre rows: « Saisie libre » + note line in « Actes » |

## Domain — `api/ClinicManagement.Domain`

- **`Enums/DentalRecordKind.cs`** (new): `Fiche = 0`, `Libre = 1`. Persisted with `HasConversion<int>()`, so
  **append only, never insert**.
- **`Entities/DentalRecord.cs`**
  - `public DentalRecordKind Kind { get; private set; }` — default `Fiche`.
  - `public const string LibreDesignation = "Soins dentaires";`
  - `public void MarkAsLibre()` — throws if `_acts.Count > 0`; sets `Kind = Libre`; `RecomputeDerived()`.
  - `public void CompleteAsFiche(IEnumerable<DentalRecordActInput> acts)` — throws unless `Kind == Libre` and the
    list is non-empty; sets `Kind = Fiche`; then `SetActs(acts)`.
  - `SetActs` — throws when `Kind == Libre` (a libre has no acts; conversion goes through `CompleteAsFiche`), so
    no caller can silently zero a libre's total.
  - `RecomputeDerived()` — **the one rule**: `Libre` → `Cost = Round(AmountPaid)`, `ProcedureType = LibreDesignation`;
    `Fiche` → unchanged (sum of acts, names).
  - `Update(...)` — calls `RecomputeDerived()` when `Kind == Libre` (the amount drives the total).

## Persistence — `api/ClinicManagement.Infrastructure`

- `Persistence/Configurations/DentalRecordConfiguration.cs`: `Kind` → int, required, default 0.
- Migration `AddDentalRecordKind`: one `AddColumn<int>("Kind", nullable: false, defaultValue: 0)` on
  `DentalRecords`. ⚠️ Delete any scaffolded `AddColumn<uint>("xmin")`. No backfill: every existing row is a fiche.
- `dotnet run -- verify-schema` before and after; diff.

## Application — `api/ClinicManagement.Application`

### `Features/Patients/Commands/CreateDentalRecordCommand.cs`
- New: `public DentalRecordKind Kind { get; set; } = DentalRecordKind.Fiche;` and `public bool NoVisit { get; set; }`.
- Refusals for `Kind == Libre`, before anything is written, each with a code:
  - acts present → « Une saisie libre n'a pas d'acte. » (`libre_has_no_acts`)
  - `Prescription` non-null, `TreatmentPlanItemId`/step, `AdditionalTreatmentPlanItems`, `PlanActAdditions` →
    `libre_field_not_allowed`
  - `AmountPaid > 0` **and** `AmountCollectedOnPlan > 0` → « Pour » is one destination (`libre_one_destination`)
  - `AmountCollectedOnPlan > 0` without `TreatmentPlanId` → existing plan refusal
- `Kind == Fiche`: « Au moins un acte est requis. » unchanged.
- `NoVisit == true` → skip `DentalRecordVisitLink.ResolveAsync`, `appointmentId = null`. `NoVisit && AppointmentId != null` → refused.
- `record.MarkAsLibre()` in place of `record.SetActs(acts)`. Everything after it stays one pipeline:
  `CheckPaymentWithinCost` (passes by construction), `SetPayment`, `FichePractitioner`, `FicheVisitCompletion`,
  `DentalRecordAutoBilling.BillIfPaidAsync`, `DentalRecordTreatmentCollection.CollectIfPaidAsync`.
  The act-only steps (`PlanCarriedActPricing`, `FicheExtraPlanActs`, `FichePlanActAdditions`, linker, charting,
  stock) must be no-ops on zero acts — **assert it in tests**, do not fork the handler.

### `Features/Patients/Commands/UpdateDentalRecordCommand.cs`
- `public DentalRecordKind? Kind { get; set; }` — **tri-state**: null = unchanged.
- Libre → Fiche (« Compléter en fiche »): ≥ 1 act required → `record.CompleteAsFiche(acts)`.
- Fiche → Libre: refused (`fiche_cannot_become_libre`) — it would drop the acts.
- Libre stays libre: acts must be empty (same refusals as create); `record.Update(...)` recomputes the total.
- A **billed** libre whose amount changes, or that is completed into a fiche, hits the existing
  `DentalRecordBillingGuard.Check` → `ActsChangedCode` → « Corriger la note » (doctor/admin; secretary gets
  `correction_requires_doctor`). `NoteCorrectionCarry` moves the payments onto the replacement. Nothing new — but:
- `Features/Invoices/DentalRecordBillingRefusals.cs`: a libre wording for `ActsChanged` (« le montant de la note
  n° … ne peut plus changer ») chosen by kind; **same code**, so `IsCorrectable` still offers the remedy.

### Unchanged on purpose (a libre is a fiche link with `Cost` = encaissé)
`DentalRecordInvoiceLines.For` (its zero-act branch already bills `ProcedureType` × `Cost`) ·
`BillDentalRecordCommand` · `VisitClosureReader` (both reads) · `GetSeancesToCollectQuery` ·
`DisregardVisitsCommand.FindVisitsCarryingWorkAsync` · `AppointmentProgressJob` · `FicheVisitCompletion` ·
`DentalRecordDeletionReversal` · `GetDentalRecordsQuery` (already returns `TreatmentPlanId`/`TreatmentPlanNumber`
from the money read, so a reopened libre shows its « Pour »).

### Small changes
- `DTOs/DentalRecordDto.cs` + mapping: `public string Kind`.
- `Features/Patients/PatientDossierPackager.cs` (CSV): a « Type » column, « Fiche » / « Saisie libre ».
- Realtime: stays under `Features/Patients` → emits `patients` already; **no new key**.

## Web — `web/`

- `lib/api/types.ts`: `DentalRecordDto.kind: "Fiche" | "Libre"`. `lib/api/dental-records.ts`: `kind?`, `noVisit?` on
  create, `kind?` on update.
- **`lib/dental-records/seance-paid.ts`** (new): `seancePaid(record, noteFigures) → { paid, reste }` — the one
  owner of « what this séance brought in »: the note's collected (or `amountPaid`) **plus** `collectedOnTreatment`
  when both exist (disjoint documents: note payments vs échéance payments tagged with this fiche). Used by
  « Historique ». The Fiches tab keeps its current cells.
- **`components/patient/patient-history.tsx`** (new; replaces `patient-undocumented-visits.tsx`, deleted):
  - Props: `appointments`, `records`, `noteFigures`, `onOpenRecord(record)`, `onNewFiche(appointmentId?)`,
    `onNewLibre(appointmentId?)`.
  - Pending rule unchanged: past, not Cancelled/NoShow, no record with that `appointmentId` (a libre counts).
  - Keeps the old band's mechanics: collapse chevron, CSS cap 1 row on phone / 3 from `sm:` (literal `max-h`
    classes + the build-time assertion), « Tout afficher (N) », count badge in every state.
  - Always renders now (it carries the add buttons); empty state « Aucune séance enregistrée. »
- **`components/record/saisie-libre-sheet.tsx`** (new): dialog → sheet in `dvh` on narrow/coarse
  (`frontend-web.md`). Fields as in the table above. `todayLocalIso()` for the date. Amount via the fiche's
  `parseAmountInput`. Edit mode adds « Reçu », « Compléter en fiche », « Supprimer ». A 409 goes through
  `useConflict`; refusal codes through `FormErrorBanner`. Busy-state guards double submit.
  - RDV: the caller passes the RDVs of the chosen day (patient page) or the one fixed RDV (« À clôturer »);
    default = the only one, « Aucun » when several. **Always sends an explicit choice** (`appointmentId` or
    `noVisit: true`) — never relies on server inference.
  - « Pour »: treatments that can take money (live, not represented by a note; a followed `Draft` collects by
    minting its number, as « Encaissé sur le traitement » does). One predicate in `lib/treatments/`, shared with
    the fiche modal's equivalent, not a second copy.
- **`app/patients/[id]/page.tsx`**
  - `<PatientUndocumentedVisits>` → `<PatientHistory>`.
  - **Route at the ONE modal mount**: `editingRecord?.kind === "Libre" && !completingAsFiche` →
    `<SaisieLibreSheet>`, else `<PatientRecordModal>`. That single switch covers every existing opener: notes
    strip pencil, plans strip `openVisitRecord`, Rendez-vous tab, Fiches tab « Modifier », `?editRecord=`, and
    `?addRecord=1&appointmentId=` landing on an existing record (`ficheForVisit`).
  - New: `libreOpen` + `libreAppointmentId`; deep link `?addLibre=1&appointmentId=` (opens the visit's existing
    record if it has one, exactly like `addRecord`).
  - Fiches tab « Actes » cell: libre → « Saisie libre » + first note line.
- `components/patient-record-modal.tsx`: accepts a libre for « Compléter en fiche » — starts with no acts, « Payé »
  from the libre, sends `kind: "Fiche"`. Check `record/fiche-merge.ts` hydration does not read the empty act list
  as an error.
- `lib/visits/fiche-door.ts`: `libreHref(patientId, appointmentId?)` — sole composer of `?addLibre=`.
- `components/visits/visit-closure-list.tsx` `RowActions`, `nextStep === "Fiche"`: « Saisie libre » beside
  « Remplir la fiche de soins » → `<SaisieLibreSheet>` in place with the visit's RDV fixed; refetch on success.
  The cascade stays (one question per row): « Venu » first, then the choice.

## Guards (derived, so the next call site cannot forget)

| Guard | Holds |
|---|---|
| `check:responsive` **N62** `record-door-routes-by-kind` | any file mounting `<PatientRecordModal` with a record also references `SaisieLibreSheet` |
| `check:responsive` **N63** `seance-paid-has-one-owner` | `collectedOnTreatment` and note figures are combined only in `lib/dental-records/seance-paid.ts` |
| `fiche-door-has-one-composer` (extend) | `?addLibre=` built only in `fiche-door.ts` |
| `DentalRecordKindCoverageTests` (new) | every `DentalRecordKind` member is handled by `RecomputeDerived` and the CSV « Type » map |

## Tests

**Unit (xUnit)** — full suite is the gate: `BaseOutputPath=<temp> dotnet test … -c Release`.
- Domain: `MarkAsLibre` with acts throws · libre `Cost` follows `AmountPaid` (ctor and `Update`) · `SetActs` on a
  libre throws · `CompleteAsFiche` flips the kind and re-derives · fiche path unchanged.
- Create: each libre refusal + code · libre 80 → `BillIfPaidAsync` raises a line « Soins dentaires » × 80 and the
  typed note appears nowhere on it · libre « Pour devis » → `CollectIfPaidAsync`, `AmountPaid` 0, no note ·
  `NoVisit` → appointment repository never asked · fiche with zero acts still refused · act-only steps are no-ops.
- Update: `Kind` omitted keeps a libre · libre → fiche · fiche → libre refused · billed libre amount change →
  `ActsChangedCode` with the libre wording · secretary → `correction_requires_doctor`.
- `VisitClosureReader`: libre + issued note → closed · libre at 0 → closed · libre 80 unbilled → Billing step.
- `DisregardVisitsCommand`: a libre counts as work · CSV « Type ».

**Browser (`e2e/`, new rows in `features/e2e-hot-paths/scenarios.md`; money rows tier-0, layer = browser)**
| Row | Scenario |
|---|---|
| LIBRE-01 | patient page → « + Saisie libre » 80 DT espèces → Historique « Payé 80,000 » · la caisse +80 that day · « Reste à payer » unchanged |
| LIBRE-02 | « À clôturer », fiche step → « Saisie libre » → row leaves · RDV « Terminé » |
| LIBRE-03 | « Pour : devis » → devis reste −X · no note raised |
| LIBRE-04 | « Aucun » with an RDV that day → the RDV stays in « À clôturer » |
| LIBRE-05 | « Compléter en fiche » on an unbilled libre → same row with acts · on a billed libre as doctor → note corrected, payments carried |
| LIBRE-06 | delete a libre → caisse −80 · note cancelled, number kept |
| LIBRE-07 | 0 DT libre on an RDV → row closes · no note |

`node e2e/scripts/check-coverage.mjs` green.

## Blast radius (`regression-safety.md` § 1)

| Touched | Consumers | Verdict |
|---|---|---|
| `DentalRecord.SetActs` (now throws on a libre) | Create + Update handlers (only callers) | covered by unit tests |
| `DentalRecord.Cost` derivation | every money read via notes · « À encaisser » · closure · reconcile-money | must re-test (LIBRE-01/02/06, reconcile-money) |
| « Au moins un acte » rule | fiche modal + both handlers | must re-test: a fiche with no act is still refused |
| `UpdateDentalRecordCommand.Kind` (tri-state) | fiche modal saves, fiche-from-text (unmerged branch) | omitted ≠ Fiche — unit test |
| Patient page modal mount | 7 openers listed above | must re-test every opener |
| `PatientUndocumentedVisits` → `PatientHistory` | patient page only | eye pass 320–1440 + 730 px tall |
| `RowActions` fiche step | « À clôturer » | must re-test fiche path unchanged |
| `ActsChanged` wording | fiche modal « Corriger la note » | must re-test on a fiche |
| `DentalRecordDto.Kind` | additive | none |
| Migration | archive restore, PC de secours copy | must re-test (round-trip) |

`regression-safety.md` § 2 shapes hit: replace-whole-list setter (`SetActs`) · tri-state DTO (`Kind`) · a migration.

## Pitfalls

- `xmin` in the scaffolded migration; enum appended, never inserted.
- The typed note must never reach a paper the patient takes: note line, receipt. (CSV is internal: fine.)
- « Aucun » must be sent as `noVisit` — the server otherwise links the day's only RDV and closes it.
- A visit holding a legacy hand-made note → the libre's auto-billing returns `seance_has_note` as a refusal in the
  toast, same as a fiche. Do not delete that note silently.
- `seancePaid`'s sum: verify on a bridged-note séance (`bridged-note-seance-collection`) that no payment is counted
  for two fiches.
- « Mode discret »: the libre form takes money exactly where the fiche modal does; follow the fiche modal.
- Archive / PC de secours: confirm the new column travels (restore round-trip test); add it wherever columns are listed.
- A libre counts as a « séance » in any séance count — deliberate (it documents a visit); act counts are unaffected.
- Odontogram, « Suites à planifier », continuable acts, CNAM: zero acts → nothing; covered by the no-op tests.

## Not in this build

- A total on a saisie libre (a créance from a libre).
- « Saisie libre » on the agenda / RDV window — reached through the patient page and « À clôturer ».

## Order of work

1. Domain + migration + DTO.
2. Both commands + refusals + unit tests (full suite).
3. Web: types · `seance-paid` · sheet · « Historique » band · page routing · « À clôturer » button · Fiches tab cell.
4. N62, N63, composer guard, coverage test, e2e rows.
5. Gate: unit suite · `check:responsive` + `tsc --noEmit` + `npm run build` · `verify-schema` + `reconcile-money`
   before/after · eye pass 320/390/820/1180/1440 and 730 px tall · `/test-in-browser` from the blast-radius table.
6. On ship: `features/saisie-libre/notes.md` + one line under « The clinical loop » in the root `CLAUDE.md`.
