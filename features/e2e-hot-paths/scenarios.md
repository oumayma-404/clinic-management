# Hot-path end-to-end scenarios

**Status:** EXERCISED — the 2026-09-08 pass ran ~95 of these as `e2e/`; see [`findings.md`](findings.md)
**Created:** 2026-09-08
**Companions:** [`coupling-matrix.md`](coupling-matrix.md) — read it first; every *Expected* below is a row in
it. [`findings.md`](findings.md) — what the pass found, including **four rows below that were wrong** and are
corrected in place.

> ⚠️ **Where a row disagrees with the code, the code won.** Four expectations here were written from
> `CLAUDE.md` or from the feature notes and measured wrong: they are struck through and corrected inline,
> each with the reason. A scenario list that keeps its original guess is how a suite grows tests that assert
> the opposite of the product.

Every scenario is written to be executed **twice**: once by hand in a browser (§ « the pass »), then once as
code in the deploy gate. So each one names its route, its trigger and its assertions in a form a Playwright
step can consume without re-deriving anything.

---

## How to read a row

| Column | Meaning |
|---|---|
| **T** | Tier. **0** = money or clinical fact is wrong and nothing says so. **1** = a capability is unreachable or a figure is wrong on one surface. **2** = edge, polish, or a refusal's wording. |
| **Pre** | The state that must exist first. `∅` = any patient will do. |
| **Do** | The gesture. |
| **Expect** | What must be true — **on every coupled surface**, not just the one touched. |
| **Defends** | The named rule or the recorded defect this exists to catch. |

**Mutation discipline** (`.claude/rules/verification.md` § 7): money and clinical records are written in this
pass **because the money paths are what is under test** — but only on the dedicated fixture patients below.
No existing patient's ledger is touched.

---

## § Layer — the rows a wire test cannot hold

> **A scenario is tested where its rule lives.** A wire test posts a body *the test author wrote*, so it proves
> the handler is right about that body and **nothing** about the body the product sends.

Measured 2026-09-11: of the 119 tests in `e2e/`, **21 open a browser**. And every one of the five `fix(...)`
commits landed between the 2026-09-08 pass and 2026-09-11 was a defect no wire test could see. The sharpest is
`24f2883e` — « le total d'un acte modifié depuis le rendez-vous part enfin au serveur »: a price the dentist
typed **never reached the server**. That is money, it is `BOOK-48`, and a wire test of `BOOK-48` would have
passed for every day it was broken, because the wire test sends the price itself.

The criterion for this list is one question: **would a wire test of this row pass while the product was
broken?** If yes, the row is browser-layer. `e2e/scripts/check-coverage.mjs` fails when one of these has a
test and none of its tests drives a page. Rows *not* listed are held perfectly well on the wire — the server
is their authority and the client only displays what it is given.

<!-- LAYER:BROWSER:BEGIN -->

**1 · The value the dentist typed must reach the server.** The client composes the body; the server never sees
what was on screen.
`CAT-08` `CAT-13` · `BOOK-23` `BOOK-24` `BOOK-25` `BOOK-26` `BOOK-27` `BOOK-28` `BOOK-29` `BOOK-41` `BOOK-48` ·
`EDIT-03` `EDIT-04` · `STEP-01` `STEP-08` · `FICHE-06` `FICHE-07` `FICHE-15` `FICHE-18` `FICHE-19` ·
`FEDIT-11` `FEDIT-14` `FEDIT-15`

**2 · A control the client withholds, derives or arms.** Its absence is the assertion, and absence is
invisible on the wire.
`CAT-02` `CAT-14` · `BOOK-30` `BOOK-31` `BOOK-32` `BOOK-33` `BOOK-37` `BOOK-38` `BOOK-43` `BOOK-47` ·
`FICHE-05` `FICHE-12` `FICHE-13` `FICHE-16` `FICHE-17` `FICHE-20` `FICHE-22` `FICHE-23` `FICHE-24` `FICHE-25`
`FICHE-28` · `FEDIT-12` `FEDIT-13` · `PLAN-02` `PLAN-03` · `CONT-08` `CONT-09` · `DONE-04` · `SEAT-11` `SEAT-12` ·
`LIBRE-01` `LIBRE-02` `LIBRE-03` `LIBRE-04` `LIBRE-05`

**3 · A client-side guard against a duplicate, or a refusal that re-enters the save.** Each advisory prompt
re-runs `performCreate` **from the top**; the refs that stop it duplicating live only in the dialog.
`BOOK-05` `BOOK-06` `BOOK-07` `BOOK-10` `BOOK-11` `BOOK-12` `BOOK-13` `BOOK-14` `BOOK-15` `BOOK-16` `BOOK-17`
`BOOK-18` `BOOK-19` `BOOK-20` `BOOK-21` `BOOK-22` `BOOK-35` `BOOK-36` `BOOK-49` `BOOK-50` ·
`EDIT-06` `EDIT-07` `EDIT-09` `EDIT-10` · `FEDIT-18`

**4 · The client resolves which plan or step a gesture attaches to.** `planIdByItem`, `schedulablePlanItems`,
`resolveAttachedPlanId` — and the refusal a wrong resolution produces is the *same sentence* a correct one
produces from a missing field.
`BOOK-39` `BOOK-40` `BOOK-45` `BOOK-46` · `CONT-10` `CONT-11` `CONT-12`

