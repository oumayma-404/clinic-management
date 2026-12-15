# QA plan — Patient search everywhere (+ role label « Assistant(e) / Secrétaire »)

**Written:** 2026-12-15
**Change under test:** worktree `feature/patient-search-everywhere` (uncommitted, from origin/main d900b8c4)
**Rendering files in the diff:** 26 — 7 pickers → `PatientPicker`, 5 server-searched boxes, 10 list placeholders, 6 role-label sites
**Blast-radius table:** `progress.md` § Blast Radius (9 rows; rows 1, 3, 4, 6, 9 `must re-test`)
**Budget:** large (shared rule + 7 pickers) → tiers A, B, C, D · 30 scenarios
**Fixtures:** chosen by `walk.mjs` from the QA copy's own API (`fixtures.json`): P = an active patient with a
phone, a N° and an invoice; N = the patient whose N° is the smallest 2-digit one (« 12 »-style AC-4 probe);
X = an archived patient owning a record row; ACC = a patient whose last name carries an accent.

## Tier A — happy path

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| A1 | `/appointments?newAppointment=1` | open « Patient » picker, type P's phone fragment (last 4 digits) | P listed; row shows name + « N° n · phone » | browser | 1440 |
| A2 | same | type « N° n » of P, pick it | P listed first; trigger reads P's name | browser | 1440 |
| A3 | `/factures` « Nouvelle facture » | picker: type P's N° | P found with N° · phone line | browser | 1440 |
| A4 | `/treatment-plans` « Nouveau devis » | picker: type « nom prénom » (reversed order) of P | P found | browser | 1440 |
| A5 | `/lab-orders` « Nouveau bon » | picker: type P's phone fragment | P found | browser | 1440 |
| A6 | `/waiting-list` « Ajouter » | picker: type P's N° | P found | browser | 1440 |
| A7 | `/documents/prescription` | picker: type P's phone, pick | trigger shows P's name; editor's patient name field/preview carries P's name | browser | 1440 |
| A8 | — | `GET /patients?searchTerm=<N's number>&limit=20` | first row is N (exact N° first) | api | — |
| A9 | lists by phone/N° (AC-3) | `GET` invoices / treatment-plans / lab-orders / waiting-list / caisse ledger / chèques / reste-à-payer with `searchTerm`=P's phone and =P's N° | each list that holds a P row returns it; none returns another patient's row only | api | — |
| A10 | `/factures` | type P's N° in the list's search box | P's invoice rows shown; placeholder « N° de facture, nom, téléphone ou N° du patient… » | browser | 1440 |
| A11 | `/users` | read the role column and the create dialog's role select | « Assistant(e) / Secrétaire » shown; no « Secrétaire » alone | browser | 1440 |

## Tier B — alternate paths

| ID | Route / surface | Steps | Expected (observable) | Layer | Widths |
|----|-----------------|-------|-----------------------|-------|--------|
| B1 | RDV picker, `/api/patients*` aborted | type a name | « Réessayer » shown, never « Aucun patient »; un-abort + Réessayer → results | browser | 1440 |
| B2 | RDV picker | type one letter « a » | no request, no list; type « 7 » → a request goes out | browser | 1440 |
| B3 | RDV picker | type « zzqxw » | « Aucun patient pour « zzqxw ». » | browser | 1440 |
| B4 | `/factures` → edit an existing invoice | open the edit form | picker trigger shows the invoice's patient name (not « Choisir… », not « Patient choisi ») | browser | 1440 |
| B5 | `/appointments?patientId=<P>` deep link | dialog opens with P preset | trigger shows P's name (read by id) | browser | 1440 |
| B6 | `/documents/prescription?patientId=<P>` | editor opens on P | trigger shows P's name; no failure notice | browser | 1440 |
| B7 | `/waiting-list` → edit an entry | open the edit form | picker disabled, shows the entry's patient name | browser | 1440 |
| B8 | — | `GET /patients?searchTerm=<X's name>` (no includeArchived) | X absent (pickers exclude archived) | api | — |
| B9 | RDV picker, « Mrad » answer held 2.5 s | type « zzqxw » (empty), then « Mrad » | « Recherche… » while « Mrad » is pending — never « Aucun patient pour « Mrad » » (added in run 1) | browser | 1440 |
| B10 | header search, same hold | « zzqxw », then « Mrad » held 2.5 s | no « Aucun patient » while pending; P listed after (added in fix cycle 1) | browser | 1440 |
| B11 | « Qui arrive ? », same hold | « zzqxw », then « Mrad » held 2.5 s | no « Aucun patient » while pending; P listed after (added in fix cycle 1) | browser | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 px | RDV dialog, picker open with results | name + N° · phone wrap inside the popover; `main` and dialog have no horizontal scroll | browser | 320 |
| C2 | coarse pointer | same, touch context (390) | each result row ≥ 44 px tall | browser | 390 coarse |
| C3 | accent | search ACC's last name without its accent, in the RDV picker | ACC found | browser | 1440 |
| C4 | archived in a list (AC-5) | `GET` the list holding X's row with `searchTerm`=X's last name / N° | X's row returned | api | — |
| C5 | 1536 × 730 | RDV dialog, picker open with 8+ results | popover fits on screen or scrolls inside itself; footer reachable | browser | 1536×730 |

## Tier D — regression sweep (from the blast-radius table)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | #1 | `/patients` search by phone and by N° | P found both ways; placeholder « Nom, téléphone ou N° » | browser | 1440 |
| D2 | #1 | `/fichiers` search by name | P's card shown | browser | 1440 |
| D3 | #3 | old keys still match: invoice number, devis number, lab prosthetist, waiting-list note | each returns its row | api | — |
| D4 | #3 | `/treatment-plans` search by P's N° | both halves narrow; devis section shows P's devis if any | browser | 1440 |
| D5 | #4 | caisse: a dépense found by its libellé; chèques found by bank | rows returned | api | — |
| D6 | #6 | header search: P's N° | P listed with « N° n · phone » | browser | 1440 |
| D7 | #6 | `/salle-attente` « Qui arrive ? »: P's phone | P listed (RDV du jour or Sans RDV) with N° / phone | browser | 1440 |
| D8 | #6 | staff chat « Lier un patient »: P's N° | P listed with detail line | browser | 1440 |
| D9 | #6 | devis workspace « Changer de patient »: P's N° | P listed with detail line | browser | 1440 |
| D10 | #9 | `/users` at 320 and 820 | role label wraps or fits; no horizontal page scroll | browser | 320, 820 |
| D11 | #9 | sidebar foot as the secretary (qa.secretary) | « Assistant(e) / Secrétaire » readable in the rail foot | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| Saving any RDV / facture / devis / bon / document | the change is the picker, not the save; money and clinical rows stay read-only (verification.md § 7) |
| `/recurring-series`, `/creances` | retired screens — their endpoints are covered by A9 / D3 |
| Photo import « Autre patient » | needs camera files; `PatientSearchList` is also the file-move dialog, which needs a stored file — covered by the shared component's unit (same code as D8's shape) |
| Feedback e-mail / congé notice wording | server-side label, covered by `FeedbackTests` / `StaffLeaveCommandTests` + guard N62 |
| `e2e/specs/booking-browser.spec.ts` | needs the e2e bootstrapped database; the placeholder it matches is checked by A1 |
