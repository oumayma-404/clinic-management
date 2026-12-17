# Feature Review: cnam-official-nomenclature

**Status:** COMPLETE
**Challenged:** Yes
**Date:** 2026-12-10
**Challenged Date:** 2026-12-10
**Parent Branch:** main
**Merge Base:** 1e7e5776 (origin/main is 3 commits ahead: staff-chat / RDV files + `features/e2e-hot-paths/scenarios.md`)
**Files Reviewed:** 54 code files (+~4,900 / −834). Uncommitted worktree, so the diff is `git diff HEAD` plus the untracked
files as all-`+` hunks, built without touching the index (it holds staged work). Excluded: `*.md`, `features/**`,
`web/AGENTS.md`.
**Review method:** five agents. (1) backend quality + `Result<T>` idiom (it replaced the ROP mandate, which this repo
does not use); (2) business logic; (3) breaking changes, which also read the index, the mirrors and e2e; (4) frontend
React correctness; (5) Device & UX. The UI enhancement pass is in [`ui-review.md`](ui-review.md) (U1–U24).
**Challenge note:** several files are **restored** from before the CNAM withdrawal (`191395de~1`):
`dental-act-form-modal.tsx`, `dental-acts-table.tsx` and the BS1 preview. Their gaps existed before the withdrawal, but
this branch re-adds them, so they are in this diff and kept.

## Challenge Summary

| Metric | Count |
|--------|-------|
| Original findings | 40 |
| Confirmed | 24 |
| Confirmed (adjusted) | 14 |
| Dismissed (false positive) | 2 |
| Dismissed (pre-existing) | 0 |
| **Final findings** | 38 |

**Dismissed:**
- Old #34, `Bs1Act.From` parses the date twice: both calls use the same `DateTime.TryParse` with the same culture, so the sorted order and the printed date cannot differ.
- Old #35, `CnamActList` as `FrozenSet`: a `private static readonly HashSet` behind `IReadOnlyCollection` is the domain's own convention (`ColorHex`, `PhoneNumber`). The cast-back risk is theoretical.

## Findings

### Finding 1
- **Severity:** Critical
- **Category:** Breaking Change
- **Verdict:** Confirmed
- **File:** (git index)
- **Line:** 1
- **Anchor:** staged tree vs working tree
- **Comment:** The staged index is an older, broken version of the feature. A commit of only what is staged would:
  - **Break the build.** Staged `web/components/document-editor-content.tsx:58` imports `@/components/cnam/cnam-ceiling-notice`, which does not exist on disk.
  - **Bring back the estimate and the plafond.** The staged editor calls `estimateReimbursements(` (l. 1332).
  - **Bring back the letter-values card.** Staged `web/app/dental-acts/page.tsx:9` imports it; the card is staged `AD`, and the staged `lib/api/dental-acts.ts` still exports `listLetterValues`, `confirmData` and `estimateReimbursements`.
  - **Ship almost no backend.** Only `CnamClosedSetContractTests.cs` is staged.

  `git commit -a` fails too: it leaves out the 13 untracked files the code imports (`SetDoctorCodeProfessionnelSanteCommand.cs`, `CnamActList.cs`, `doctor-cnam-code-field.tsx`, `cnam-sections.ts`, …). Before committing:
  - re-stage every `AM`/`MM` file;
  - `git rm --cached web/components/cnam-letter-values-card.tsx`;
  - `git add` the untracked files by name;
  - check that `git diff --cached` equals the working tree.

### Finding 2
- **Severity:** Major
- **Category:** Device & UX
- **Verdict:** Confirmed (adjusted — was Critical)
- **File:** web/components/dental-act-form-modal.tsx
- **Line:** 136
- **Anchor:** `DentalActFormModal`
- **Comment:** Escape, a tap outside, ✕ or « Annuler » closes the add/edit form with no confirm, so a half-typed code is lost. That includes an official désignation of up to ~170 characters; on a tablet a palm on the backdrop is enough. Fix: wire `useDirtyGuard` + `DiscardChangesDialog` (as in `expense-form-dialog.tsx`). Also put the fields in `DialogBody`, so « Enregistrer » stays pinned on a landscape phone.
- **Challenge note:** Lowered Critical → Major. The rule is real (`frontend-web.md` l. 138: « Entered data confirms before discarding, on every channel »), but the form is admin-only, has seven short fields, and is rarely used now that the list ships validated. It is restored verbatim from `191395de~1`. The medication and procedure-type modals are outside this diff.