**5 · A rendered read — a figure, a badge, a ring, a sentence.** The DTO can be perfect and the screen still
wrong; `PLAN-01` is the proof (`tsc`, `check:responsive` and `next build` were all green while **every**
`Completed` plan's workspace threw during render).
`PLAN-01` `PLAN-18` `PLAN-19` `PLAN-26` `PLAN-29` `PLAN-30` · `HIST-02` `HIST-03` `HIST-04` `HIST-08` ·
`ODO-03` `ODO-04` `ODO-05` `ODO-06` `ODO-07` · `MONEY-05` `MONEY-09` · `DONE-02` · `STEP-16` ·
`XCUT-05` `XCUT-08` `XCUT-09`

**6 · The client is the only guard there is.** No server fallback exists; the row is a claim about the prefill.
`CAT-03` `CAT-04` · `FICHE-33` `FICHE-34` `FICHE-40` `FICHE-43` `FICHE-44` · `PLAN-27` ·
`STEP-09` `STEP-10` `STEP-11` `STEP-12` `STEP-13`

**7 · The staff chat's own surfaces.** The badge, the frozen quick-message order and the arrival row's three
states are decided in the browser from what the server sends.
`CHAT-01` `CHAT-02` `CHAT-04` `CHAT-05` `CHAT-06` `CHAT-07` `CHAT-09`

**8 · Where the page sends the browser.** A carried form's resume is page state between two loads; nothing reaches
the server.
`CARRY-01` `CARRY-02`

**9 · « Remplir la fiche »: the server reads, the client places.** The reading saves nothing; which card takes
the teeth, which price stays and what « Annuler » restores are decided in `apply-fiche-reading.ts` alone.
`FICHE-45` `FICHE-46` `FICHE-47` `FICHE-48` `FICHE-49` `FICHE-50` `FICHE-51` `FICHE-52` `FICHE-53` `FICHE-54` `FICHE-55` `FICHE-56` `FICHE-57` `FICHE-58` `FICHE-59` `FICHE-60` `FICHE-61` `FICHE-62` `FICHE-63` `FICHE-64` `FICHE-65` `FICHE-66` `FICHE-67`
`FICHE-68` `FICHE-69` `FICHE-70` `FICHE-71` `FICHE-72`

<!-- LAYER:BROWSER:END -->

⚠️ **The markers are load-bearing** — `check-coverage.mjs` reads the block between them, so a row moved outside
silently stops being enforced.

### Fixtures the pass creates

**One patient per test**, named `E2E <label>-<base36 stamp>` (`e2e/lib/fixtures.ts`), so no two tests ever
share a ledger — which matters because half of what is asserted here is a *clinic-wide* total.

They are **not deleted by the run**: a patient carrying money cannot be deleted at all
(`PatientDeletionBlockers`), so a cleanup step would fail on exactly the scenarios that mattered, and a run
that tidies up destroys the evidence a red result needs. On a **shared developer database** they are removed
afterwards with [`e2e/cleanup.sql`](../../e2e/cleanup.sql) — a full pass creates ~65 patients with their
invoices, payments and plans, and those land in the same caisse and « Créances » the developer reads all day.
CI bootstraps an empty database per run and throws it away, so it never needs this.

### Acts used — **found by shape, never named**

⚠️ **This is the correction that cost the most.** The first draft named acts and hard-coded their tarifs, from
the developer's catalogue. Seven tests then failed against a **freshly seeded** one — « Détartrage » was not
60, « Couronne / bridge » had no step called « Empreinte », and « Gingivectomie » *did* carry a 7-day interval.
None of that is a product defect and all of it reads as one.

So a scenario asks the catalogue for a *shape* (`e2e/lib/api.ts`):

| Helper | Asks for |
|---|---|
| `protocolAct(n)` | an act with at least `n` catalogue steps |
| `singleSeanceAct()` | an act with **no** protocol and a non-zero tarif |
| `procedureWhere(what, pred)` | anything else — « carries an interval on step 1 », « stores no interval at all » — failing loudly, naming what it searched for |

A scenario whose shape no act on the database satisfies is reported as **not exercised, with the reason**
(§ 1's third outcome) rather than passing.

For the record, the dev catalogue as measured on 2026-09-08 — 16 of 37 acts carry a protocol:

| Act | Tarif | Protocol |
|---|---|---|
| Consultation / examen bucco-dentaire | 40,000 | `[]` — single séance |
| Détartrage | 60,000 | `[]` |
| Coiffage pulpaire | 30,000 | `[]` — the 30 DT act from the recorded bridge defect |
| Couronne / bridge (par élément) | 500,000 | Préparation · Empreinte · Scellement |
| Implant dentaire | 1 500,000 | Bilan · Pose · … (6 steps) |
| Couronne sur implant | 500,000 | Désenfouissement (**MinDays = 90 on step 1**) · Empreinte · … |
| Gingivectomie | 50,000 | steps with **no `MinDaysAfterPrevious` key** (legacy shape) — ⚠️ **but a freshly seeded catalogue gives it 7 days**, which is exactly why the suite no longer names it |

---

# HP-1 · Types de procédure — the catalogue every protocol comes from

Route `/procedure-types`. Upstream of everything: a protocol here is what makes an act split **by default**.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| CAT-01 | 1 | ∅ | Create an act with a tarif and no steps | Saved `DefaultSteps = []`; booking it offers **no** split notice | baseline |
| CAT-02 | 1 | ∅ | Create an act, then add a 3-step protocol via « Étapes » | Booking it now shows « Traitement en 3 séances » **and the editor**, unprompted | `resolvePlannedProtocols` default |
| CAT-03 | 0 | CAT-02 | Reopen « Étapes », **rename step 2 only**, save | Steps 1 and 3 keep their `MinDaysAfterPrevious`; step 2 keeps **its own** | **the 4-argument copy** — a 3-arg copy erases the interval from *every* step |
| CAT-04 | 0 | « Couronne sur implant » | Open « Étapes », change nothing, save | The 90-day interval on **step 1** survives | same, and MinDays on the *first* step is the case a rank-based rule drops |
| CAT-05 | 1 | « Gingivectomie » (no MinDays key) | Open « Étapes », save unchanged | No interval invented; steps still have none | legacy JSON shape must round-trip |
| CAT-06 | 1 | CAT-02 | Delete a step so 3 → 2 | Catalogue says 2; **an already-booked** appointment's protocol is unchanged | the catalogue is a template, not a live link |
| CAT-07 | 1 | CAT-02 | Add a step so 3 → 4 | Same: existing bookings unchanged, new bookings get 4 | same |
| CAT-08 | 1 | ∅ | Set every step's duration; book the act split | The **booking's** duration = the *first* step's, not the sum of all | duration comes from the séance being booked |
| CAT-09 | 2 | ∅ | Save a protocol with a **blank** step label | Refused, in the dialog, before anything is written | `SetSteps` refuses a blank name |
| CAT-10 | 2 | ∅ | Set a step's `MinDaysAfterPrevious` to 0, and to a negative | 0 accepted (no wait); negative refused | — |
| CAT-11 | 1 | an act **in use** by a live devis | Deactivate it | Still resolves on existing bookings and fiches; absent from new pickers | `list(false)` = active only |
| CAT-12 | 1 | ∅ | Set `ResultingCondition` on an act, book + record it | The odontogramme charts that condition — **only when the act is `Done`** | `ToothChartingRules` |
| CAT-13 | 2 | ∅ | Set the act « per tooth »; record it on 3 teeth | Fiche total = unit × 3; the `/dent · forfait` switch is present | `derivePerTooth` |
| CAT-14 | 2 | ∅ | Kill the API, open `/procedure-types` and the booking dialog | Booking dialog shows the **inline explanation** next to the empty list — not a silent empty catalogue | AC-P3.31 |

---

# HP-2 · Créer un rendez-vous — every scenario

Route `/appointments` → `button[data-size="sm"]:has-text('Nouveau')`.
⚠️ A bare `:has-text('Nouveau')` is a strict-mode violation — a second hidden « Nouveau RDV » exists.

## 2a — The patient half

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| BOOK-01 | 1 | ∅ | Existing patient, one act, valid slot → save | Appointment on the grid; act row with its price; duration = act's | baseline |
| BOOK-02 | 1 | ∅ | « Nouveau patient »: first + last name only, no phone | Patient created, appointment created | the walk-in door: a name alone is enough |
| BOOK-03 | 1 | ∅ | « Nouveau patient » with a **malformed** phone | Refused with `PHONE_ERROR_FR` **before** the patient is created | a number given must be deliverable |
| BOOK-04 | 1 | ∅ | « Nouveau patient » with an international number (+33…) | Accepted; the country is shown | `international-phone-numbers` |
| BOOK-05 | 0 | a patient named « Ahmed Ben Ali » exists | « Nouveau patient » with the same name → the duplicate prompt → **confirm** | **Exactly one** new patient; exactly one appointment | `createdPatientIdRef` — reuse before create |
| BOOK-06 | 0 | BOOK-05 | Same, but the slot is **also** taken → confirm duplicate, then confirm overlap | Still **one** patient, **one** appointment | the same ref, across *two* re-entries of `performCreate` |
| BOOK-07 | 1 | BOOK-05 | Duplicate prompt → **cancel** | No patient created; the form is intact and re-submittable | a question, not a dead end |
| BOOK-08 | 1 | ∅ | Leave the patient unselected → save | « Sélectionnez un patient. » | sync validation |
| BOOK-09 | 2 | ∅ | Open the dialog from a patient's page (« Planifier un rendez-vous ») | That patient is preselected, not the new-patient form | — |
| BOOK-10 | 0 | ∅ | Book a « créneau occupé » (busy slot), then open the dialog again | The second opening offers a **patient** — the switch does not persist | `isBusySlot` was the field missing from the reset list |

## 2b — The slot half (three advisory refusals, each re-entering the save)

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| BOOK-11 | 1 | ∅ | Book in the **past** → the past-time confirm → confirm | Created; the form was never lost | AC-2 |
| BOOK-12 | 1 | ∅ | Book in the past → **cancel** | Nothing created; form intact; time editable | — |
| BOOK-13 | 2 | ∅ | Book the **current** minute | **No** past-time prompt (now is floored to the minute) | booking the current slot is not the past |
| BOOK-14 | 1 | a closed day for the doctor | Book on it → out-of-hours prompt | The prompt **names the closed period** the server objected to | `outsideHoursPrompt` holds the message, not a boolean |
| BOOK-15 | 1 | same-practitioner clash | Try to save | **Blocked** — mirrors the server guard | — |
| BOOK-16 | 1 | other-practitioner overlap | Try to save | Advisory amber hint; save allowed via « Continuer quand même » | — |
| BOOK-17 | 0 | a taken slot **and** a closed day | Confirm the overlap, then the hours | Created **once**; the overlap is **not** asked a second time | grants **merge**, never replace — else a loop |
| BOOK-18 | 1 | ∅ | End time before start time | « L'heure de fin doit être postérieure à l'heure de début » | — |
| BOOK-19 | 1 | ∅ | Duration 0 | « La durée doit être supérieure à 0 » | — |
| BOOK-20 | 1 | ∅ | No date | « Sélectionnez une date. » | — |
| BOOK-21 | 2 | ∅ | Open the dialog at 00:30 Tunisian time | The date pre-fills **today**, not yesterday | `todayLocalIso()` |
| BOOK-22 | 1 | ∅ | Book a busy slot « pour tout le cabinet » vs « pour ce praticien » | The notice states the right scope; a later booking there prompts | — |

## 2c — The acts half

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| BOOK-23 | 1 | ∅ | Add three acts | Duration = the **sum**; total = sum of prices | `durationTouched` false |
| BOOK-24 | 1 | BOOK-23 | Hand-edit the duration, then add a fourth act | The typed duration **survives** | `durationTouched` |
| BOOK-25 | 0 | ∅ | Override an act's price to `120,000` → save → open the fiche | The fiche prefills **120,000**, not the 40,000 tarif | `AgreedCost` must be threaded — the fiche re-prices from the **catalogue** |
| BOOK-26 | 0 | ∅ | Type `12O` (letter O) as a price → save | Refused: « Corrigez le prix d'un acte… » — **not** booked at the tarif | `agreedCostOf` reads it as null and would silently use the tarif |
| BOOK-27 | 1 | ∅ | Type a price, then **change the act** | The price follows the **new** act's tarif unless it was hand-typed | `applyProcedure`'s « ce n'est pas cet acte » bug |
| BOOK-28 | 1 | ∅ | Add a **custom** (non-catalogue) act name | Accepted; no catalogue provenance; price left to the dentist | — |
| BOOK-29 | 1 | ∅ | Remove all acts | Save allowed (a visit may have no act yet) | — |
| BOOK-30 | 2 | busy slot | — | The acts section is **absent** (no patient ⇒ no clinical act) | — |

## 2d — Multi-séance acts: the split-by-default path

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| BOOK-31 | 0 | ∅ | Pick « Couronne / bridge » **before** picking the patient | « Traitement en 3 séances » **and** the séance editor both render | the reported field defect: the sentence rendered above **no control** |
| BOOK-32 | 0 | ∅ | « Nouveau patient » (walk-in) + a protocol act | Same — the editor renders with no patient id yet | that mode has no id until save |
| BOOK-33 | 0 | an existing appointment | Open **« Modifier »** with a protocol act | Opens **unsplit** (« Cet acte se fait normalement en N séances ») **with** « Répartir en N séances » under it; pressing it renders the séance editor and its way back | the edit dialog never passed the prop, for everyone, always. ⚠️ Opens unsplit since `ecd8f131` — split-on-reopen turned moving an implant visit into a new treatment |
| BOOK-34 | 1 | BOOK-31 | Save | A **`Draft`, un-numbered** treatment exists with 3 steps; the appointment holds **step 1** | `materialiseTreatments` at save |
| BOOK-35 | 0 | BOOK-31 | Save, hit the slot-taken confirm, confirm | **One** treatment, not two | `createdPlansRef` — both dialogs re-run the save from the top |
| BOOK-36 | 0 | BOOK-31 | Same with the **out-of-hours** confirm; then with **past-time** | One treatment each time | same ref, all three confirmations |
| BOOK-37 | 1 | BOOK-31 | « Tout faire en une séance » → save | **No** treatment created; one plain appointment | `plannedProtocol = null` |
| BOOK-38 | 1 | BOOK-31 | Delete every step in the editor | That **is** « une seule séance » — `[]` is never stored | `plannedProtocol` tri-state |
| BOOK-39 | 0 | ∅ | Two protocol acts (crown **and** implant) on one booking | Only the **first** is followed; the other's card **says which act holds the slot** | one `TreatmentPlanId` per appointment; `resolveAttachedPlanId` refuses two |
| BOOK-40 | 0 | BOOK-39 | Say « une seule séance » on the crown | The **implant** becomes followable — the crown's answer did not freeze it | `setPlannedProtocol` writes over **`value`**, not the resolved list |
| BOOK-41 | 1 | BOOK-31 | Rename a séance in the editor, then save | The treatment's step carries the typed label | — |
| BOOK-42 | 1 | BOOK-31 | Blank a séance's name → save | Refused **in the dialog**, before the walk-in has a record | else `SetSteps` refuses on the *treatment*, half-made |
| BOOK-43 | 1 | BOOK-31 | « Réinitialiser » after editing | Back to the catalogue's protocol; the reset control is then hidden | `canReset` |
| BOOK-44 | 0 | BOOK-31 | Merely **open** the edit dialog on a protocol act and close it | The appointment's **duration is unchanged** | derived on render, **never** seeded by an effect — the edit dialog's `onChange` also resets `durationTouched` |
| BOOK-45 | 1 | a devis with outstanding acts | Use « Actes du devis » | Every outstanding act offered; picking one links the **step** | — |
| BOOK-46 | 0 | a plan whose **first** act is `Done` (a priced continuation) | Book from « Actes du devis » | The **bookable** act is offered, not `items[0]`; the save is **not** refused | `schedulablePlanItems` / `planIdByItem` — never `plan.items[0]` |
| BOOK-47 | 1 | a plan step suggestion applies | Open the dialog | **At most one** notice renders (plan suggestion wins) | AC-5 of the continuation spec |
| BOOK-48 | 1 | ∅ | Edit an act's price inside « Actes du devis » | It saves to the **treatment**; the échéancier re-spreads server-side | the act is priced once |
| BOOK-49 | 0 | a fiche billed on a note, partly paid | « Continuer un traitement » → the past séance's « Continuer » card (or « Suite d'une séance précédente… ») → « Prix du reste » → **Annuler** the booking | **No devis**, no appointment, and the séance is still offered as continuable | the devis is minted by the SAVE (`materialiseTreatments`), never by the dialog's own press |
| BOOK-50 | 0 | BOOK-49's arrange | Same, but **save** the booking | Exactly one devis, numbered + `Accepted`, and the appointment carries its id | `planIdByItem` merged from the materialiser, else « Le plan de traitement est requis pour lier l'acte. » |
| BOOK-51 | 1 | a cabinet with 2+ active dentists | Book a patient with no « Praticien » | Refused: « Choisissez le praticien de ce rendez-vous… » (`practitioner_required`) — in the dialog **before** the request, and by the server | cabinet-de-groupe US-1: an RDV with no dentist blocks every chair, can't announce « Patient arrivé » and credits a secretary's fiche to nobody |
| BOOK-52 | 1 | ∅ | « Créneau occupé » → Praticien « Tout le cabinet » → save | Booked with **no** dentist, blocking every chair | the dialog pre-picks a dentist, so « Tout le cabinet » is the way back to a cabinet-wide block |
| BOOK-53 | 1 | a cabinet with ONE active dentist | A secretary books a patient | The dentist is filled in — by the dialog, and by the server for any surface that sends none | 90 of 121 secretary RDV on prod named no dentist |

---

# HP-3 · Le modal de rendez-vous (édition)

Route `/appointments?appointmentId=<guid>` — opens the modal directly.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| EDIT-01 | 1 | any appointment | Change the time → save | Moved; acts untouched | baseline |
| EDIT-02 | 0 | an appointment with 3 acts | Change **only the status** (to `InProgress` — ⚠️ **not** `Confirmed`, which is legacy-only and refused by design: « withdrawing a confirmation » has no clinical meaning) | **All three acts survive** | `{ status }` alone would drop every act — tri-state DTO |
| EDIT-03 | 0 | an appointment with 3 acts | Remove one act → save → reopen | Exactly two; prices intact | `SetProcedures` replaces the whole list |
| EDIT-04 | 0 | an act with a negotiated `AgreedCost` | Reopen, save with no change | The negotiated price **survives** | a saved `procedures` list omitting prices restores every act to its tarif |
| EDIT-05 | 0 | an appointment at its slot's start minute | Open the modal, wait past the minute boundary (`AppointmentProgressJob` writes), press Enregistrer | Saved — **no** « modifié par quelqu'un d'autre » | `VersionBeforeAutoAdvance` + `AutomaticWriteInterceptor` |
| EDIT-06 | 0 | a real 409 (two browsers) | Save in the stale one → refusal → **click « Recharger »** → save again | The second save **succeeds** | `useConflict` — a bare `setError` is poisoned for good (6 refusals over 81 min, recorded) |
| EDIT-07 | 1 | EDIT-06 | After the 409, press Enregistrer again **without** reloading | Still refused, and the message still offers « Recharger » | the refusal must not go silent |
| EDIT-08 | 1 | an appointment linked to a devis step | Change the act to a different one | The devis link is dropped or moved coherently — never left naming the old step | — |
| EDIT-09 | 1 | ∅ | Reschedule to a taken slot / closed day / the past | The same three advisory prompts as BOOK-11/14/15 | one guard set, two dialogs |
| EDIT-10 | 0 | BOOK-33 | Confirm an overlap in the **edit** dialog | The escape hatch does **not** close the window; a second refusal **is** said | `bd524516` |
| EDIT-11 | 1 | ∅ | Open the modal on a phone (390) | **One** scroller, not two | `9fa55b9b` — and the guard that stops the next one |
| EDIT-12 | 1 | a « Séance passée » appointment | Open it | Editable; status shown correctly | `appointment-elapsed-status` |
| EDIT-13 | 1 | ∅ | Cancel an appointment | Off the agenda; the linked devis step is released, not consumed | `SetNull`, not cascade |
| EDIT-14 | 2 | an appointment with a Google-synced event | Move it | The sync pushes (asymmetric) | — |

---

# HP-4 · Éditer les sous-étapes — **from all four places**

There are exactly four editors of a step list, and they must not disagree.

| # | Editor | Reached from | Edits |
|---|---|---|---|
| A | `ProcedureTypeStepsDialog` | `/procedure-types` → « Étapes » | the **catalogue template** |
| B | `AppointmentProtocolEditor` | inside the acts picker, in **both** booking dialogs | the **planned** séances of one booking |
| C | `PlanItemStepsDialog` | `/treatment-plans/[id]` → the act row's control | the steps of a **live devis act** |
| D | `ContinueSessionDialog` | the booking dialog's continuation notice | the **two** generated steps of a continuation |

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| STEP-01 | 0 | a live devis act with 6 steps, intervals set | **C**: rename step 3, save | Every other step's `MinDaysAfterPrevious` survives | `SetTreatmentPlanItemStepsCommand`'s recorded defect — the client sent the field all along |
| STEP-02 | 0 | STEP-01 | Reload; check the recall worklist | The implant is **not** reported abandoned | the symptom the wiped interval produced |
| STEP-03 | 0 | a devis act with steps 1–2 `Done` | **C**: try to delete step 1 | Refused — recorded work cannot be removed | `HasDeliveredWork` per act |
| STEP-04 | 1 | same | **C**: add a step 7 | Added; progress bar re-reads; « Traitements en cours » updates | — |
| STEP-05 | 1 | same | **C**: reorder steps | Order persists; the *done* ones stay done and keep their fiches | — |
| STEP-06 | 0 | a step whose fiche is on a **live** note | **C**: detach that step | Refused with `Snapshot.Remedy` — **the remedy that exists** (avoir for the whole remaining amount if money was collected, else cancel) | the refusal that survived the avoir it demanded |
| STEP-07 | 0 | STEP-06 | Issue the full avoir, retry the detach | **Succeeds** | `IsSpent`, not `RepresentsItsPlan` alone |
| STEP-08 | 1 | a plan act with steps | **C**: change an interval to 0, then to 400 days | Both accepted; the échéance/recall reads follow | — |
| STEP-09 | 0 | ∅ | **B** in create, **B** in edit, **C**, and **A** on the same act | All four show the **same** step list shape and the same field set | four editors, one contract |
| STEP-10 | 1 | ∅ | **B**: edit séances, then « Réinitialiser » | Back to the catalogue's protocol — **A**'s content is the source | — |
| STEP-11 | 1 | ∅ | **A**: change the catalogue after **B** has planned a booking | The booking's plan is **unchanged**; the next booking gets the new one | template, not link |
| STEP-12 | 1 | a continuation | **D**: leave the label blank | « Séance suivante » — never inferred from a catalogue protocol | nothing knows how the finished work was divided |
| STEP-13 | 1 | a continuation | **D**: type a label → then edit it in **C** afterwards | Editable in the ordinary steps dialog | both steps are editable afterwards |
| STEP-14 | 0 | a **cancelled** plan | **C**: try to edit steps | Refused: « Les étapes d'un plan annulé ne peuvent pas être modifiées. » | — |
| STEP-15 | 1 | a `Completed` plan | **C**: open the steps dialog | Read-only or refused — never a silent no-op | — |
| STEP-16 | 2 | **B** with 6 séances at 320 px | — | The frise is readable, one line per séance; **no** disclosure mode | 515 px at 1440 / 843 px at 390 was the defect |

---

# HP-5 · La fiche de séance — création

Route `/patients/<id>?addRecord=1&appointmentId=<id>`.

## 5a — A simple fiche (no devis)

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-01 | 1 | booking with 1 act, no plan | Open the fiche | The act is prefilled: name, teeth, **price** | `applyAppointment` |
| FICHE-02 | 0 | booking with **3** acts | Open the fiche | **All three** cards are proposed | one card showed one act's money for a visit booked for three — the others were never billed |
| FICHE-03 | 1 | FICHE-02 | Delete one card | Deleted, and **offered back** (it is an ordinary card) | an act not performed is removed, not never mentioned |
| FICHE-04 | 1 | FICHE-02 | Delete **all** cards | A blank card remains — never a surface with no way to start | `REMOVE_ACT` |
| FICHE-05 | 2 | ∅ | Press « Ajouter un acte » twice quickly | **One** blank card, not two | a trailing blank **is** the card being asked for |
| FICHE-06 | 1 | ∅ | Type « Total = 600 » with 3 blank acts | Split **evenly**, 200 each, exact to the millime | `distributeSessionTotal`, integer millimes |
| FICHE-07 | 1 | 3 priced acts | Type a new « Total » | Split **proportionally**; largest-remainder handles the odd millimes | ties go to the bigger act |
| FICHE-08 | 0 | ∅ | Set « Payé » **greater** than the acts total | Refused `dental_record_payment_exceeds_cost` — **the save does not happen** | it once saved 999 DT against a 40 DT act, no invoice, and displayed the money as collected |
| FICHE-09 | 1 | ∅ | Set « Payé » = total → save | Note d'honoraires raised; success toast **names the number and the amount** | `Billed` outcome |
| FICHE-10 | 0 | ∅ | Set « Payé » = 0 → save | Fiche saved; **no** invoice; toast says nothing was collected | `NotCollected` is a legitimate outcome, not an error |
| FICHE-11 | 0 | ∅ | Set « Payé » = **half** the total → save | Note raised for the **full** total, payment for the half; « Créances » shows the rest | the partial-payment path |
| FICHE-12 | 0 | ∅ | Record the fiche with `InterventionDate` = **two days ago**, « Payé » > 0 | The caisse movement lands on **that day**, not today | `PaidOn = record.InterventionDate` |
| FICHE-13 | 0 | ∅ | Pay by **cheque** (number, bank, due date) | Appears in « Chèques à encaisser »; **not** under « dont espèces » | it was a hard-coded `Cash` |
| FICHE-14 | 1 | ∅ | Pay by cheque with no number | Refused or flagged — a cheque has an identity that travels with the money | L8 slice A |
| FICHE-15 | 1 | ∅ | Save with a **custom** act name and no price | Saved at 0 **with a warning**, not blocked | — |
| FICHE-16 | 1 | ∅ | Tap teeth on the chart with **one** act card | That card takes them (it is armed on arrival) | — |
| FICHE-17 | 1 | ∅ | Tap a tooth with **several** cards and none armed | The chart **asks for a card** — nothing is guessed | no unambiguous owner |
| FICHE-18 | 1 | a per-tooth act on 3 teeth | — | Total = unit × 3; the `/dent · forfait` switch is shown | `derivePerTooth` |
| FICHE-19 | 1 | FICHE-18 | Switch to « forfait » | Total = the unit alone; the intent is **locked** | touching the switch locks intent |

## 5b — A fiche of a sub-step (the devis-carried path)

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-20 | 0 | booking on step 1/3 of a 500 DT crown | Open the fiche | ~~the field is `readOnly`~~ → **there is no price field at all**; the card reads « Aucun honoraire sur cette séance. Cet acte est chiffré une fois, sur le traitement. » | the act is priced once, on the treatment. `act-card.tsx:278` **withholds** the input — a card reading « 0,000 DT » « is the third of the séance's zeros and it says nothing ». **`CLAUDE.md` is stale on this** |
| FICHE-21 | 0 | FICHE-20 | Overtype the 0 via the DOM / the API | The server **imposes 0** anyway (`Cost` **and** `UnitCost`) | `PlanCarriedActPricing` — the fiche is the screen that creates the money and asked nobody |
| FICHE-22 | 0 | FICHE-20 | — | « Total » and « Payé » are **withheld** — the séance is wholly on the treatment | `seanceIsWhollyOnTreatment`, structural (**all named acts carried**), never `grandTotal === 0` |
| FICHE-23 | 0 | a **mixed** séance: crown step 1 (carried) + a 60 DT détartrage | Type « Total = 150 » | The **carried** act stays 0; only the détartrage takes the money — it is **not** under-billed by a share given to an act that cannot hold it | `distributeSessionTotal` filtered on `isActNamed` alone |
| FICHE-24 | 0 | FICHE-23 | — | « Total » / « Payé » **are** shown (not every act is carried); the crown's price field alone is withheld | the display rule is **per act**, the total rule is **per séance** |
| FICHE-25 | 0 | FICHE-20 | Enter « Encaissé sur le traitement » = 200 → save | 200 on the **devis** échéancier, one caisse movement; « Payé » untouched and **not** folded in | a **second** money field |
| FICHE-26 | 0 | a **`Draft`** followed treatment | Collect 200 on it | The devis **number is minted** (a Draft has no échéancier and la caisse cannot see one) | `CollectOnTreatmentCommand` |
| FICHE-27 | 0 | FICHE-26 | Check « Solde patient » and « Créances » | The minted plan carries debt for the **quoted** total — not for a total nobody quoted | `OpenStatusFromWork` keys on `Number is null` |
| FICHE-28 | 0 | FICHE-25 | Enter more than the treatment's remaining | **Disabled**, not turned into « Corriger » | `overCollectedOnPlan` disables — unlike `overpaid` |
| FICHE-29 | 0 | step 1/3 | Save | The devis step is marked done; the plan goes `InProgress`; « Traitements en cours » lists it | `AdvanceAfterWorkRecorded` |
| FICHE-30 | 0 | step 1/3 | Save | **The odontogramme charts NOTHING** — the act is not `Done` | seven live rows charted from a step 1 of 2, three claiming implants that did not exist |
| FICHE-31 | 0 | step 1/3 with an open « à traiter » on those teeth | Save | The diagnosis is **still there** — the work is not finished | `ClearDiagnosesForTreatedTeethAsync` moved with the charting rule |
| FICHE-32 | 0 | step **3/3** | Save | **Now** the chart asserts the end state; the diagnosis clears; the plan auto-`Completed` | the two changes are one change |
| FICHE-33 | 0 | teeth 16, 36 entered on **step 1**, absent from step 3's fiche | Save step 3 | The chart still names 16 and 36 — **but only because the fiche's own prefill carried them**. The server charts what the last fiche *sends* and has **no fallback**, so this must be exercised in a **browser**, never on the wire | `TreatedToothNumbers` — with the chart written at the END, teeth entered early would chart **nothing at all**. ⚠️ The whole guard is client-side |
| FICHE-34 | 1 | step 2/3 | Open the fiche | The chart is **prefilled with the teeth the last séance treated**, not with the devis line's (often empty) | a devis line is very often an « acte général » |
| FICHE-35 | 0 | a séance closing **two** steps | Save | Both marked; the « is this the last step » question is answered by the **aggregate** | never derived from the step's rank |
| FICHE-36 | 1 | an act booked **whole** (no steps) | Save its first fiche | It finishes immediately and charts | an act with no protocol goes Planned → Done |
| FICHE-37 | 0 | a **hand-typed** devis line (no `ProcedureTypeId`) on a **single-act** fiche | Save | The act is zeroed (unambiguous) | — |
| FICHE-38 | 0 | a hand-typed devis line on a **multi-act** fiche | Save | **Nothing** is zeroed — left for the dentist, not guessed | silently un-billing the wrong act is worse |
| FICHE-39 | 0 | a crown carried by a devis **and a second independent crown** the same day on another tooth | Save | Only **one** act is zeroed | `PlanCarriedActPricing`'s deliberate bound; `markBilledOnPlan` matches the same way |

## 5c — Le bridge (le seul acte qui charte deux états)

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-40 | 0 | « Couronne / bridge » on 14, 15, 16 | Mark **15** as pontique → save (act `Done`) | 14 and 16 chart as **piliers**, 15 as **pontique** | one act, one devis line, right total — and three abutments with no pontic is anatomically impossible |
| FICHE-41 | 0 | FICHE-40 | — | The odontogramme draws the travée over the **marked** span only | it used to draw one across the run, which made it look deliberate |
| FICHE-42 | 0 | the same act with **no** pontique marked | Save | Charts **exactly as before** the feature | what makes it safe against every existing row |
| FICHE-43 | 0 | a **cantilever** (pontique past the last abutment) and a **pier** (crowned mid-span) | Mark them | Correct in both — roles are **never** inferred from position | 12·11·21 sorts to 11·12·21, so « the middle one » is the wrong tooth |
| FICHE-44 | 1 | FICHE-40 | Reopen the fiche | The pontique marks are restored | `ponticToothNumbers` round-trips |

## 5d — « Remplir la fiche » (la séance écrite ou dictée)

The server reads the text (`POST …/dental-records/read-text`); `apply-fiche-reading.ts` puts it on the open
fiche. ⚠️ A test takes the server's reading as its oracle and never names a catalogue act: the reader matches
whatever the clinic's catalogue holds.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-45 | 0 | a new fiche, no RDV | Type « Détartrage, compo 36 MOD, Augmentin 1g 2 fois par jour pendant 6 jours » → « Remplir la fiche » | One card per act the server read, the obturation on **36** with faces **M · O · D**; « Prescription » opens on the Augmentin line; **nothing is saved yet** | the reading goes through the fiche's own reducer, so every fiche rule applies |
| FICHE-46 | 0 | FICHE-45 | « Enregistrer la séance » → re-read | The saved fiche holds both acts, 36 + MOD on the obturation, and its ordonnance names Augmentin | the filled fiche is sent like a hand-made one |
| FICHE-47 | 0 | a booking with the obturation at an **agreed** price | Open its fiche → fill « compo 36 » → save | **One** obturation — the booked card took 36 — at the **agreed** price | a second card bills twice; the fill never re-prices a booked act |
| FICHE-48 | 1 | FICHE-45 | « Annuler » in the box | The fiche is back as it was: no act named, no note, no prescription line; the text is back in the box | `undo` restores every part the fill moved — and it is pressable over the open fiche, which a toast is not |
| FICHE-49 | 1 | a new fiche | Fill « patient anxieux, revoir dans 2 semaines » | No act; the words are in « Notes de séance », verbatim | nothing the doctor wrote is lost, and a plan is never an act |
| FICHE-50 | 0 | a booking on step 1 of a devis act (FICHE-20) | Fill « <the act's own name> 16 MO » → save | Still **one** card, still « Inclus dans le traitement » with no price field; the saved act carries the faces at **0** | the fill must not add a priced second card for an act the treatment prices |
| FICHE-51 | 1 | a fill | Type a word in a note of « Notes de séance » | « Annuler » is no longer offered; the typed word stays | an undo offered after a hand edit would revert that edit too |
| FICHE-61 | 1 | a new fiche | Fill the séance → press elsewhere on the fiche → fill « patient anxieux… » → « Annuler » | The field empties but the words stay under it (« Votre texte »), past the work elsewhere; two fills are two entries, oldest first; « Annuler » takes the last one out of the list and back into the field | the doctor checks the fiche against the words they wrote or dictated, and the words are never in two places |
| FICHE-62 | 0 | a numbered devis « Implant » on 36, a new fiche, no RDV | Fill « Première séance d'implant sur la 36 » → save | The result line names « séance « <its first séance> » »; the band follows the treatment; one implant card, « Inclus dans le traitement »; the saved fiche carries the line and **séance 1** is the one linked to it, séance 2 untouched | « première séance d'implant » is a séance of the treatment, never the whole act |
| FICHE-63 | 0 | the same devis, a new fiche | Fill « Deuxième séance d'implant sur la 36, total 300, payé 200 » | Séance 2 named; « Encaissé sur le traitement » = 200,000 and « Payé » empty; « Total 300 » held (« les actes sont payés sur le traitement, gardé en note ») and in the notes; nothing saved | « payé » lands on the field the séance actually collects on, and a total with no own act is never invented |
| FICHE-64 | 0 | no treatment | Fill « Détartrage, total 120, payé 50 » → save | « Total » 120,000, « Payé » 50,000; the saved act costs 120 and the fiche's payé is 50 | « total X » changes the fiche's total, and both figures reach the save |
| FICHE-65 | 1 | no treatment | Fill « Première séance d'implant sur la 36 » | No implant card; « … : aucun traitement en cours pour cet acte, gardé en note »; the words in the notes | the fiche cannot start a treatment, and a séance is never recorded as the whole act |
| FICHE-66 | 1 | no treatment | Fill « Détartrage, payé 500 » | « Payé » empty; « … plus que le total de la séance (… DT) » held; the words in the notes | a payé the séance cannot hold is said, never typed into « Payé » |
| FICHE-67 | 1 | two implant devis, on 36 and on 46 | Fill « Deuxième séance d'implant » → « Annuler » → fill « … sur la 46 » → save | First: « plusieurs traitements en cours, choisissez-le sur la fiche », band untouched; then the band names 46 and the saved fiche carries the 46 line | the line is chosen by the teeth, and never guessed |
| FICHE-68 | 1 | a visit booked on séance 1 of the implant | Fill « Deuxième séance d'implant sur la 36 » → « Annuler » → fill « Première séance … » | First held: « cette séance est prévue pour « <séance 1> » », one card; then séance 1 taken | the booked visit says which séance this is |
| FICHE-69 | 1 | a devis, a new fiche | Fill séance 2 + « payé 200 » → « Annuler » | The band as it opened, « Encaissé sur le traitement » as it was, one blank card, the text back in the box | « Annuler » restores the link, the séance and the money the fill moved |
| FICHE-70 | 1 | FICHE-65 at 320 × 700 | Fill | The held line ends inside the fiche; no sideways scroll in its body | a held line is read on a phone too |
| FICHE-71 | 1 | a devis, a new fiche | Link it by hand (« Choisir ») → delete its card → « Remettre » → « Sans traitement » | The carried card appears, comes back carried, and is released | the band's own actions, which the fill now shares, still work by hand |
| FICHE-72 | 1 | a visit with an act at an agreed price | Delete its card → the « Aussi prévu » chip | The card is back at the agreed price | the chip's action, which the fill now shares, keeps the negotiated price |

### The deployment's own model (hosted, off by default)

The API runs against `e2e/fiche-ai-stub.mjs`, which answers what each test registers; the server still re-reads
the answer and checks it against the doctor's words. Skipped where `CLINIC_FICHE_AI_STUB` is unset.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-52 | 0 | the worker spells « Ogmentin » as « Augmentin » | Fill « Ogmentin 1g 2 fois par jour pendant 6 jours » → « Ajouter » on the suggestion | Before « Ajouter »: the words in the notes, **no** médicament on the fiche. After: the Augmentin line in « Prescription », the note gone, **nothing saved** | a model's guess never reaches a patient's record without the doctor's tap |
| FICHE-53 | 1 | FICHE-52 | « Annuler l'ajout », then « Annuler le remplissage » | The suggestion goes first (line gone, note back, row offered again), then the fill (text back in the box, suggestions withdrawn) | undo is last-in, first-out: each step restores its own snapshot |
| FICHE-54 | 1 | the worker answers 500 | Fill the misspelt line | `/suggest` is a **400** `fiche_ai_failed`; no row, no toast; the fill and its note stand | a failure says nothing, and is never a 5xx the browser reads as « outcome unknown » |
| FICHE-55 | 1 | the worker answers after 4 s | Fill → « Annuler le remplissage » before the answer | The request is aborted; no suggestion appears, even after the worker would have answered | an answer for words that are gone would offer work for notes nobody kept |

### The deployment's own speech worker (hosted, off by default)

The API runs against `e2e/speech-stub.mjs`, which writes out whatever each test registers. The recording is
uploaded over the API (a driven Chrome has no microphone); everything after the draft is the browser's.
Skipped where `CLINIC_SPEECH_STUB` is unset.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FICHE-56 | 0 | a ready dictation of « Détartrage, compo 36 MOD. Augmentin … »; « patient anxieux » typed in the box | « Remplir la fiche avec la dictée » → save | One card per act the server reads from the draft; the draft leaves; the box still holds what was typed; the worker was primed with « Séance dentaire. » + this cabinet's act names (≤ 560 characters, never the patient); nothing marked until the save, used after it; the dictated words stay on screen under the box | a dictation fills the fiche through the same reader as typed text, and its draft is never lost before a save |
| FICHE-57 | 1 | FICHE-56's dictation, filled | Type in the box → « Annuler le remplissage » → fill the box with the dictated text → save | The acts go; the dictated words come back **after** the typed ones; no second draft; the box's fill uses the dictation, so the save marks it | an undone dictation is the box's to fill, and is never marked used while its words are off the fiche |
| FICHE-58 | 1 | a dictation filled into a new fiche | Escape → « Abandonner » → reopen the fiche | « Abandonner les modifications ? » asks first; nothing is marked; the draft is offered again | a fiche dropped without saving loses no dictation |
| FICHE-59 | 1 | a dictation the worker fails to write out (the stub answers 503), still waiting | Open the fiche → « Retirer » on the waiting row → reopen the fiche | The row leaves at once; the server no longer offers it; it does not come back | a worker that is down never leaves a dictation stuck on the patient |
| FICHE-60 | 1 | the fiche's availability read says the worker does not answer | « Dicter » | « Le service de dictée ne répond pas… » is stated; nothing is recorded; no dictation reaches the server | three minutes are never spoken to a worker that cannot hear them |

---

# HP-6 · Éditer une fiche

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| FEDIT-01 | 1 | an unbilled fiche | Change a tooth → save | Saved; chart and history follow | baseline |
| FEDIT-02 | 0 | an unbilled fiche, « Payé » 50 of 100 | Raise « Payé » to 100 | The existing note is **topped up** — **no second note** | idempotent by delegation; a fiche is re-saved routinely |
| FEDIT-03 | 0 | a **billed** fiche | Change an act's price | Refused `dental_record_acts_changed_after_billing`, **pre-commit** — the save did **not** happen | a refusal after a post-commit save leaves the fiche permanently disagreeing with its note |
| FEDIT-04 | 0 | FEDIT-03 | Press « Corriger » on the refusal | Opens the avoir path; after it, the séance re-bills | `IsCorrectable` — exactly these two codes |
| FEDIT-05 | 0 | a billed fiche that collected 80 | **Lower** « Payé » to 50 | Refused `dental_record_payment_lowered`, naming the note and the 80 | money on a numbered document cannot be un-received by retyping |
| FEDIT-06 | 1 | FEDIT-05 | Press « Corriger » | Offered (this code **is** correctable) | — |
| FEDIT-07 | 0 | a fiche whose note is **cancelled** | Re-save with a payment | Refused `dental_record_invoice_not_live`; **no second note** is raised silently | A-1 — two notes for one séance and nobody can say which the patient holds |
| FEDIT-08 | 1 | FEDIT-07 | Use « Facturer cette intervention » | A fresh note **is** raised (this is the non-silent path) | `IsAutomatic = supersedesInvoiceId is null` |
| FEDIT-09 | 0 | a fiche whose note is **fully credited** | Re-save with a payment | Same refusal — `IsSpent` covers the avoir case | a credit note leaves the invoice `Paid` |
| FEDIT-10 | 0 | a fiche paid by cheque, **cheque banked** | Change the séance's date | Refused `dental_record_payment_banked` | L4 |
| FEDIT-11 | 0 | a 3-act fiche | Save after editing **only the note text** | All three acts and their prices survive | `SetActs` regenerates every act id — there is no before/after identity to diff |
| FEDIT-12 | 1 | a reopened fiche with **one** act | Open it | The act is **armed** so the chart can edit its teeth on arrival | — |
| FEDIT-13 | 1 | a reopened fiche with several acts | Open it | **Nothing** armed | — |
| FEDIT-14 | 0 | a reopened per-tooth act | Open it | Pricing intent is **read, never re-derived** from the teeth | a cost of 0 is also how a courtesy act is recorded |
| FEDIT-15 | 1 | a reopened act at 90,500 | Open it | The field reads « 90,500 » (not « 90.5 ») and accepts that form back | `formatAmount` |
| FEDIT-16 | 0 | a billed fiche | Delete it | The note is **cancelled, number kept**, payments voided, lines detached; the séance re-records on a new note and la caisse holds the act **once** | `DentalRecordDeletionReversal` — reversed in `c8fb6e2f` (production: delete → re-save collected 160 DT for an 80 DT act) |
| FEDIT-17 | 0 | a fiche linked to a devis step | Delete it | The step is un-marked; the plan's status recomputes; the chart's assertion is withdrawn | — |
| FEDIT-18 | 1 | ∅ | Trigger a 409 on a fiche save | « Recharger » offered; the second save succeeds | `useConflict`, every version-round-tripping form |
| FEDIT-19 | 2 | after a successful « Corriger » | — | The « Corriger » link **clears once it has arrived**, not before | `9c9e2f6d` |

---

# HP-7 · La page traitement (le workspace du devis)

Route `/treatment-plans/[id]`.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| PLAN-01 | 0 | a **`Completed`** plan (every séance recorded) | Open the workspace | It **renders** | `primaryAction` is a `useMemo` running during render and calling the `const` confirm openers — declared above them, every `Completed` plan threw and the workspace failed entirely, invisible to `tsc`, `check:responsive` and the build |
| PLAN-02 | 1 | each of Draft / Accepted / InProgress / Completed / Cancelled | Open each | **One** primary action + a « ⋯ » menu — never seven controls of equal weight | `primaryAction` derives the one act (mint → bill → resume) |
| PLAN-03 | 0 | a **followed** (Draft, un-numbered) treatment | — | « Annuler » is **absent** — it was refused every time it was pressed | `Cancel` throws « Un brouillon se supprime… », and the remedy lived only on `/treatment-plans` |
| PLAN-04 | 0 | a Draft with **recorded séances** | Press « Supprimer le brouillon » | **Refused** — the cascade takes the acts and their step rows while the fiches survive attached to nothing | `CanBeDeleted` asked only the status; `RemoveItem` had refused `HasDeliveredWork` per act all along |
| PLAN-05 | 1 | a Draft with **no** recorded work | Delete it | Deleted; no number consumed | — |
| PLAN-06 | 1 | a Draft | « Éditer le devis » / mint | Number assigned, gapless; status `Accepted` | `DevisNumbering` |
| PLAN-07 | 0 | PLAN-06 | — | **One** lump-sum échéance dated at the acceptance instant, `IsAutoRaised = true` | a ledger container, not a promise |
| PLAN-08 | 0 | PLAN-07 | Look at the échéance the next day | **Not** « En retard » | 25 of 27 unpaid rows were flagged, cancelled and already-invoiced ones included |
| PLAN-09 | 0 | a hand-typed échéancier dated **today** | Look at it tomorrow | It **is** late — a date a dentist typed is a promise | the distinction is **stored**, not guessed |
| PLAN-10 | 0 | PLAN-08 | « Réviser l'échéancier » | `IsAutoRaised` **cleared** — revising is a dentist settling on the dates | `Revise` clears it; `RespreadSchedule` sets it |
| PLAN-11 | 1 | an Accepted plan | Revise to a total ≠ the plan's | Refused: « Le total des échéances doit être égal au coût total planifié » | — |
| PLAN-12 | 1 | an Accepted plan | Empty the échéancier | Refused: « L'échéancier ne peut pas être vide sur un devis accepté. » | — |
| PLAN-13 | 0 | an Accepted plan | « Modifier les actes et les prix » (amend) | Named for what it edits — **not** « Éditer le devis » beside « Modifier le devis » | two near-identical French labels for two very different acts |
| PLAN-14 | 0 | a plan **bridged** to a live note | Amend to add an act | **Refused** in as many words: « acts added afterwards would be invisible in every balance » | `AmendTreatmentPlanCommand` |
| PLAN-15 | 0 | a plan act already `Done` | Remove it from the devis | Refused: « Cet acte est déjà réalisé et ne peut plus être retiré du devis. » | — |
| PLAN-16 | 0 | a followed treatment | « Arrêter le traitement » then « Reprendre le traitement » | It comes back as a **`Draft`** — **not** an `Accepted` devis with a null number and a live créance | the recorded defect, exactly |
| PLAN-17 | 1 | a stopped treatment | Check « Traitements en cours » and the recall worklist | Absent from both; not reported as abandoned | — |
| PLAN-18 | 0 | a plan with 3 fiches of one implant | Read the séance history | « Implant dentaire / Pose de l'implant · étape 3 / 6 » — **not** three identical rows | three fiches read as three implants |
| PLAN-19 | 0 | a séance of that implant that collected **nothing** | Read its row | « — », **with the treatment badge kept** | keying on `collectedOnTreatment > 0` left it reading « 0,000 DT · 0,000 DT », indistinguishable from a free visit while the treatment showed 1 500 outstanding |
| PLAN-20 | 1 | a plan with several payments on one échéance | Read the échéancier | **One line per payment** | `ae78cce4` |
| PLAN-21 | 0 | ∅ | Open « Traitements en cours » **the day** a treatment is created | It is **listed** — `item.Status == Planned` **with steps** counts | a filter on `InProgress` hid it on exactly the day it was created |
| PLAN-22 | 0 | PLAN-21 | — | An act with **no** protocol and status `Planned` is **not** listed | `Steps.Any()` is what keeps the widening honest |
| PLAN-23 | 0 | a mix of booked / unbooked / due steps | Read the list | The three groups are **contiguous**, not interleaved | the « is this séance booked? » subquery must answer **exactly** what `TreatmentsInProgressReader` answers — per **step**, with **no** « from today » floor (an `AwaitingClosure` visit is still a standing booking) |
| PLAN-24 | 0 | a followed treatment older than 14 days | Read the recall worklist | **Not** « devis présenté, jamais répondu » — a quote that cannot exist | `Accept` is the only writer of `Number`; `RecallWorklistRules.IsUnanswered` |
| PLAN-25 | 0 | this week's followed treatments | Read the dashboard | **Not** counted under « Devis en attente de réponse » | `CountUnansweredDraftsAsync`; the identical premise was corrected in `RecallWorklistRules` and this copy was missed |
| PLAN-26 | 0 | an « Extraction simple » quoted on **13 and 43**, first séance recorded on a fiche naming **13, 27, 36, 37, 43** | Read the odontogramme | « Traitement en cours » rings **13 and 43 only** | `teethUnderTreatment` reads the devis **line** first; the union put rings on three teeth with no treatment |
| PLAN-27 | 1 | PLAN-26 | Open the next fiche | Its chart seed prefers the teeth actually **worked on** — the **opposite** priority, deliberately | `openPlanItems` |
| PLAN-28 | 1 | a devis | « Devis PDF » and « Envoyer par e-mail » | Both in the « ⋯ » menu; the PDF carries the number and the acts | — |
| PLAN-29 | 2 | a plan act row | The steps control and the row's own 44 px overlay | Neither covers the other | `plan-act-row` z-order note |
| PLAN-30 | 2 | the workspace at 320/390/820 | — | One scroller; the header's one action + menu fit | — |

---

# HP-8 · La suite d'un acte non terminé

`ContinueRecordedActCommand` — « cette séance est la suite de celle du 12 août ».

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| CONT-01 | 1 | a recorded act, **no** note | Continue it, no extra money | A 2-step plan: « 1re séance » **marked done against the fiche that evidences it**, « Séance suivante » open. The plan owns the act's fee | — |
| CONT-02 | 0 | a recorded act on a **live** note, **no** extra money | Continue it | The note is **attached** to the plan (`AttachToTreatmentPlan`) | without the link a 1 000 DT bridge already invoiced is claimed **twice** — 200 by the note, 1 000 by the devis |
| CONT-03 | 0 | a **30 DT coiffage on a live note**, continued at **10 DT** | Continue with `RemainingWorkCost = 10` | The note is **NOT attached**; the billed act sits on the devis at **0**; the devis owes the **10** alone | the measured defect: the balance read **0** |
| CONT-04 | 0 | CONT-03 | Read « Solde patient », « Créances », la caisse, the dashboard | The 30 is on the note, the 10 on the devis, **and both are visible** | `BilledPlanIds` drops a bridged plan **whole** |
| CONT-05 | 0 | a recorded act on a **`Draft`** note | Continue it | ~~not attached~~ → it **is** attached, and correctly: `RepresentsItsPlan(Draft)` is false, so the plan keeps the whole balance and pricing the first act 0 there would lose the 30 to save the 10 | gated on `RepresentsItsPlan`, **never** on « is there a note » |
| **CONT-05b** | **0** | CONT-05 | **Issue that Draft note** | The 10 DT of new work is **still readable** in « Solde patient » and « Créances » | ❌ **CONFIRMED DEFECT** — the balance drops 40 → 30 while the plan still reports 40. The status is read at continuation time and a Draft's is not final; issuing it makes `BilledPlanIds` drop the plan whole. See [`findings.md`](findings.md) § 1 |
| CONT-06 | 0 | CONT-05 | — | The 30 is **not** lost to a 0-pricing | the Draft case would lose the 30 instead of saving the 10 |
| CONT-07 | 0 | an act with **800 collected of 1 000** | Continue it | The 800 is **never replayed** onto the plan; the 200 stays on its note | a plan installment posts its own caisse movement — 1 600 in the till for 800 received |
| CONT-08 | 1 | CONT-07 | Read the continuation notice | It **states** the money: « Acte prévu à 1 000,000 DT · 200,000 DT restent dus sur la note F-… » | stated, never moved |
| CONT-09 | 0 | CONT-07 | — | **Nothing** is prefilled into « Montant du travail restant » | that field keeps its one meaning: **new work only** |
| CONT-10 | 1 | a continuation plan | Book its second séance | Bookable; `planIdByItem` includes it even though act 1 is `Done` | BOOK-46's twin |
| CONT-11 | 0 | a continuation with a **priced** remainder | Book the continuation | The **second** act is offered, not `items[0]`; the save is not refused with « Le plan de traitement est requis pour lier l'acte. » | `attachPlanAct`'s own doc said « never `plan.items[0]` » since the day it was written |
| CONT-12 | 1 | ∅ | Continue the same act **twice** | Refused / excluded — an act already on a devis raises no second offer | else a second devis over the same work |
| CONT-13 | 1 | a multi-act fiche | Continue **one** act | Only that act; the others are untouched | the flag is per act |
| CONT-14 | 1 | ∅ | Cancel the irreversibility confirmation | **No** devis created | the notice alone creates nothing |
| CONT-15 | 2 | `GetContinuableActsQuery` | Open the list | Every recent act offered (so a forgotten tick is not a dead end) | — |
| CONT-16 | 1 | ∅ | Tick « Acte non terminé » on an act card, save | ~~`isUnfinished` is SPEC ONLY~~ → **it shipped on 2026-09-11.** `DentalRecordAct.IsUnfinished`, `GetUnfinishedActsQuery`, `ContinuableActDto.IsUnfinished`, migration `20260911161617_AddDentalRecordActIsUnfinished`. The card reads « Il faudra une autre séance. L'acte passe dans « Suites à planifier » ; **aucun montant n'est modifié**. » | the row said « not implemented » for three days after it was |
| CONT-17 | 0 | CONT-16 | Save the fiche | The act's money is **unchanged** — ticking « non terminé » is a *flag*, never a re-pricing | the card promises it in as many words |
| CONT-18 | 1 | CONT-16 | Read « Suites à planifier » | The act is listed; `GetUnfinishedActsQuery` is its one reader | — |
| CONT-19 | 1 | CONT-16 | Continue that act | Offered; the continuation path prices only the **new** work | `CONT-09` |
| CONT-20 | 1 | CONT-16 | Untick it and re-save | It leaves « Suites à planifier »; nothing else moves | a flag is reversible |
| CONT-21 | 0 | an act already continued onto a devis | Tick « non terminé » | ❓ Offered twice, or excluded? `ContinuationTracking` counts an act on any non-cancelled plan as taken — the two lists must not disagree | `CONT-12`'s twin |

⚠️ `features/unfinished-act-continuation/` still has **no `notes.md`**, so the spec's nine acceptance criteria
are not yet catalogued here. CONT-17…21 are the rows derivable from the code as it stands; the rest is the
next section to derive.

---

# HP-9 · Clôturer un traitement

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| DONE-01 | 0 | a plan with **unrealised** acts | « Terminer » (`POST /complete`) | **Refused**, nothing moves — « Arrêter le traitement » owns that case | reversed in `135b5c73`: closing over unfinished work left the patient owing for séances nobody would do |
| DONE-02 | 1 | DONE-01 | Read the confirmation | « Les N actes non réalisés resteront non réalisés — la clôture ne les valide pas » | — |
| DONE-03 | 0 | a plan whose **last step** just landed | Save that fiche | Auto-`Completed`, and that path **does** assert everything is done | `Complete(leaveUnrealisedActs: false)` |
| DONE-04 | 0 | DONE-03 | — | The « Terminer » button is **not rendered** (already completed) | why DONE-01 had no reachable success case |
| DONE-05 | 0 | a plan with money outstanding, every séance recorded | Auto-clôture | Money **untouched**; the créance survives | « Terminé » means the work is over, not that the patient has paid |
| DONE-06 | 1 | an already-`Completed` plan | « Terminer » again | « Ce traitement est déjà clôturé. » | — |
| DONE-07 | 1 | a `Completed` plan | « Reprendre » | Back to `InProgress`/`Accepted` **with its number** | `Reopen` — only a terminated devis may be resumed |
| DONE-08 | 0 | DONE-07 | — | A **followed** (un-numbered) treatment resumed does **not** become `Accepted` | PLAN-16's rule, on the other door |
| DONE-09 | 1 | a `Completed` plan | Try to add a séance | « Ce devis est clôturé : il ne peut plus recevoir de séance. » | — |
| DONE-10 | 1 | a `Cancelled` plan | Try to amend / pay / re-step | Refused, each with its own sentence | — |
| DONE-11 | 0 | DONE-03 | Read the odontogramme | **Now** the end states are asserted | charting is gated on the act, not the plan — verify both |
| DONE-12 | 1 | DONE-03 | Read « Traitements en cours » and the dashboard | Gone from both | — |

---

# HP-10 · Les chemins de l'argent

## 10a — Facture / note d'honoraires

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| MONEY-01 | 0 | 3 fiches billed in sequence | Read `/factures` | Numbers are **gapless** and sequential | `DevisNumbering` / invoice numbering retry |
| MONEY-02 | 0 | a note with a payment | Try to cancel it | **Refused** — `Invoice.CanCancel` refuses a note carrying a live payment | and this is why the avoir is the only remedy |
| MONEY-03 | 0 | MONEY-02 | Issue an avoir for the **whole** collected amount | The note is `IsSpent`; the work becomes correctable | a **partial** avoir leaves the note still billing |
| MONEY-04 | 0 | MONEY-02 | Issue a **partial** avoir, then retry the correction | Still refused — and the message says a partial avoir does not suffice | `Snapshot.Remedy` |
| MONEY-05 | 1 | a note | « Corriger » (`correct-invoice-dialog`) | Goes **through the fiche**; a lowered amount is **not** refused | `6ce9b31d` |
| MONEY-06 | 1 | a Draft invoice | — | It **represents nothing**: the plan keeps its own balance | `RepresentsItsPlan(Draft) == false` |
| MONEY-07 | 1 | ∅ | Bill a fiche manually via « Facturer cette intervention » | Same guards as the automatic path (its own backstop) | two implementations, **one** sentence and one code each |
| MONEY-08 | 0 | a fiche billed **and** its plan bridged | Read « Solde patient » | Counted **once**, through the invoice | `BilledPlanIds` |
| MONEY-09 | 1 | ∅ | Read an invoice PDF / detail modal | Lines name the fiche's acts and the séance | `DentalRecordInvoiceLines` |
| MONEY-10 | 2 | a séance re-billed after a cancellation | — | It legitimately has both notes; the **live** one speaks for it | `LoadAsync`'s « a live note beats a cancelled one » |

## 10b — La caisse

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| MONEY-11 | 0 | fiche payment + installment payment + expense, same day | Read `/caisse` | All three as movements; the day's total is their sum | one authority |
| MONEY-12 | 0 | a payment at **00:15 Tunisian time** | Read that day and the previous | It appears in **exactly one** | `LastTickOfLocalDayUtc`, not `EndOfLocalDayUtc` |
| MONEY-13 | 0 | a payment at **23:45** | Same | Exactly one | same |
| MONEY-14 | 0 | cash / cheque / virement / carte | Read « dont espèces » and the by-method breakdown | Each under its own method | L8 slice B |
| MONEY-15 | 0 | a cheque payment | Read « Chèques à encaisser » | Present, with its number, bank and due date | a cheque has somewhere to be chased |
| MONEY-16 | 1 | MONEY-15 | Mark it banked | Leaves the chase list; the séance can no longer be redated | `SetInstallmentPaymentBanked` / `dental_record_payment_banked` |
| MONEY-17 | 1 | ∅ | Void an installment payment | Off the caisse and the échéancier; the plan's outstanding rises | `VoidInstallmentPaymentCommand` |
| MONEY-18 | 1 | ∅ | Read « Extrait de caisse » | A **read**, matching the ledger row for row | `caisse-extrait` |
| MONEY-19 | 0 | ∅ | Run `dotnet run -- reconcile-money` before and after this whole pass | Exit **0** both times (or the same pre-existing drift) | the class of defect it exists to find |

## 10c — Créances, solde patient, paiement partiel

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| MONEY-20 | 0 | fiche total 100, « Payé » 60 | Read « Créances » and « Solde patient » | **40** owed, in both, identically | one rule, every read |
| MONEY-21 | 0 | MONEY-20 | Re-save the fiche with « Payé » 100 | The note is **topped up**; the créance clears; **one** note | FEDIT-02 |
| MONEY-22 | 0 | a devis 1 000, échéancier 4×250, 2 paid | Read the outstanding | 500 | `Outstanding` derived from the schedule |
| MONEY-23 | 0 | MONEY-22, then the plan is bridged to a note | Read every money surface | The plan is dropped **whole**; the note carries all of it | the all-or-nothing bridge |
| MONEY-24 | 0 | a **`Draft`** plan with a hand-built échéancier | Read « Créances » | **Zero** — a Draft carries no debt, including its échéancier | `CarriesDebt(Draft) == false` |
| MONEY-25 | 0 | a devis with a payment | Cancel it; void the payment; cancel again | First cancel **refused** (live money); after the void it cancels, owes **zero** in « Créances » and « Solde patient », and takes no new payment | `EnsureNoLiveMoney` (`135b5c73`) — a cancellation over collected cash rewrites closed caisse days |
| MONEY-26 | 0 | a bridged plan whose collections were carried onto the invoice | Read la caisse | Counted **once**, on the invoice track | the deliberate reversal — counting the plan too would double them |
| MONEY-27 | 1 | ∅ | Record an installment payment of 0 or negative | Refused: « Le montant encaissé doit être supérieur à 0. » | — |
| MONEY-28 | 1 | ∅ | Record an installment payment on a **non-accepted** plan | Refused: « Le plan doit être accepté pour enregistrer un paiement. » | — |
| MONEY-29 | 0 | a patient with a note **and** an independent devis | Read « Solde patient » | The sum of the two, each once | — |
| MONEY-30 | 1 | ∅ | Read the reimbursement estimate (CNAM) | ⚠️ **No surface — withdrawn.** The read is still served; see `features/cnam-ui-withdrawal/notes.md`. Kept rather than deleted: it is tier-1 and untested, so `check-coverage` is unaffected either way, and the row is what a re-enablement would test against | L10 |

---

# HP-11 · L'odontogramme

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| ODO-01 | 0 | every FICHE-30/32/40/42/43 case | Read the chart after each | As specified there | the charting rules |
| ODO-02 | 1 | a diagnosed tooth | Diagnose « à traiter », then record the treating act | The diagnosis clears **when the act is `Done`** | — |
| ODO-03 | 1 | a treatment in progress | — | The « traitement en cours » ring is on the **devis line's** teeth | PLAN-26 |
| ODO-04 | 1 | ∅ | Switch dentition (adult / child) | Numbering and layout follow | `DentitionRules`, `dentition-view-switch` |
| ODO-05 | 1 | ∅ | Switch the odontogramme view (acts / conditions) | Both read the same underlying rows | `odontogram-view-switch` |
| ODO-06 | 2 | a tooth with many acts | Open the tooth editor popover | The panel **fits and scrolls**; its heading is on screen | 394 px of room, 590.8 px allowed, a 428 px panel at `y = -35` — `popover.tsx` lacked the cap `select`/`dropdown-menu` had, for 77 call sites |
| ODO-07 | 2 | the odontogramme card at 320/390 | — | The card **fits in a screen** | `a1f51fbb` |
| ODO-08 | 1 | ∅ | Delete the fiche that charted a state | The assertion is withdrawn | FEDIT-17 |

---

# HP-12 · L'historique des actes / la fiche patient

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| HIST-01 | 0 | 3 fiches of one implant | Read the history | Three rows naming their **step and rank**, one treatment | PLAN-18 |
| HIST-02 | 0 | a séance that collected nothing on a 6-visit implant | — | « — » with the treatment badge | PLAN-19 |
| HIST-03 | 1 | a mixed séance | — | Both acts listed with their own money | — |
| HIST-04 | 1 | a patient with a live treatment | Open the patient file | The treatment is **at the head** of the file | `49743aba` |
| HIST-05 | 1 | ∅ | Read « Actes du devis » and the patient plans strip | Same acts, same statuses as the workspace | — |
| HIST-06 | 1 | an undocumented visit | Read the patient file | Listed in « Historique » as « à compléter », with « Remplir la fiche » and « Saisie libre » | `patient-history` |
| HIST-07 | 1 | a visit with a fiche | Read « À clôturer » | It has left the worklist | `VisitClosure` |
| HIST-08 | 2 | the actions column at tablet width | — | Present; a strikethrough means **one** thing | `59b5392e` |

---

# HP-13 · Transversal

| Id | T | Do | Expect | Defends |
|---|---|---|---|---|
| XCUT-01 | 0 | Every paged list: page 1 → 2 → 1 | No row shown twice, none skipped | every paged read orders on a unique column last (`.ThenBy(x => x.Id)`) |
| XCUT-02 | 0 | Search with an accent and without (« Gharbi » / « gharbi ») | Both find the row — the search is a **database** question | `SearchTerm` + `SqlSearch`'s `unaccent`; filtering an already-cut page reports « aucun résultat » |
| XCUT-03 | 0 | Open a picker / a money **total** | Reads everything — `paging: null` is a first-class case, not a very large page | — |
| XCUT-04 | 0 | Two browsers on the agenda; save in one | The other refreshes (SignalR `/hub/clinic`) | `RealtimeBroadcastBehavior`; a new `Features/<Area>` emits a key `clinic-hub.ts` must declare |
| XCUT-05 | 1 | Apply a filter, copy the URL, open it fresh | The screen **seeds the same keys** it emits | `useUrlFilters` writes and never reads — 3 instances, invisible to `tsc` and `check:responsive` |
| XCUT-06 | 1 | Take an API error on each hot path | French in the UI, branch on a **code** | `graceful-error-handling`; never recover an outcome by matching French prose |
| XCUT-07 | 0 | The whole pass, then `dotnet run -- verify-schema` | Exit 0, no drift | — |
| XCUT-08 | 1 | Every screen touched, at 320 / 390 / 820 / 1180 / 1440 | Usable; 44 px targets on a **coarse pointer**; tables have a card form; heavy dialogs become sheets in `dvh` | `.claude/rules/frontend-web.md` |
| XCUT-09 | 1 | Any page, scrolled below the fold | **No third scrollbar** onto blank space | a scroll container must be `relative` or it does not clip its `absolute` children — `sr-only` **is** `position: absolute` (1168 px on the dashboard at 1440×900) |

---

# HP-14 · **Défaire** — the inverse of every writer

> Added 2026-09-11. **The generator this section comes from:** every one of the eight writers in
> `coupling-matrix.md` § 1 has an undo, and on 2026-09-11 **not one of them had a test**. HP-1…HP-13 are
> entirely a catalogue of things going *forward*.
>
> The rule this section applies: **for every forward scenario, everything `coupling-matrix.md` says the writer
> moved must move back — or the undo must be refused with a remedy that exists.** A surface that moved forward
> and does not move back is the same silent-failure shape as one that never moved at all, and it is worse,
> because the screen that shows it was right five minutes ago.

## 14a — Supprimer une fiche de soins (`DeleteDentalRecordCommand`)

The widest blast radius in the product (§ 2, eleven surfaces) run backwards. `AdminOrDoctor` only — a
secretary cannot reach any of these.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| DEL-01 | 1 | an unbilled fiche, one act, no devis | Delete it | Gone from the historique; the visit returns to « À clôturer »; the caisse is unchanged | baseline for the whole section |
| DEL-02 | 0 | DEL-01's fiche charted « Couronne » on 16 | Delete it | The odontogramme **no longer asserts the crown** — `ToothState` is child-of-record and the FK cascades | the chart must not outlive its evidence |
| DEL-03 | 0 | tooth 16 carried « à traiter », the fiche treated it | Delete the fiche | ❓ **OPEN QUESTION, and the likeliest real defect in this section.** `DentalRecordLinker.ClearDiagnosesForTreatedTeethAsync` **deletes** the diagnosis row on save (`DentalRecordLinker.cs:80`); nothing restores it. So the tooth reads **healthy**: the treatment assertion is withdrawn by cascade and the request for the work is gone with it. Measure it, then decide whether the right shape is a soft-delete of the diagnosis or a refusal | the fiche save destroys a row the delete cannot rebuild |
| DEL-04 | 0 | a fiche carrying **step 2 of 3** of a devis act | Delete it | The step returns to « à planifier »; the act recomputes to `InProgress` with 1 of 3 done; the plan is **not** left `Completed` | `DetachPlanActsAsync` walks **steps first** — a stepped act only takes its own `LinkedDentalRecordId` on the last step, so an act-level loop alone never sees it |
| DEL-05 | 0 | a fiche carrying the **last** step, plan auto-`Completed` | Delete it | The plan **reopens** — a devis must never stay closed against evidence that is gone | the handler's own comment; `UnmarkItemStep` → `OpenStatusFromWork` |
| DEL-06 | 0 | a **`Stopped`** plan, one of whose fiches is deleted | Delete it | It stays `Stopped`, and « Reprendre le traitement » stays on the header | `StatusFollowsTheWork` — re-deriving here strands the acts the stop parked, with no route back |
| DEL-07 | 0 | a **`Draft`** (followed) treatment | Delete one of its fiches | It stays a `Draft` — never promoted to `Accepted` by a correction | the same predicate; an un-numbered plan must never wear a debt-bearing status |
| DEL-08 | 0 | a **billed** fiche, note issued, 60 of 120 collected | Delete it | **It SUCCEEDS and undoes its money**: the payment is voided and the note **cancelled, number kept**, its line still naming what it billed | reversed in `c8fb6e2f` — `InstallmentPayment.DentalRecordId` is the collection's idempotence key, so the old « note survives » let delete → re-save collect the same act twice |
| DEL-09 | 0 | DEL-08 | Read la caisse, « Créances », « Solde patient » | **All agree** after the delete: 0 owed on both balances, the patient out of « Créances », the 60 **out of la caisse** (a cancelled note leaves the extrait) | the silent shape every money defect here has had — one surface moves and the other three do not |
| DEL-10 | 0 | a fiche whose note was paid by **cheque, already banked** | Delete it | ❓ Refused, or the cheque leaves « Chèques à encaisser » — never a banked cheque chasing a séance that is gone | `dental_record_payment_banked`'s premise |
| DEL-11 | 0 | a fiche that collected on a **treatment** (`AmountCollectedOnPlan`) | Delete it | ❓ Does the échéancier's collected amount come back down? The money reached the plan through `CollectOnTreatmentCommand`, which the delete does not consult | a second money field, and a second ledger |
| DEL-12 | 1 | a fiche linked to an **appointment** | Delete it | The visit is « à documenter » again, not « documentée » | `VisitClosure` |
| DEL-13 | 1 | a fiche emitting an **ordonnance** | Delete it | The ordonnance **survives** — the paper may be in the patient's hand, and `DeleteMedicalDocumentCommand` is its own gesture | « elle n'efface jamais » |
| DEL-14 | 2 | ∅ | Delete as a **secretary** | Refused — 403 | `AdminOrDoctor`, audit defect A-12 |
| DEL-15 | 0 | a **bridge** fiche on 14·15·16 with a pontique on 15 | Delete it | All three rows go, and the travée with them — never a half-drawn bar | `BridgeGroupId`; one bridge mark per tooth |

## 14b — Annuler un rendez-vous

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| DEL-16 | 0 | a booking that **materialised** a 3-séance `Draft` treatment | Cancel it | The treatment **survives** (the patient still needs the crown) and its step returns to « à planifier » — `TreatmentPlanWorkflowProjection.IsLive` excludes a cancelled booking | verified in `TreatmentsInProgressReader.cs:48` — the reader asks the rule rather than re-stating it |
| DEL-17 | 0 | DEL-16 | Read « Traitements en cours » and the devis workspace | **Both** say « à planifier » for that step — they must not disagree about the same visit | the reader's own stated reason for existing |
| DEL-18 | 1 | DEL-16 | Re-book that step | Bookable; no second treatment is created | `createdPlansRef` / `schedulablePlanItems` |
| DEL-19 | 1 | a booking with reminders queued | Cancel it | Unsent reminders **voided**; the post-visit review removed | `VoidForAppointmentAsync`, `CancelPostVisitReviewAsync` |
| DEL-20 | 1 | a **cancelled** booking | Reactivate it | Reminders re-enqueued; the step is booked again | `becameReactivated` |
| DEL-21 | 0 | a booking whose fiche is already recorded | Cancel it | ❓ Refused, or the fiche stands and the money with it — a cancelled visit that produced a note is a contradiction somebody must own | — |
| DEL-22 | 1 | a booking carrying a **negotiated** `AgreedCost` | Cancel, then reactivate | The negotiated price survives both | `SetProcedures` replaces the whole list |

## 14c — Défaire l'argent

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| DEL-23 | 0 | an échéance payment of 250 | Void it | Off la caisse **and** off the échéancier; the plan's outstanding rises by 250; « Créances » and « Solde patient » both follow | `VoidInstallmentPaymentCommand` — « this was never received » |
| DEL-24 | 0 | DEL-23 | Read the day's caisse total | It **falls** by 250 — a voided row is not merely flagged | one authority |
| DEL-25 | 0 | an issued note with a live payment | Cancel it | **Refused** — `Invoice.CanCancel` excludes an invoice holding a non-voided payment | and this is why the avoir is the only remedy |
| DEL-26 | 0 | an issued note with **no** payment | Cancel it | Cancelled; number and lines kept; « Créances » drops it; the séance may be re-billed from « Facturer cette intervention » | `IsAutomatic = supersedesInvoiceId is null` |
| DEL-27 | 0 | a note bridged to a plan, then cancelled | Read every money surface | The plan comes **back** into « Créances » and « Solde patient » — `BilledPlanIds` drops only a *live* note | the bridge is all-or-nothing **in both directions** |
| DEL-28 | 0 | a **Draft** note | Delete it | Deleted, not cancelled; no number consumed; nothing else moves | « un brouillon se supprime » |
| DEL-29 | 0 | a full avoir over a note | — | The note is `IsSpent`; the work is correctable; the plan it bridged is **still** dropped (the note exists) | `IsSpent` ≠ `RepresentsItsPlan` |
| DEL-30 | 1 | a voided payment | Void it again | Refused, or inert — never a second reversal of one row | — |

## 14d — Défaire le clinique

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| DEL-31 | 0 | a stepped act with 2 of 3 séances done | « Détacher la fiche » | The **last** done step alone is released; the act reads « En cours · 1 sur 3 faite »; the dialog and the toast say **which séance** was released — never a flat « Prévu » | `detachOutcome`; `TreatmentPlanItem.Unmark` undoes by rank |
| DEL-32 | 0 | DEL-31 on a fiche a **live** note bills | Detach | Refused with `Snapshot.Remedy` — the avoir for the whole remaining amount, or cancel | a refusal whose remedy is unreachable is worse than none |
| DEL-33 | 0 | DEL-32, after the full avoir | Retry the detach | **Succeeds** | `IsSpent`, not `RepresentsItsPlan` alone — the guard that survived the avoir it demanded |
| DEL-34 | 0 | DEL-31 | Read the `dentalRecordId` the row offers next | It points at the **same** fiche, captured **before** the call — not « Enregistrer la fiche », which opens a *second* fiche for one visit | the pointer the detach clears is the only one the devis had |
| DEL-35 | 1 | a charted tooth condition | Remove it from the odontogramme | Removed; any act that asserted it is untouched | `RemoveToothConditionCommand` |
| DEL-36 | 1 | a diagnosis « à traiter » | Remove it, then record the treating act | Nothing is double-cleared and nothing errors | — |

---

# HP-15 · **Arrêter** — `Stopped`, the status the catalogue barely had

> `TreatmentPlanStatus.Stopped` exists because « Arrêter » used to write `Completed`, so a stopped treatment
> wore the badge « Terminé » and « Reprendre » was unreachable everywhere. It is **closed clinically and open
> financially** — the delivered work is owed. That pair is why it needs its own section: every money read and
> every worklist has to classify it, and a status neither `IsLive` nor `CarriesDebt` names drops out of both
> with no error.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| STOP-01 | 0 | an `InProgress` plan, 2 of 5 acts done, 400 DT outstanding | « Arrêter le traitement » | Status `Stopped`; the 3 unrealised acts are **parked**; `TotalPlanned` re-spreads to the delivered work | `Stop` |
| STOP-02 | 0 | STOP-01 | Read « Créances » and « Solde patient » | The delivered work is **still owed** — `CarriesDebt(Stopped)` is true | closed clinically, open financially |
| STOP-03 | 0 | STOP-01 | Read « Traitements en cours » and the recall worklist | **Absent from both**; not reported abandoned | `IsLive(Stopped)` is false |
| STOP-04 | 0 | STOP-01 | « Reprendre le traitement » | Back to `InProgress`/`Accepted` **with its number**, and the parked acts **restored** | `Reopen` restores before it asks — and deliberately does **not** consult `StatusFollowsTheWork` |
| STOP-05 | 0 | STOP-01 | « Détacher la fiche » on one of the delivered séances | It stays `Stopped` and « Reprendre » stays on the header | ⚠️ the recorded defect: it wrote `InProgress`, withdrew « Reprendre » in the same breath, and left the parked acts outside `ActiveItems`, `TotalPlanned` and every count with **no route back** |
| STOP-06 | 0 | STOP-01 | Save a protocol on one of its acts (`SetItemSteps`) | Same — `StatusFollowsTheWork` is consulted by **three** writers, and this is the save button of the dialog hosting the step-level « Détacher » | the third writer is the one that hides |
| STOP-07 | 0 | a **followed** (`Draft`, un-numbered) treatment | « Arrêter » then « Reprendre » | It comes back a **`Draft`** — not an `Accepted` devis with a null number and a live créance for a total nobody quoted | `OpenStatusFromWork` keys on `Number is null` |
| STOP-08 | 1 | a `Stopped` plan | Try to add a séance | Refused — the aggregate refuses a new séance on a closed treatment | — |
| STOP-09 | 1 | a `Stopped` plan | Record an échéance payment | ❓ Allowed (the money is owed) or refused (« le plan doit être accepté ») — the two rules disagree on their face, and `MONEY-28` asserts the refusal for a non-accepted plan | the pair that has to be settled |
| STOP-10 | 1 | a `Stopped` plan | Read the dashboard's « Devis en attente de réponse » | Not counted | `CountUnansweredDraftsAsync` |
| STOP-11 | 1 | a `Stopped` plan with a booked future séance | — | ❓ Is the booking cancelled, kept, or left claiming a step of a stopped plan? | — |

---

# HP-16 · **Inachevé** — the visit that never happened, the quote nobody answered

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| INACH-01 | 0 | a booking whose slot has passed, no fiche | Wait for `AppointmentProgressJob` | `AwaitingClosure` — « séance passée », the presence question and nothing else | a `Completed` visit can still legitimately be « à clôturer » |
| INACH-02 | 0 | INACH-01 | Read « Traitements en cours » | The step still counts as **booked** — an `AwaitingClosure` visit is a standing booking, and there is **no « from today » floor** | the subquery must answer exactly what the reader answers, or the list groups by one rule and sorts by another |
| INACH-03 | 1 | INACH-01 | Read « À clôturer » | Listed, with what it still owes: a fiche, an encaissement | `VisitClosureRules` |
| INACH-04 | 1 | INACH-01 | Mark « rien à facturer » | Leaves the worklist claiming nothing about the clinical record | `MarkNothingToBillCommand`; « une séance quitte la liste sans rien prétendre » |
| INACH-05 | 1 | several elapsed visits | « Ne plus suivre ces visites » | `DisregardVisitsCommand` — they leave, the money is untouched | — |
| INACH-06 | 0 | a `Draft` devis presented 20 days ago, never answered | Read the recall worklist and the dashboard | « devis présenté, jamais répondu » — **only for a numbered quote**. A **followed** treatment older than 14 days must not appear | `Accept` is the only writer of `Number`; the identical premise was fixed in `RecallWorklistRules` and missed in `CountUnansweredDraftsAsync` |
| INACH-07 | 0 | a 6-step implant whose step 3 was done 90 days ago, nothing since | Read the recall worklist | Reported as stalled — **and only because the interval is intact** | the 4-argument copy: a wiped `MinDaysAfterPrevious` made a healthy implant read as abandoned |
| INACH-08 | 1 | a continuation started (`ContinueRecordedActCommand`), its second séance never booked | Read every surface | The devis exists and owes its remainder; the act is offered as bookable; it is **not** offered as continuable again | `ContinuationTracking` counts an act on any non-cancelled plan as taken |
| INACH-09 | 1 | a fiche saved with **no act at all** | Save | Allowed (a visit may have no act); no note; the visit leaves « à documenter » | `FICHE-29`'s twin on the empty side |
| INACH-10 | 1 | a patient with a live treatment who never returns | Read the patient file | The treatment is at the head of the file, with its next step named | `49743aba` |

---

# HP-17 · **Refaire** — the second time

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| REDO-01 | 0 | a crown on 16 recorded and charted | Record a **second** crown on 16 months later | Both fiches stand; the odontogramme shows the **newest**; the historique shows two | one bridge mark per tooth, the newest, resolved **before** grouping |
| REDO-02 | 0 | a bridge on 14·15·16, then redone | Record the second | Two `BridgeGroupId`s, **one** travée drawn — never a merged five-unit bar | the adjacency scan must not re-merge grouped teeth |
| REDO-03 | 0 | a séance billed, its note cancelled, then re-billed | Read the patient's money | It legitimately has **two** notes; the **live** one speaks for it; « Solde patient » counts it once | `LoadAsync`'s « a live note beats a cancelled one » |
| REDO-04 | 0 | an act already carried by a devis | Continue it a **second** time | Refused or excluded — an act already on a devis raises no second offer | else a second devis over the same work |
| REDO-05 | 1 | a treatment `Completed`, then `Reopen`ed, then completed again | Read « Traitements en cours » and the dashboard | Correct after each transition; no row stuck from a previous state | — |
| REDO-06 | 1 | the same patient booked twice the same day | Record both fiches | Two visits, two fiches, two notes; la caisse shows both on that day | — |
| REDO-07 | 1 | « Ajouter un acte » pressed twice quickly on a fiche | — | **One** blank card — a trailing blank *is* the card being asked for | `FICHE-05` |

---

# HP-18 · Messagerie interne du cabinet (`features/staff-chat`)

Colleagues are created over `POST /users` and never sign in: the suite has one session, and a second context
would end it. Who rings, « Je m'en occupe » and « Vu par » are held by the domain tests and the browser pass.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| CHAT-01 | 1 | a secretary account | « Messages » → her conversation → write and send | The bubble shows; the server's conversation holds it; the sender's own badge does **not** move | an own message counted as unread |
| CHAT-02 | 1 | a second dentist's visit today | The RDV window's « Signaler l'arrivée » button (on the agenda: the bell on today's waiting block) | Toast names the dentist; the admin↔dentist conversation holds « Patient arrivé » with the patient and the RDV as **links**; the button then reads « Signalé à HH:mm par … » and a second press asks first | US-3; EC-5 |
| CHAT-09 | 1 | CHAT-02's shape | The RDV window's « Signaler l'arrivée », then type a note and « Enregistrer » in the same window | Saved and closed; the note is stored and the visit stays « En salle d'attente ». Never « modifié par quelqu'un d'autre » — the arrival writes the visit, so the window re-reads it | prod 2026-12-07 and 12-09: 4 refused saves at one cabinet, each ~2 s after the arrival |
| CHAT-03 | 1 | CHAT-02's shape | Send the arrival twice over the wire, then once with `resend` | 201 · **409** `staffchat-arrival-already-sent` naming who and when · 201. A secretary's goes to `desk:{dentist}` (domain tests) | AC-3.3 |
| CHAT-04 | 2 | a secretary conversation | Press the last « secrétariat » quick message until the server ranks it first | The bar does **not** reorder while the thread is open; reopened, it leads | AC-2.2 — a send never moves the next button under the finger |
| CHAT-05 | 2 | a visit whose dentist's account is deactivated | Open the RDV window | « Signaler l'arrivée » is **present, disabled**, with the server's reason | AC-3.4, EC-6 — never hidden |
| CHAT-08 | 2 | a deactivated colleague | Post to their conversation | Refused, `staffchat-recipient-inactive` | EC-7 |
| CHAT-06 | 2 | a colleague | At 320 px: bottom bar « Messages » → their conversation | The panel takes the whole width; composer, send and the quick messages are on screen; no page scroll | spec § Device |
| CHAT-07 | 2 | a fiche de soins open with typing in it; a colleague's message arrives | Press « J'arrive » on the notice | Sent; the fiche stays open with its typing; « Ouvrir » waits for the dialog to close. **Held by the browser pass** — it needs a second signed-in person | AC-4.2, R-1 |

