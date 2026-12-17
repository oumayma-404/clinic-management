# QA plan — Agenda : les rendez-vous qui se chevauchent restent lisibles

**Written:** 2026-12-16
**Change under test:** `feature/agenda-overlap-readability` (worktree `.claude/worktrees/agenda-overlap`), uncommitted, on `origin/main` e417842a
**Rendering files in the diff:** 4 — `appointment-calendar.tsx`, `agenda-overflow-chip.tsx`, `agenda-appointment-preview.tsx`, `ui/hover-card.tsx` (+ `lib/agenda/overlap-layout.ts`, `slot-size.ts`)
**Blast-radius table:** `blueprint.md` § Blast radius (5 rows marked `must re-test`)
**Budget:** large (shared screen, every block) → tiers A, B, C, D · 26 scenarios
**Stack:** isolated — API :5096 + web :3096 (worktree) on a copy `clinic_agenda_qa`, throwaway bucket. Account `qa.doctor@ibnkhaldoun.test` (password only). No shared record is touched.

## Arrange (API, on the copy only)

Week of **Mon 2027-02-15** (empty in the copy), dentist Salma Ben Youssef, patients from the copy:

| Day | Visits |
|---|---|
| Tue 16/02 | the mock-up morning: 08:30–11:30 implant + 9 visits (09:00, 09:00, 09:15, 09:30, 09:45, 10:00, 10:00, 10:30, 11:00) |
| Wed 17/02 | 15 visits at 14:00 (30 min) + one lone visit at 10:00 |
| Thu 18/02 | 4 at 10:00 · 6 starting 10 min apart from 14:00 (1 h each) |
| Fri 19/02 | one lone visit at 11:00 (nothing else) |

## Tier A — happy path

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| A1 | `/appointments` Semaine | open the week | every painted block on Tue/Wed/Thu is ≥ 47 px wide and shows a name; Wed 14:00 shows a « +N » chip | browser | 1440 |
| A2 | same | same at tablet widths | same invariants; no sideways scroll of `main` | browser | 1180, 820 |
| A3 | Jour, Tue 16/02 | open the day | 10 blocks side by side, none cascaded (no outline), no chip | browser | 1440 |
| A4 | Jour, Wed 17/02 | open the day | painted + hidden = 16, every block ≥ 47 px; a chip only when the column fits < 16 cards at 48 px (at 1440 it fits 22 → no chip) | browser | 1440 |
| A5 | phone Jour, Tue 16/02 | open the day | every painted block ≥ 39 px wide; painted + hidden = 10 | browser | 390 |
| A6 | phone Semaine | open the week | Tue/Wed/Thu chains drawn as « N RDV » buttons; Fri's lone visit is a normal block | browser | 390, 320 |
| A7 | phone Semaine | tap a « N RDV » | the view switches to Jour on that day | browser | 390 |
| A8 | « +N » chip (Semaine, Wed) | click it | a popover lists exactly N names; clicking a row opens that visit's dialog | browser | 1440 |
| A9 | hover card | hover a block 600 ms | a card shows the patient's name and « HH:MM – HH:MM »; moving away closes it | browser | 1440 |
| A10 | « Taille des créneaux » | Filtres → Normale, then Grande | an hour row is ×1.5 then ×2 the Compacte height (±2 px); the hour at the top of the view stays within ±0.5 h | browser | 1440 |
| A11 | same | reload | the size is still Grande; key `apexa.agenda.taille.qa.doctor@ibnkhaldoun.test` = `large` | browser | 1440 |
| A12 | Semaine + Mois, light and dark (added after run 1, owner's request) | open both | every grid block has a 1 px contour on top/right/bottom, its colour differs from the block's fill, the 4 px rail is kept; a month chip has no contour | browser | 1440 |

## Tier B — alternate paths

| ID | Surface | Steps | Expected (observable) | Layer | Widths |
|----|---------|-------|-----------------------|-------|--------|
| B1 | Mois | open Filtres | no « Taille des créneaux » section | browser | 1440 |
| B2 | size storage | set another email's key to `large`, current to absent, reload | current account opens in Compacte | browser | 1440 |
| B3 | coarse pointer (CDP) | hover then tap a block | no hover card; the block keeps its `title`; the tap opens the dialog | browser | 1180 |
| B4 | keyboard (Semaine chip) | Tab to the chip, Enter | the popover opens and its first row is focusable | browser | 1440 |
| B5 | lone visit | Fri 19/02 in Semaine | the block spans its day column (width ≥ column − 12 px) | browser | 1440 |
| B6 | hover card vs drag | press a block, move 12 px, wait 700 ms, release over the header | no hover card while pressed; the visit has not moved (API) | browser + api | 1440 |

## Tier C — edge cases

| ID | Case | Steps | Expected (observable) | Layer | Widths |
|----|------|-------|-----------------------|-------|--------|
| C1 | 320 floor | phone Jour Tue at 320 | no sideways scroll of `main`; every block inside the grid | browser | 320 |
| C2 | owner's laptop | Filtres popover at 1536×730 | « Taille des créneaux » and « Légende » reachable (inside the viewport or scrollable) | browser | 1536×730 |
| C3 | narrow block | a cascaded block under 96 px wide | « N actes » / late pill hidden; its `aria-label` still names the acts | browser | 820 |
| C4 | dark mode | Semaine Tue | screenshot: cascaded cards separated by an outline | browser | 1440 |

## Tier D — regression sweep (blast-radius `must re-test`)

| ID | Blast-radius row | Area | Expected (observable) | Layer | Widths |
|----|------------------|------|-----------------------|-------|--------|
| D1 | `hourHeight` | drag a cascaded block 1 h later (Jour, Grande) | the visit's start moves by 1 h (API) | browser + api | 1440 |
| D2 | `hourHeight` | click an empty hour beside a stack (Grande) | the create dialog opens on that hour | browser | 1440 |
| D3 | `hourHeight` | « maintenant » line on today's week | the line exists and sits above the blocks (z-index ≥ blocks) | browser | 1440 |
| D4 | `renderAppointmentBlock` | « ⋯ » on a tall block | its menu opens with « Reporter… » | browser | 1440 |
| D5 | « Filtres » popover | agenda bar | the bar stays one row (height unchanged vs Compacte) | browser | 820, 1180 |
| D6 | Mois | open February | month chips render; a busy cell shows « +N » | browser | 1440 |

## Not covered, and why

| Area | Why not |
|------|---------|
| « au fauteuil » stretched block | needs a visit in the waiting room today; the live end goes through `liveBlockMinutes` unchanged, and the corpus covers the layout of a stretched end |
| congé band, closed-hours hatch | untouched code; covered by D6/A1 screenshots only |
| Windows app / Android shell | same web bundle; no shell bridge touched |