### Finding 3
- **Severity:** Major
- **Category:** Business Logic / Breaking Change
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Application/Features/Invoices/Queries/GetInvoicePdfQuery.cs
- **Line:** 78
- **Anchor:** `GetInvoicePdfQueryHandler` → `_cnamBillingCalculator.ComputeAsync`
- **Comment:** Old notes d'honoraires will start printing a CNAM estimate, against the 2026-12-10 rule (« all or nothing »).
  - On HEAD every DCH row was seeded with `coefficient: null` (`ClinicCatalogSeeder.cs` HEAD l. 92), so `ComputeAsync` skipped those lines and only Cd/Cds could estimate.
  - Now every untouched row carries a cotation. Any old note whose lines carry a `DentalActCodeId` (set when the invoice line picker existed before the withdrawal; still round-tripped by `invoice-form-modal.tsx`) now gets a real split.
  - `PdfGenerationService.cs:275`/`:416` then print « Dont estimation CNAM » on the patient's paper (download, print and e-mail).
  - On the 55 renumbered codes the figure is for a **different act**.
  - Fix: stop computing the split in this query, or remove the two print blocks, until estimates return for every act.

### Finding 4
- **Severity:** Major
- **Category:** Business Logic
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Persistence/DentalActCatalogSeed.cs
- **Line:** 409
- **Anchor:** `DentalActCatalogSeed.CorrectionFor` / `FeeFor`
- **Comment:** On a renumbered code, an admin's figures can end up under a different act's name.
  - `CorrectionFor` replaces each field on its own: the designation moves to the official one while a typed coefficient is kept.
  - Example: an admin typed DCH020050's old act's cotation (D 17) and left our label. The row becomes « Extraction au cours d'accidents… : Majoration pour la première » (official D 6) and **keeps D 17**.
  - `FeeFor` then refuses (cotation ≠ official), so a fee typed for the old act stays too. The BS1 prints and fills both.
  - The test `A_Coefficient_An_Admin_Typed_Is_Kept` asserts this outcome. Before 2026-12-09, filling cotations in was the expected admin action, so such rows are likely.
  - Fix: on a renumbered code, correct the row only when **every** field is still the shipped default; otherwise leave it whole. This is the mirror of `An_Admin_Label_Never_Gets_The_New_Acts_Cotation`.

### Finding 5
- **Severity:** Major
- **Category:** Frontend
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 1977
- **Anchor:** `printBulletinPdf`
- **Comment:** « Imprimer » (BS1 and arrêt) prints `bs1BlobRef.current` whenever `bs1PreviewLoading` is false, in two stale cases:
  - **Within 800 ms of an edit.** The debounce timer has not set loading yet, so the previous version prints. A patient switch inside that window prints the previous patient.
  - **After a failed refresh.** The catch keeps the last good blob, and it prints with no warning.

  It also skips `refuseWithoutIssuer()`, which « Télécharger PDF » runs, so a group practice can print a CNAM form with no practitioner. Fix: remember the data key each blob was built from and reuse the blob only when it matches `bs1DataKey` and the preview did not fail; otherwise render fresh. Call `refuseWithoutIssuer()` first.

### Finding 6
- **Severity:** Major
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 3247
- **Anchor:** `DocumentEditorContent` (bulletin act rows)
- **Comment:** In each BS1 act row, the date input has no name, and « Dent(s) », « Cotation » and « Honoraires (DT) » are named only by placeholders (l. 3247–3266). Once filled, « 36 », « D 23 » and « 69 » sit side by side with nothing saying which is which. A screen reader says « edit text » on every row. Fix: a label per column (U1/U2 in `ui-review.md`), or at least `aria-label="Date de l'acte N"` etc., as the combobox beside them has.

### Finding 7
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed (adjusted — was Major)
- **File:** web/components/dental-acts-table.tsx
- **Line:** 309
- **Anchor:** `DentalActsTable` (`<Table containerClassName={TABLE_ONLY_LG}>`)
- **Comment:** The 7-column table probably does not fit between 1024 and 1279 px, so the Actions column needs a sideways scroll. Estimated min-content: about 850 px (cells `px-3`; the two non-wrapping buttons Modifier + Désactiver ≈ 240 px; the nowrap « Accord préalable » badge ≈ 135 px). The box is about 670 px at 1024 with the 256 px rail. Fix: measure at 1024/1180; if it overflows, use `CARDS_ONLY_XL`/`TABLE_ONLY_XL` (`card-list.tsx`: « pick this by measuring »), or apply U14/U15/U17.
- **Challenge note:** Lowered Major → Minor. The table follows the documented rule (`frontend-web.md` § 1: five or more columns → `lg:`). The overflow is arithmetic, not measured. `ui/table.tsx` scrolls its own container, so the actions stay reachable. The page is admin-only.