---

# HP-19 · Un formulaire porté d'une page à l'autre (`clinic-pc-copy` D23)

The Windows app carries an open form across a page load (a switch of server, F5, the shell reopening the page). The
shell's slot is emulated per tab in the test — the server never sees a carried draft.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| CARRY-01 | 1 | a patient form typed into, carried | Reload, then « À clôturer », « Patients », « Rendez-vous » from the rail | Each lands where it was sent, and stays | `CarriedDraftResume` re-deciding on every remount — every click went back to the carried form's patient for two hours (PC de secours, 2026-10-18) |
| CARRY-02 | 1 | the same form carried | Load « / » (the shell opening the other server) | Sent ONCE to the patient's page, the form reopened with its typing; the next click is honoured | AC-3.2 — the resume the fix must keep |

---

## Not implemented — do not assert

| Thing | Status |
|---|---|
| ~~`DentalRecordAct.IsUnfinished`~~ | **SHIPPED 2026-09-11** — entity, DTO, `GetUnfinishedActsQuery`, act-card control and migration `20260911161617_AddDentalRecordActIsUnfinished` all present. This row said « spec only » for three days after it stopped being true, which is the failure mode a « do not assert » list has: nobody re-reads it. CONT-16…21. |
| Any AI / inference surface | Deleted. `features/adoption-qa-i-access-control-and-audit/notes.md`. |
| `Auth:Mode=Cloud` / `CloudBrowser` | Retired. |

