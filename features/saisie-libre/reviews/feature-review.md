# Feature Review: saisie-libre

**Status:** COMPLETE — all 31 findings fixed (owner approved all, 2026-12-15); QA runs 4–5 in `../qa/`
**Challenged:** Yes (owner reviewed the fixes in the artifact and the browser)
**Date:** 2026-12-15
**Parent Branch:** main
**Merge Base:** 24a3849f (origin/main, merged into the branch as 61e115cf)
**Files Reviewed:** web 27 files (+1718 / −394) · api 14 files (+804 / −18, migration Designer + snapshot excluded) · PR #150
**Review method:** owner's complaint was the UI (« not professional, not clean, not intuitive », « modify saisie libre is all over the place, no button for modify »), so the agent set was adapted: Visual Design · Usability · Device & UX (mandate 5) · Correctness (business logic + breaking change, `Result<T>`/codes conventions instead of ROP — this repo has no ROP). The three UI agents worked from 15 fresh screenshots of the PR running on a DB copy (1536×730 and 390×844), not from the diff alone.

## Findings

### Finding 1
- **Severity:** Critical
- **Category:** Visual Design · Device & UX · Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 535
- **Anchor:** `SaisieLibreSheet` — `DialogFooter` (edit branch)
- **Comment:** « Modifier la saisie libre » puts four unshrinkable buttons (~596 px) in a 464 px footer with no wrap; the dialog clips, so « Enregistrer » is cut at the edge from 768 px up (shot 05) and four mixed-weight buttons stack at 390 px with « Supprimer » nearest the thumb. Use the `edit-appointment-dialog` footer: « ⋯ » (`me-auto`, holds « Compléter en fiche » + destructive « Supprimer ») · Annuler · Enregistrer.