### Finding 8
- **Severity:** Minor
- **Category:** Device & UX / Frontend
- **Verdict:** Confirmed (adjusted — was Major)
- **File:** web/components/dental-acts-table.tsx
- **Line:** 248
- **Anchor:** `DentalActsTable` (`renderEmpty`, cards l. 248 and table l. 317)
- **Comment:** A failed first read shows the « Réessayer » banner **and** « Aucun code CNAM » + « Ajouter un code » + a « 0 actes » badge, so a network error also reads as an empty catalogue. Fix: when `error` is set and there are no rows, show the banner alone.
- **Challenge note:** Lowered Major → Minor. The error banner sits right above, and re-creating an existing code is refused (`codeActe` is unique), so nothing wrong gets saved.

### Finding 9
- **Severity:** Minor
- **Category:** Business Logic
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 1211
- **Anchor:** `addSeancesToBulletin`
- **Comment:** « Pré-remplir depuis les soins » appends with no dedupe. `BulletinSeancesDialog` gets no list of what is already on the bulletin, so re-ticking a séance prints the same care twice on a CNAM form. Fix: pass the existing acts and pre-tick/disable séances already present (U13).

### Finding 10
- **Severity:** Minor
- **Category:** Business Logic
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 1214
- **Anchor:** `updateBulletinAct`
- **Comment:** Editing « Code acte » by hand clears `prothese` but keeps the previous pick's cotation and `pickedHonoraires`. For example, pick DCH060010, then change the digits to DCH060020 without picking: the line prints DCH060020 with DCH060010's cotation, while the designation line below already shows the new act. Fix: when the typed code stops matching the picked act, clear the cotation and a still-untouched picked fee, or refill both if the typed code is in the catalogue.

### Finding 11
- **Severity:** Minor
- **Category:** Business Logic / Breaking Change
- **Verdict:** Confirmed
- **File:** web/components/clinic-settings.tsx
- **Line:** 1163
- **Anchor:** `ClinicSettings` (Médecins roster) / `UpdateDoctorsCommand.cs:84`
- **Comment:** The doctor's code now has two writers: the new `PUT …/code-professionnel-sante` and the roster save, which rewrites every doctor's code from the screen's copy. Paramètres refreshes only on `RealtimeResource.Clinics` (l. 412), not `Doctors`. So if a secretary saves the code from a bulletin while the admin has Paramètres open, the admin's next roster save blanks it, silently. Fix: refresh the roster on `RealtimeResource.Doctors` too.

### Finding 12
- **Severity:** Minor
- **Category:** Frontend
- **Verdict:** Confirmed
- **File:** web/components/dental-act-form-modal.tsx
- **Line:** 153
- **Anchor:** `DentalActFormModal` (`FormErrorBanner` action)
- **Comment:** After a 409, « Recharger » calls `onSuccess` (refresh the table behind). `editingAct` stays the same object, so `useFreshVersion` never re-reads and every retry 409s again: the « poisoned dialog » trap in `CLAUDE.md`. Fix: `useConflict`, with « Recharger » calling `resync()` and re-hydrating the fields from the fresh row.

### Finding 13
- **Severity:** Minor
- **Category:** Frontend
- **Verdict:** Confirmed (adjusted — description)
- **File:** web/components/document-editor-content.tsx
- **Line:** 1150
- **Anchor:** `resetForm`
- **Comment:** « Réinitialiser » does not clear `arretFields` (durée, dates, sorties, traumatisme, hospitalisé, **motif**). The next arrêt, for another patient, starts with the previous patient's clinical motif and saves it into the new document. Fix: reset `arretFields` to its initial value.
- **Challenge note:** Dropped `doctorCodeEntry` from the finding. It is keyed by doctor and holds the doctor's own code, so keeping it across a reset is correct.