## Known catalogue artefacts on the dev database

Not defects — do not report them as such: `« Facette »` **and** `« Facette (par élément) »` both exist with
different protocol shapes, and `« B2-Test-Protocole »` is a test row.

---

# HP-20 · La séance au fauteuil (`features/seance-au-fauteuil`)

The dentist writes the fiche **during** the séance and leaves « Payé » empty; the desk takes the money from
« À encaisser ». Every visit is booked to be **running** now — the rule is « a save mid-séance leaves it alone ».

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| SEAT-01 | 0 | a running visit | Save its fiche with « Payé » empty | The visit stays « En cours »; billing `NotCollected`; **no note** | the first save completed the visit while the patient was in the chair, and the « Payé » mirror recorded money nobody took |
| SEAT-02 | 0 | SEAT-01 | Re-save with `finishSeance` | The visit is « Terminé » | `FicheVisitCompletion.ShouldComplete` |
| SEAT-03 | 0 | SEAT-01 | `GET /appointments/to-collect` | The séance is listed `Unbilled`, at the fiche's total, with its fiche id | « À encaisser » is the desk's only door to that money |
| SEAT-04 | 0 | SEAT-03 | The desk bills it by **cheque** | The note is issued and paid; the payment keeps n° and bank; the séance leaves the list | « Facturer cette intervention » had no cheque fields — a cheque became anonymous money |
| SEAT-05 | 0 | SEAT-04 | Reopen the fiche (list read), re-save unchanged | `collectedOnNote` = the desk's amount; billing `AlreadyBilled`; still **one** payment | the reopened fiche read « Payé 0 » and a re-save then took the money a second time |
| SEAT-06 | 0 | SEAT-01 + a **draft** note on the visit (the RDV window used to raise one) | Bill the fiche | Refused `seance_has_note`; no second note | two notes for one séance |
| SEAT-07 | 0 | SEAT-04 + the act's price raised | « Corriger la note » | Old note cancelled; the **same cheque** carried onto the replacement; the difference owed | the correction voided the desk's cheque and re-billed it as cash |
| SEAT-08 | 0 | SEAT-04 with the cheque **deposited** | Correct to « Payé » 0 | Refused `dental_record_payment_banked`; nothing written | un-receiving money the bank statement says arrived |
| SEAT-09 | 0 | an accepted devis with a **late agreed** échéance, its séance today, the fiche saved | « À encaisser » → the desk pays the échéance with the fiche's id | Listed `Treatment` at the late amount; the fiche's `collectedOnTreatment` = what the desk took | a desk payment the fiche could not see was taken again on its re-save |
| SEAT-10 | 1 | SEAT-04 | A secretary corrects the note from the fiche | Refused `correction_requires_doctor` | the fiche is open to reception, the note's « Corriger » is not — unit: `DentalRecordCorrectionTests` |
| SEAT-11 | 0 | a running visit | Open its fiche | « Payé » is **empty**; « Tout payé » fills the total | the mirror — a browser rule, the wire cannot see a default |
| SEAT-13 | 0 | SEAT-06 | « Encaisser » naming that draft (`?replacesDraft=`) | The **fiche** is billed — its total, not the draft's; the draft is gone; **one** note on the séance, paid | a booking draft billed its own typed amount and blocked the fiche's « Payé » — the fiche makes the note (owner, 2026-11-19) |
| SEAT-12 | 0 | a running visit | « Enregistrer » twice | The fiche stays open (« Enregistré à … »), **one** fiche, the visit not « Terminé » | the in-place save — `SaveMode` `stay` lives in `.tsx` |