### Finding 2
- **Severity:** Critical
- **Category:** Usability · Visual Design
- **File:** web/components/patient/patient-history.tsx
- **Line:** 257
- **Anchor:** `RecordRow`
- **Comment:** A recorded séance is a bare text row whose only cue is `hover:bg-muted/60` — nothing on a tablet — while amber rows beside it carry buttons, so saved rows read as read-only (the owner's « no button for modify »). Add a visible trailing « Modifier » (pencil + word from `sm:`, `coarse:size-11`), the same on every row.

### Finding 3
- **Severity:** Critical
- **Category:** Business Logic
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 109
- **Anchor:** `blankForm` / `buildRequest` · server `SaisieLibreRules.Check`
- **Comment:** Opened for a visit booked on a devis step, « Pour » defaults to « Cette séance »: 200 DT typed raises a « Soins dentaires » note with no `TreatmentPlanId`, `PlanBillingRules` cannot de-duplicate it, and the devis still reads 600 owed — the patient is chased twice. Default `target` to the plan holding the visit's step, and refuse `AmountPaid > 0` server-side when the visit is booked on a debt-bearing devis step (the `PlanCarriedActPricing` rule for the libre path).

### Finding 4
- **Severity:** Major
- **Category:** Business Logic
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 92
- **Anchor:** `formFromRecord` (with `DentalRecord.RecomputeDerived`)
- **Comment:** « Encaissé » is seeded from `collectedOnNote`, but on a libre the amount is also the total. A billed libre whose cheque was voided reopens at 0; saving a note edit sends 0 → `ActsChanged` → « Corriger la note » cancels the note and the replacement fails, so the debt vanishes. On a billed libre make the amount read-only (changed only through « Corriger la note »), or keep `Cost` equal to its note's total server-side.

### Finding 5
- **Severity:** Major
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/Commands/CreateDentalRecordCommand.cs
- **Line:** 464
- **Anchor:** `CreateDentalRecordCommandHandler.Handle` — `FicheVisitCompletion.ApplyAsync`
- **Comment:** A libre on a visit booked for a devis step completes the visit but never links the step (libres refuse `TreatmentPlanItemId`), so the step reads « Planifié » forever and leaves « À clôturer » — a stuck treatment no worklist shows. Either keep such a visit open, or withhold « Saisie libre » on rows booked for a devis step.

### Finding 6
- **Severity:** Major
- **Category:** Business Logic · Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 240
- **Anchor:** `targetIsFixed` / `formFromRecord` target fallback (also `visitIsFixed`, 402)
- **Comment:** If the treatment collection fails after the save, the libre reopens on « Cette séance » with the select hidden — the money can only go on the wrong document. A libre saved with « Aucun » can likewise never be tied to its visit later. Let the edit choose « Pour » while nothing is collected, and choose a pending visit while none is linked.

### Finding 7
- **Severity:** Major
- **Category:** Visual Design · Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 402
- **Anchor:** `SaisieLibreSheet` — fixed Rendez-vous / « Pour » (473)
- **Comment:** Fixed values render as label + plain text beside boxed inputs (« Rendez-vous : Aucun », « Pour : Cette séance »), so the form looks ragged and reads as broken fields. Put a fixed visit in the header subtitle (« Séance du 13/12/2026 15:30 · Détartrage »), drop the field when there is none, and show « Note d'honoraires n° 2026-0787 · Reçu » instead of « Cette séance » on a billed entry.

### Finding 8
- **Severity:** Major
- **Category:** Visual Design · Usability
- **File:** web/components/patient/patient-history.tsx
- **Line:** 115
- **Anchor:** `PatientHistory` — header
- **Comment:** Three unrelated numbers (« 9 » badge, « 5 à compléter », « Tout afficher (14) ») and five decorations before content; the amber chip looks like a filter but sits inside the collapse toggle. One figure in the title (« 9 séances »), the « À compléter » count moved to its own group heading, no decorative icon.

### Finding 9
- **Severity:** Major
- **Category:** Visual Design · Usability
- **File:** web/components/patient/patient-history.tsx
- **Line:** 213
- **Anchor:** `PendingRow`
- **Comment:** Two buttons per amber row plus two in the header (six in a three-row band), mixed fills, full-bleed amber wash competing with the « Alertes » card, no word saying what is wrong, and no « Retirer » for a months-old visit. Neutral row + amber dot + « Pas de fiche » chip, one « Compléter ▾ » menu (Remplir la fiche de soins · Saisie libre · Retirer de la liste…), pending rows grouped above « Séances enregistrées ».

### Finding 10
- **Severity:** Major
- **Category:** Usability · Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 161
- **Anchor:** `PatientHistory` — row cap
- **Comment:** Capped at 3 rows (1 on a phone) in an inner scroller with no visible scrollbar, so the « history » shows one séance and a phone swipe scrolls the box instead of the page. Show ~5 rows with no inner scroller, slice instead of cap, « Tout afficher » for the rest.

### Finding 11
- **Severity:** Major
- **Category:** Usability
- **File:** web/components/visits/visit-closure-list.tsx
- **Line:** 167
- **Anchor:** `openLibre`
- **Comment:** « Saisie libre » on « À clôturer » navigates to the patient page, losing the place in a 723-row list — a page round-trip per row, the opposite of « extra easy », and contrary to the blueprint (« opens in place »). Mount `SaisieLibreSheet` on the list; the row leaves on save.

### Finding 12
- **Severity:** Major
- **Category:** Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 109
- **Anchor:** `blankForm`
- **Comment:** From the header « + Saisie libre » the RDV starts on « Aucun » and the save sends `noVisit`, so recording today's visit this way leaves it « à compléter » everywhere — it looks like the save failed. Preselect the RDV when exactly one pending visit is today; the list should offer that day's visits first.

### Finding 13
- **Severity:** Major
- **Category:** Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 370
- **Anchor:** `submitLabel`
- **Comment:** On edit the button reads « Enregistrer — 80,000 DT » with nothing changed, which reads as a second charge. Show the amount on create only, and on edit only when it changes.

### Finding 14
- **Severity:** Major
- **Category:** Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 550
- **Anchor:** « Compléter en fiche » hand-off (page.tsx `completeLibreAsFiche`)
- **Comment:** The fiche opens with Payé 80 against a total of 0, so the first thing shown is a red overpaid warning; unsaved sheet edits trigger the discard prompt; nothing says the change is one-way. Open the fiche with one line « Saisie libre du 15/12/2026 · 80,000 DT déjà payés — ajoutez les actes », hold the overpaid warning until an act is priced.

### Finding 15
- **Severity:** Major
- **Category:** Visual Design
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 435
- **Anchor:** `SaisieLibreSheet` — money row
- **Comment:** « Encaissé (DT) », left-aligned, no DT suffix, and « Mode » appearing only once typed (the layout jumps) — not the fiche's money band. Label « Payé », right-aligned tabular figures with a DT suffix, « Mode » always shown.

### Finding 16
- **Severity:** Major
- **Category:** Usability · Visual Design
- **File:** web/components/patient/patient-notes-strip.tsx
- **Line:** 89
- **Anchor:** `sessionNotesOf` / `editAction` (291)
- **Comment:** A libre's note is its body and now shows twice on the first screen, and the « Notes » header's labelled « Modifier » opens the patient form, where that note does not exist. Skip `kind === "Libre"` ordinary notes in the strip (keep important ones).

### Finding 17
- **Severity:** Major
- **Category:** Device & UX
- **File:** web/app/patients/[id]/page.tsx
- **Line:** 2459
- **Anchor:** `<PatientHistory recordsFailed=…>`
- **Comment:** A failed appointments read lands as `[]`: no amber rows, no count — « nothing owed » on a failure — and the sheet then offers only « Aucun ». Pass `sectionFailed("appointments")`, show « Les rendez-vous n'ont pas pu être lus · Réessayer », withhold the count.

### Finding 18
- **Severity:** Minor
- **Category:** Business Logic
- **File:** web/components/treatment-plans/plan-next-action.ts
- **Line:** 898
- **Anchor:** `treatmentCollectRoom`
- **Comment:** Reads `plan.outstanding`, which counts the auto-raised échéance of a devis billed onto a note; « Pour » can offer « reste 600 » on a paid devis and the collection is refused after the save (→ Finding 6). Use `linkedInvoiceOutstanding` when `isPlanBilled(plan)`, as `displayedOutstanding` does.

### Finding 19
- **Severity:** Minor
- **Category:** Business Logic
- **File:** api/ClinicManagement.Application/Features/Patients/Commands/UpdateDentalRecordCommand.cs
- **Line:** 286
- **Anchor:** `UpdateDentalRecordCommandHandler.Handle` — kind/acts refusal before the version check
- **Comment:** If a colleague completed the libre into a fiche meanwhile, the sheet's save gets « Au moins un acte est requis. » with no code instead of a 409 « Recharger ». Check the version first, or give the refusal a conflict code.

### Finding 20
- **Severity:** Minor
- **Category:** Visual Design · Usability
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 381
- **Anchor:** `DialogTitle`
- **Comment:** No visible patient name; on a phone a full-screen money form opens with no patient on it. « Saisie libre · {patient} », matching « Fiche de soins · {patient} ».

### Finding 21
- **Severity:** Minor
- **Category:** Device & UX · Visual Design
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 379
- **Anchor:** `DialogContent className="gap-0 p-0 …"`
- **Comment:** `p-0` drops the sheet's safe-area bottom padding (iPhone home bar over the last button) while `md:pb-6` leaves ~48 px of dead space under the footer from 768 px. `pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] md:pb-6` on the footer, `md:pb-0` on the content.

### Finding 22
- **Severity:** Minor
- **Category:** Visual Design
- **File:** web/components/patient/patient-history.tsx
- **Line:** 264
- **Anchor:** `RecordRow` — date / tag / amount (265, 275)
- **Comment:** Date inline, so titles start at different x on every row; « Saisie libre » tag reads as date metadata; bare « 80,000 DT » could be the cost or the paid. Fixed date column shared by both row kinds, a small badge for the kind, « payé » written before the amount.

### Finding 23
- **Severity:** Minor
- **Category:** Usability · Device & UX
- **File:** web/app/patients/[id]/page.tsx
- **Line:** 4258
- **Anchor:** delete `AlertDialog` (and sheet hand-off, saisie-libre-sheet.tsx:544)
- **Comment:** The confirm names only the date (two libres the same day are indistinguishable), says « irréversible » beside « rien n'est effacé », closes the sheet first so « Annuler » lands on the page. Quote the note via `quoteFr(libreNoteLine)`, label the cancel « Retour », return to the sheet.

### Finding 24
- **Severity:** Minor
- **Category:** Usability
- **File:** web/components/patient/patient-history.tsx
- **Line:** 225
- **Anchor:** `PendingRow` short labels · header buttons (125)
- **Comment:** « Libre » alone reads as « available »; one action has four names; the two kinds share no icon. One label per action, a fixed icon pair (ClipboardList = fiche, NotebookPen = saisie libre) on every door.

### Finding 25
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 153
- **Anchor:** `PatientHistory` — empty branch
- **Comment:** No loading prop, so « Aucune séance enregistrée. » shows for seconds before the records arrive on a slow tablet. Pass `loading` and render a skeleton row.

### Finding 26
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/record/saisie-libre-sheet.tsx
- **Line:** 537
- **Anchor:** edit actions group
- **Comment:** Landscape phone: four stacked full-width buttons (~208 px) leave ~110 px of body. Fixed by Finding 1's « ⋯ » footer.

### Finding 27
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 185
- **Anchor:** « Tout afficher » link
- **Comment:** The 44 px `.touch-target` overlay of a 24 px link overhangs the last row by ~6 px on a coarse pointer and steals its taps. `coarse:h-11` so the painted box is the hit area.

### Finding 28
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 136
- **Anchor:** collapsible panel
- **Comment:** Collapsed, the panel's buttons stay in the tab order (invisible focus). `inert={collapsed}`.

### Finding 29
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 164
- **Anchor:** `ul.divide-y` vs the `ROW_PX` caps
- **Comment:** A record `li` is 37 px (divider outside the 36 px button), so three rows measure 110 px in a 108 px cap and a Windows scrollbar appears for 2 px. Superseded by Finding 10 (no cap).

### Finding 30
- **Severity:** Minor
- **Category:** Device & UX
- **File:** web/components/patient/patient-history.tsx
- **Line:** 124
- **Anchor:** header actions `ps-3 sm:ps-0`
- **Comment:** At 768 px the wrapped actions sit flush against the card border. `ps-3` at every width.

### Finding 31
- **Severity:** Suggestion
- **Category:** Breaking Change
- **File:** api/ClinicManagement.Infrastructure/Migrations/20261215200307_AddSubscriptionPeriodReminders.Designer.cs
- **Line:** 2935
- **Anchor:** `AddSubscriptionPeriodReminders.BuildTargetModel`
- **Comment:** Order is harmless today, but this Designer (from main) has no `DentalRecord.Kind`; a future `migrations remove` would rebuild the snapshot from it and the next `migrations add` would scaffold a second `AddColumn("Kind")`. Watch on the next migration.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 3 |
| Major | 14 |
| Minor | 13 |
| Suggestion | 1 |
| **Total** | 31 |