### Finding 14
- **Severity:** Minor
- **Category:** Frontend
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 1104
- **Anchor:** dental-records load effect
- **Comment:** Switching patient A → B keeps A's séances in `dentalRecords` until B's read returns; the effect never clears them first. During that window, « Pré-remplir (N) » is enabled and lists A's séances, which can land on B's bulletin. Fix: `setDentalRecords([])` before the read. Also, while loading the button reads « (0) »; it should say « Chargement des soins… » (l. 3190).

### Finding 15
- **Severity:** Minor
- **Category:** Frontend
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 3153
- **Anchor:** bulletin / arrêt « Praticien traitant » Select (also l. 2968)
- **Comment:** Both selects list `doctors` (active only), while `chosenDoctor` resolves from `allDoctors`. So a reopened document whose issuer has since been deactivated shows an empty select while the PDF still prints that doctor. In a group practice, the generic « Émis par * » `PractitionerSelect` (l. 2533) also shows, giving two pickers for one `selectedDoctorId`. Fix: `doctorsForPicker(allDoctors, selectedDoctorId)` as `PractitionerSelect` does; show one picker on the official forms.

### Finding 16
- **Severity:** Minor
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Application/Features/Documents/BulletinCnamValidation.cs
- **Line:** 18
- **Anchor:** `BulletinCnamValidation.Validate`
- **Comment:** This branch removed the only callers of `CnamInfo.IsValidIdentifiantUnique`, `CountIdentifiantDigits` (`CnamInfo.cs:125–134`), `IsKnownRegime`, `IsKnownLien` and `LienRequiresRang`. The `CnamInfo` header comment still says these « turn a value from outside the set into a refusal at the write », which is no longer true. Fix: delete the helpers (keep the constants and sets that the renderer and the contract tests read) and correct the comment.

### Finding 17
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/documents/cnam-act-combobox.tsx
- **Line:** 142
- **Anchor:** `CnamActCombobox`
- **Comment:** The list is `absolute top-full`, `max-h-64`, and never flips. On a landscape phone, or with the keyboard up, most of it sits under the keyboard. Fix: `max-h-[min(16rem,40dvh)]`, or open upward when there is no room below.

### Finding 18
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/documents/cnam-act-combobox.tsx
- **Line:** 73
- **Anchor:** `CnamActCombobox` (`showList`)
- **Comment:** `showList` needs `catalog.length > 0`, so while the catalogue loads, or when it is empty, focusing « Code acte » shows nothing. That looks like « no picker », and the code gets typed from memory. Fix: a « Chargement des codes… » / « Aucun code CNAM » row.

### Finding 19
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 3323
- **Anchor:** save button
- **Comment:** For the bulletin, `patientOptional` drops the asterisk from « Patient » and lets Imprimer/Télécharger work with no patient. But « Enregistrer » is still `disabled` by `!selectedPatient`, with no reason shown. Fix: keep the button enabled and refuse with « Choisissez un patient pour enregistrer le bulletin ».

### Finding 20
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 3027
- **Anchor:** arrêt « Sorties autorisées » `<details>`
- **Comment:** The `<summary>` is a single `text-sm` line (~20 px) and the padding sits on `<details>`, which does not toggle, so the tap target is below 44 px. Fix: move `px-4 py-3` onto the summary.

### Finding 21
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/document-editor-content.tsx
- **Line:** 3528
- **Anchor:** BS1 / arrêt preview failure
- **Comment:** A failed preview says only « Modifiez un champ pour réessayer » (also at l. 3550), so the user has to make a fake edit to retry. Fix: a « Réessayer » button that re-runs the render.

### Finding 22
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/dental-acts-table.tsx
- **Line:** 412
- **Anchor:** deactivate confirm
- **Comment:** The confirm says the code « n'apparaîtra plus dans le sélecteur d'actes des plans de traitement », which is false: the bulletin's picker is the only reader of `dentalActsApi.list` (`document-editor-content.tsx:1135`). Fix: « … n'apparaîtra plus dans le choix des codes du bulletin de soins. Les bulletins déjà enregistrés ne changent pas. »

### Finding 23
- **Severity:** Minor
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/dental-act-form-modal.tsx
- **Line:** 163
- **Anchor:** `DentalActFormModal` (code placeholder)
- **Comment:** The placeholder « ex. OBTU2 » teaches the internal mnemonic format that got bulletins rejected. Use « ex. DCH010010 ».