---

# HP-21 · La salle d'attente (`features/salle-attente`)

Reception marks who arrived, the dentist calls « Patient suivant », the desk is rung, and the payment frees the chair.
The state lives on the appointment (`ArrivedAtUtc` · `CalledInAtUtc` · `LeftChairAtUtc` · `IsWalkIn`) and the lane is
derived. Every test names its visit — earlier runs leave patients waiting on the same day. The desk's call banner and
the toast's « Annuler » are client-side and need a second signed-in person: held by `features/salle-attente/qa/walk.mjs`
(A10, A13), not by this suite.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| WAIT-01 | 0 | a visit later today | « Arrivé » (`POST …/waiting-room` `Waiting`) | The board lists it waiting with an `arrivedAtUtc`; the agenda's `AppointmentDto.waitingRoom.lane` says the same | the four DTO fill sites — a fifth that forgets `WaitingRoom` reads everyone as not arrived |
| WAIT-02 | 0 | a patient with no RDV today | « Sans RDV » with a dentist | A real appointment of today, `isWalkIn`, waiting, on the agenda; a second « Sans RDV » for him is **409** | a walk-in nobody can find in the agenda; the same person queued twice |
| WAIT-03 | 0 | two arrived visits | « Patient suivant » on the first, then on the second | First seated; then second seated and first **Completed**; a stale second press is **409**, never the next patient | a double tap calling two patients; a chair never freed |
| WAIT-04 | 0 | an early arrival for a later slot + a patient due now | Both arrive | The one due now is ahead in the queue | the queue's one owner (`WaitingRoomOrder`) — first-come would seat a 45-min-early patient first |
| WAIT-05 | 0 | a visit marked arrived | Post the action's own change to `restore` | Back to « À venir », `arrivedAtUtc` null | « all actions reversible » — a mis-click with no way back |
| WAIT-06 | 1 | an arrived visit whose slot has started | `AppointmentProgressJob` runs | It stays waiting — never « En cours » nor « Séance passée » while he sits there. Held by `AppointmentProgressQueryTranslationTests` / `AppointmentProgressJobTests` (a minute's wait is not worth the suite's time) | the job writing « Séance passée » on someone still in the waiting room |
| WAIT-07 | 0 | an arrived visit | « Parti sans être vu », then back to the waiting room | `Cancelled` with lane `Left`; then waiting again, no longer cancelled | a cancellation that cannot be taken back |
| WAIT-08 | 0 | a patient in the chair, his fiche saved mid-séance | The desk bills the fiche | The visit is **Completed** and leaves the chair | `WaitingRoomPaymentInterceptor` — the payment is the visit's end the desk already records |