### Finding 24
- **Severity:** Suggestion
- **Category:** Breaking Change
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicCatalogSeeder.cs
- **Line:** 293
- **Anchor:** `CorrectSupersededDefaultsAsync` → `SaveChangesAsync`
- **Comment:** The first start after this ships updates about 146 rows per clinic in one save. That also writes about 146 audit rows into each cabinet's journal. Consider marking them as a system correction.
- **Challenge note:** Lowered Minor → Suggestion. There is no crash loop: a rare concurrent edit fails one start, and the next start re-reads and succeeds. The uncaught per-clinic save already existed on HEAD (l. 222).

### Finding 25
- **Severity:** Suggestion
- **Category:** Frontend
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** web/components/dental-act-form-modal.tsx
- **Line:** 66
- **Anchor:** `DentalActFormModal` (hydration)
- **Comment:** A category outside `CNAM_ACT_SECTIONS` is silently changed to « Soins conservateurs » on open and saved that way, although `cnamSectionTitle` says « a clinic's own category is shown as written ». Fix: keep the stored category and add it as an extra option.
- **Challenge note:** Lowered Minor → Suggestion. Every seeded and every previously offered category is in the list now, so only a row created through the API (the server does not validate categories) is affected. The same coercion existed before the withdrawal.

### Finding 26
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicCatalogSeeder.cs
- **Line:** 108
- **Anchor:** `SeedForClinicAsync` / `DentalActCatalogSeed.NamesOfficialAct`
- **Comment:** `NamesOfficialAct` treats a null coefficient as matching a null official one, so a seed row added later without a cotation would be confirmed in the same startup pass. The comment « see DentalActCatalogSeed's remarks » also points at nothing; no remark there covers `IsProvisional`. Fix: require a non-null official coefficient to confirm, and fix the pointer.
- **Challenge note:** Lowered Minor → Suggestion. All 144 seed rows carry a cotation today, so nothing is mis-confirmed.

### Finding 27
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicCatalogSeeder.cs
- **Line:** 213
- **Anchor:** `CorrectSupersededDefaultsAsync` (dental-act loop)
- **Comment:** One row can get up to three `act.Update(...)` calls plus `Confirm()`, each counted in `corrections`, so the log counts operations, not rows. Fix: compute the final state once, `Update` once, count rows, and extract a per-act method.
- **Challenge note:** Lowered Minor → Suggestion. In-memory only; the only effect is the logged number.

### Finding 28
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Application/Features/Doctors/Commands/SetDoctorCodeProfessionnelSanteCommand.cs
- **Line:** 20
- **Anchor:** `SetDoctorCodeProfessionnelSanteCommand.MaxLength`
- **Comment:** `MaxLength = 50` copies `DoctorConfiguration`'s `HasMaxLength(50)`, and trim-to-null is written in both the handler and `Doctor.SetCodeProfessionnelSante`. Fix: one `Doctor` constant used by both (the `AttendanceTerminal.MaxNameLength` pattern), with the entity owning normalisation.
- **Challenge note:** Lowered Minor → Suggestion. The values match today; this is only drift risk.

### Finding 29
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.UnitTests/Infrastructure/Persistence/DentalActOfficialTranscriptionTests.cs
- **Line:** 125
- **Anchor:** `RepositoryRoot`
- **Comment:** The `.git` file-or-directory walk is written twice (here and in `DentalActCatalogSeedTests.CnamLibPath`). Fix: `SolutionSources.Root().Parent` (Root finds `ClinicManagement.sln`, so it already works in a worktree).
- **Challenge note:** Lowered Minor → Suggestion. Test-only. `Root()` returns `api/`, not the repo root, hence `.Parent`.

### Finding 30
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** api/ClinicManagement.Infrastructure/Persistence/ClinicCatalogSeeder.cs
- **Line:** 84
- **Anchor:** new comment blocks (also `DentalActCatalogSeed.cs:89`, `CnamBs1BulletinRenderer.cs:82`, `CorrectionFor` remarks l. 384)
- **Comment:** These new comments run 3–26 lines, against `response-style.md` (« Code comments: one line »). The `CorrectionFor` rationale also appears three times (its remarks, the seeder, notes.md). Fix: one line each, with the reasoning in notes.md.
- **Challenge note:** Lowered Minor → Suggestion. No behaviour impact, and the surrounding files already use long remarks.