---

# HP-22 · Se connecter (`features/sign-in-without-authenticator`)

E-mail + password; the second factor is optional and off by default (owner, 2026-11-28). Tier 1 because none of these
touches money or a clinical fact, and because three of them need a mail catcher (Mailpit) to read the link — held by
the feature's browser QA plan until the suite gains one.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| SIGN-01 | 1 | an admin account that never turned 2FA on | Sign in with e-mail + password | The dashboard, no code asked, no enrolment step, `TokenVersion` unchanged | the old forced enrolment surviving on one path (login, the middleware, the PC de secours pairing) |
| SIGN-02 | 1 | an invitation link | Choose a password on `/invitation` | Lands signed in on her screen — no second login | the invitation opening no session |
| SIGN-03 | 1 | a password-reset link, account **without** 2FA | Set a new password | Lands signed in; other devices signed out | the reset opening no session, or forgetting `TokenVersion` |
| SIGN-04 | 1 | a pending sign-up | Click « Ouvrir mon cabinet » in the e-mail | The new cabinet's dashboard; a second click → « déjà prêt », no session | the verification opening no session, or opening two |
| SIGN-05 | 1 | an account that turned 2FA on | Sign in; then reset its password from the e-mail link | Sign-in asks the code; the reset opens **no** session and sends it to `/login`, where the code is asked | a mailbox becoming a way past a second factor its owner chose |