### Finding 31
- **Severity:** Suggestion
- **Category:** Device & UX / Code Quality
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** web/components/dental-acts-table.tsx
- **Line:** 55
- **Anchor:** `Cotation`
- **Comment:** The docstring says every DCH act ships without a cotation and that the estimate needs one; both are false since 2026-12-09/10. The « Cotation manquante » explanation is a hover-only `title`, which never shows on touch. Fix: update the comment and drop the `title`.
- **Challenge note:** Lowered Minor → Suggestion. « Cotation manquante » now shows only on rows an admin cleared.

### Finding 32
- **Severity:** Suggestion
- **Category:** Breaking Change
- **Verdict:** Confirmed (adjusted — was Minor)
- **File:** features/e2e-hot-paths/scenarios.md
- **Line:** 532
- **Anchor:** MONEY-30
- **Comment:** This branch rewrote MONEY-30 to describe a per-act CNAM estimate on the bulletin, which no longer exists. Fix: reword it as « no estimate on any screen », or put back the « no surface » wording.
- **Challenge note:** Lowered Minor → Suggestion. Two claims were wrong: there is no merge conflict (main edits l. 87 and l. 715, this branch l. 532), and the row is tier 1, so `check-coverage.mjs` does not count it.

### Finding 33
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Persistence/DentalActCatalogSeed.cs
- **Line:** 447
- **Anchor:** `FeeFor`
- **Comment:** It repeats `NamesOfficialAct`'s lookup and then calls `ConsultationActs.First(...)`, which is safe only because `NamesOfficialAct` already proved the code exists. Fix: one `TryFindOfficial(code)` shared by both.

### Finding 34
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** api/ClinicManagement.Infrastructure/Repositories/DentalActCodeRepository.cs
- **Line:** 67
- **Anchor:** `SectionRank`
- **Comment:** The repository's ordering reads `DentalActCatalogSeed.Sections`, a seed class. The sections are a product rule (sorting, the BS1 prothèse table, the web mirror). Move them to `Domain/Services`, beside `ProcedureTypeCategories`.

### Finding 35
- **Severity:** Suggestion
- **Category:** Frontend
- **Verdict:** Confirmed
- **File:** web/lib/pdf-page-images.ts
- **Line:** 50
- **Anchor:** `renderPdfShots`
- **Comment:** It now runs after every pause in typing. Each run starts pdf.js and draws 1600 px canvases (~14 MB per A4 page) that are never shrunk and cannot be cancelled, so a long session on an iPad can hit WebKit's canvas-memory cap. Fix: set `canvas.width = canvas.height = 0` after `toBlob`, and accept an abort signal checked between pages.

### Finding 36
- **Severity:** Suggestion
- **Category:** Frontend
- **Verdict:** Confirmed (adjusted — scope)
- **File:** web/lib/cnam.ts
- **Line:** 53
- **Anchor:** `isKnownCnamRegime` / `isKnownCnamLien` / `cnamLienRequiresRang`
- **Comment:** Dead code: these three functions and `parseHospitalised` (`lib/arret-travail.ts:45`) have no callers. Keep the `CNAM_*` arrays (the contract test parses them); delete the functions.
- **Challenge note:** Dropped `DentalActDto.isProvisional` and the `CnamInfo` type fields. They mirror the wire DTO, which is a type choice, not dead code.

### Finding 37
- **Severity:** Suggestion
- **Category:** Code Quality
- **Verdict:** Confirmed
- **File:** web/scripts/check-responsive.mjs
- **Line:** 1026
- **Anchor:** comment example
- **Comment:** This branch changed the comment to cite `cnamNomenclatureApi.listLetterValues()`, which does not exist. Restore HEAD's wording (`usersApi.listPaged()`, `suppliersApi.list()`).

### Finding 38
- **Severity:** Suggestion
- **Category:** Device & UX
- **Verdict:** Confirmed
- **File:** web/components/dental-acts-table.tsx
- **Line:** 144
- **Anchor:** `renderEmpty` (filtered branch)
- **Comment:** The filtered-empty state is a hand-made `<p>` plus a button. Use `EmptyState` (« Aucun code ne correspond à votre recherche » / « Effacer la recherche ») for the same look as the unfiltered branch.

## Review Summary

| Severity | Count |
|----------|-------|
| Critical | 1 |
| Major | 5 |
| Minor | 17 |
| Suggestion | 15 |
| **Total** | 38 |

Plus 24 UI enhancements in [`ui-review.md`](ui-review.md).