---

# HP-23 · Le RDV de pose d'une prothèse (`features/lab-order-fitting-booking`)

A bon « Reçu » is booked through the ordinary booking dialog; the link is `LabWorkOrder.AppointmentId` and the state
(`ToSchedule · Booked · Passed · Fitted`) is derived on every read. Tier 1: « Posé » is a clinical fact but it is only
ever written by a human press, never by this flow. Held by `features/lab-order-fitting-booking/qa/walk.mjs` and by
`LabOrderFittingCoverageTests` until the suite gains a lab fixture.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| LAB-01 | 1 | a bon « Envoyé » with a patient | Set it « Reçu » on `/lab-orders`, press the toast's « Planifier la pose », pick a listed time, « Créer le rendez-vous » | One visit; the bon's `appointmentId` is it; the row reads « Pose le … à HH:MM »; the visit's window reads « Prothèse : … (Reçu) » | the link written in the same transaction as the visit — a booking that leaves the bon « À planifier » |
| LAB-02 | 1 | LAB-01 | Book a second future visit naming the same bon | **Refused** `lab_order_already_booked`, no visit written | two live poses for one crown |
| LAB-03 | 1 | LAB-01 | Cancel the visit | The bon is « À planifier » again — read from the visit's status, never a stored flag | a cancelled pose still announced as booked |
| LAB-04 | 1 | a bon linked to a visit whose slot has started | « Marquer posé » (lab page or the RDV window) | Status « Posé »; nothing marked it before the press | an automatic « Posé » — a false clinical claim |
| LAB-05 | 1 | a booked bon | « Modifier » it on `/lab-orders` and save | `appointmentId` unchanged; a form opened **before** the booking gets a 409 | `UpdateLabWorkOrderCommand` echoing a stale `AppointmentId` |
| LAB-06 | 2 | three bons: booked, to schedule, posé | « Pose à planifier » toggle and the CSV export | Only the one to schedule, on screen, after F5 and in the CSV | the paged SQL twin of `LabOrderFitting.StateOf` disagreeing with the rule |

---

# HP-24 · La saisie libre (`features/saisie-libre`)

A séance recorded as a date, a note and what was cashed — no act. It is a fiche de soins with `kind: "Libre"`, so it
closes a visit, raises a note when money was taken, and is deleted with its money like any fiche.

| Id | T | Pre | Do | Expect | Defends |
|---|---|---|---|---|---|
| LIBRE-01 | 0 | a patient | Patient page → « + Saisie libre », 80 DT espèces | One libre (total 80, no act, no visit); one paid note that never prints the typed note; la caisse +80 today; nothing owed | the amount the desk typed never reaching the server, or reaching it as a debt |
| LIBRE-02 | 0 | a past visit in « À clôturer » | « Saisie libre » on its row (opens on the list), save a note | The libre names the visit; the row leaves « À clôturer »; no note; still on « À clôturer » | the free version not resolving the line a fiche would |
| LIBRE-03 | 0 | an accepted devis | « Saisie libre », 150, « Pour » → the devis | The devis took 150; no note; the libre's « Payé » stays 0 | money on a treatment folded into the séance's note — counted twice |
| LIBRE-04 | 0 | a past visit today | « + Saisie libre »: today's visit is proposed; pick « Aucun » | The libre has no visit; the séance stays in « À clôturer » | a saisie silently closing a visit nobody named |
| LIBRE-05 | 0 | an unbilled libre · a billed libre | « Compléter en fiche » + an act · the same as doctor with a correction | The SAME record becomes a fiche with its act · a billed one is refused until corrected; the note is replaced and the 50 DT carried | a second record for one séance; the desk's money re-asked |
| LIBRE-06 | 0 | a libre with 80 DT | Delete it | The note is cancelled, its number kept; nothing left in la caisse | a deleted libre keeping its money |
| LIBRE-07 | 0 | a past visit | A 0 DT libre on it | The séance leaves « À clôturer »; no note | a zero-amount note for a visit with nothing to bill |

---

## Coverage count

| Path | Scenarios | T0 |
|---|---|---|
| HP-1 Types de procédure | 14 | 3 |
| HP-2 Créer un RDV | 48 | 14 |
| HP-3 Modal RDV | 14 | 5 |
| HP-4 Sous-étapes (×4 places) | 16 | 6 |
| HP-5 Fiche (simple · sous-étape · bridge) | 44 | 27 |
| HP-6 Éditer une fiche | 19 | 11 |
| HP-7 Page traitement | 30 | 17 |
| HP-8 La suite d'un acte | 16 | 8 |
| HP-9 Clôturer | 12 | 6 |
| HP-10 Argent | 30 | 19 |
| HP-11 Odontogramme | 8 | 2 |
| HP-12 Historique | 8 | 2 |
| HP-13 Transversal | 9 | 5 |
| HP-20 Séance au fauteuil | 12 | 11 |
| HP-21 Salle d'attente | 8 | 7 |
| HP-22 Se connecter | 5 | 0 |
| HP-23 RDV de pose | 6 | 0 |
| HP-24 Saisie libre | 7 | 7 |
| **Total** | **306** | **150** |


---

# Appendix · the probe traps this pass walked into

**Nine of the first fifteen failures were the measurement, not the product.** Every one produced a convincing
false defect report. They are listed here because the next batch of scenarios will meet the same ones — and
each is also recorded at its call site in `e2e/`.

| Writing this | Measures nothing / the wrong thing | Because |
|---|---|---|
| `chart.items ?? []` over `/odontogram` | **passes vacuously** | it is a **bare array**; there is no `items`, so every lookup answers `null` and « nothing is charted » is always true |
| `?fromDate=…&toDate=…` on `/billing/caisse*` | silently returns **today** | the parameters are `fromDay`/`toDay`; **an unknown query parameter is ignored, never refused** |
| `ledger.items` | empty | the field is `movements` |
| `treatmentPlanItemId` alone on a booking | « Le plan de traitement est requis pour lier l'acte. » | `treatmentPlanId` is required beside it. ⚠️ **The same sentence the real `plan.items[0]` defect produces** |
| `appt.treatmentPlanId` | `undefined` | **no such field** — not on the entity, the DTO, or the table. One-treatment-per-booking is derived from `TreatmentPlanItemId` |
| counting price inputs in the fiche | measures **how many cards are open** | only the *armed* card renders an input; a collapsed one shows a figure |
| `getByText(/Traitement en \d+ séances/)` | not found | the string carries a **non-breaking space** and is split across spans — read `textContent` and normalise `\u00a0` |
| `Tout faire en une séance` | not found | the label is « Tout faire en une **seule** séance » |
| any assertion after the session dies | **green on the login page** | it is short, does not scroll, and raises no console error — so it satisfies most checks. **Prove you are in the app first** |
| hard-coding a tarif, a step label, or an act name | green on one database, red on another | the developer's catalogue is hand-edited; a freshly seeded one has different tarifs, different protocols and different step names. Derive from the catalogue (`procedureWhere`, `protocolAct`, `singleSeanceAct`) |
| a `next dev` server left up for hours | eight tests fail as product crashes | it degrades — measured at 11½ hours, serving `Jest worker encountered 2 child process exceptions` on every route |

## Round two — the traps the second batch walked into

Added while coding the tier-0 batch of 2026-09-08 (bridge charting · money boundaries · booking · concurrency).
Every one produced a red test against correct product code.

| Writing this | Measures nothing / the wrong thing | Because |
|---|---|---|
| waiting for `/Chargement/i` to disappear | **resolves instantly on a page that is still loading** | `AppLoader` shows one of **ten rotating French messages** — « On règle le fauteuil… », « On détartre la base de données… » — and its literal « Chargement… » is an `sr-only` span rendered only when no `label` is passed. Wait for the app shell's **navigation landmark** instead: a positive signal that exists only once the shell has mounted |
| `page.locator("[data-slot='dialog-content']").first()` | **silently re-binds to whichever dialog is open** | it made a *successful* booking look refused: the create dialog had closed and the locator had latched onto the « Compte rendu de visite » popup that fires the instant a past-dated visit is saved. Scope by the dialog's own **title** |
| a fixed *sequence* of confirmations | the wrong one is answered, or none is | which prompts fire is a fact about the **calendar**, not the scenario. Drain them in a loop and assert the expected one was **among** those seen (`lib/dialogs.ts`) |
| any first click on an app route | **intercepted by an invisible overlay** | the post-visit review prompt is modal, and on a practice with a backlog it is a *queue*. Playwright reports « `dialog-overlay` intercepts pointer events » and retries for the whole timeout, which reads as « the button is missing ». Dismissed through the product's own « Plus tard », which snoozes the **whole queue** |
| counting price inputs to check a locked act | measures **how many cards are open** | only the *armed* act card renders an input; a collapsed one shows a figure |
| `getByRole("button")` on the dialog's mode toggles | not found | « Patient existant » / « Nouveau patient » carry a **tab/radio** role, not `button` |
| a long browser run against a default-configured API | 429s in its tail, then a cascade of « element not found » | the auth window is **30 attempts per five minutes per account** and the app exchanges a token on **every navigation**. `RateLimiting__Auth__PermitLimit` etc. exist for this — see `e2e/README.md` |
| booking at a past time to force a confirmation | **also** raises the review prompt afterwards | a past-dated visit is « terminée » on arrival. Correct behaviour; drain it or it sits over the next test |

### And one that was not a probe bug at all

**A model-only column halts every fiche save, and the unit suite cannot see it.** On 2026-09-08 an in-flight
change added `DentalRecordAct.ImplantPilierToothNumbers` and `ToothState.BridgeGroupId` — entity, DTO, parser
and EF configuration all present, **no migration** — and `POST /patients/{id}/dental-records` answered
`42703: column "ImplantPilierToothNumbers" of relation "DentalRecordActs" does not exist`, flattened to
« Erreur lors de l'enregistrement de la fiche de soins. Veuillez réessayer. »

**4307 unit tests were green throughout.** That is the gap `api/CLAUDE.md` names in as many words — nothing in
`UnitTests` touches a database — and it is why the `e2e` job exists. ⚠️ `verify-schema` caught
`ToothStates(BridgeGroupId)` and **not** `DentalRecordActs(ImplantPilierToothNumbers)`: its column list is
hand-maintained, so it drifts from the model it checks. Resolved by
`20260908122028_AddBridgeIdentityAndImplantPilier`.

### The one that bit three times — **an unknown query parameter is ignored, never refused**

Worth pulling out of the tables above, because it is the same mistake on three different endpoints and it is
**silent in all three**: the read succeeds, returns plausible-looking rows, and answers a different question.

| Endpoint | Wrong | Right | What the test then reported |
|---|---|---|---|
| `/billing/caisse*` | `fromDate` / `toDate` | **`fromDay` / `toDay`** | « the payment never reached la caisse » — it had returned *today's* window |
| `/appointments` | `fromDate` / `toDate` | **`startDate` / `endDate`** | — (caught before it cost a test) |
| `/patients` | `search` | **`searchTerm`** | « Found 0 — the patient was never created », about a patient created seconds earlier. All 266 patients came back in alphabetical order and the surname under test sat past the first page |

**The durable guard is to check that the answer is consistent with the question.** A dropped filter is invisible
in the response, so `ClinicApi.patientsNamed` now throws when *none* of the rows it got back plausibly matches
the term it asked for. That converts the silent version of this mistake into a message that names it.

### And the subtlest of the eighteen: **waiting for a dialog is not testing whether one is up**

A confirmation exists only after the server has answered, so `isVisible()` the instant after clicking
Enregistrer is a race the harness loses — and losing it is indistinguishable from the product failing to
prompt. It failed **four tests at once**, each with a screenshot showing « Créneau déjà occupé » on screen and
the form still open. `drainConfirmations` now *waits* for the first prompt (8 s, because a cold API is slow) and
2.5 s for each one after it.

⚠️ **The screenshot is what settled it, in this case and in five others.** `EDIT-06`'s showed « Modifié par un
collègue » sitting in the reloaded form — proof that « Recharger » had worked perfectly — while the test was
reporting that it had not. `.claude/rules/verification.md` § 2 says to `Read` the PNG rather than trust the text
dump; every one of these was diagnosed that way and none of them could have been diagnosed without it.
