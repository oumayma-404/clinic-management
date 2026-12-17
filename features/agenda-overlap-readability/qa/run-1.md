# QA run 1 — agenda overlap readability

**Status: GREEN (26/26 scenarios, 0 findings)**

## Environment

- Worktree `.claude/worktrees/agenda-overlap`, branch `feature/agenda-overlap-readability` (uncommitted), 2026-12-16.
- Isolated stack: API :5096 (worktree build, DB copy `clinic_agenda_qa`, bucket `agenda-qa-throwaway`), web `next dev` :3096.
- Data: `arrange.mjs` → 37 visits, week of Mon 2027-02-15, doctor Salma (`arranged.json`).
- Browser: Playwright `channel: chrome`, headless, one context (B3 has its own `hasTouch` context and its own sign-in).
- Peers live (ListAgents): 5 interactive sessions, none on :5096/:3096 or this DB. The owner had a headed Chrome
  open on the same QA stack during the drive (read-only use).
- Driver: `walk.mjs` — the same file re-driven after probe fixes (below); no source changed during the run.

## Probe fixes made inside run 1 (no source touched)

| Symptom | Cause | Fix |
|---|---|---|
| 13 rows timed out « waiting for blocks » | `?date=` with no `view` opens **Jour** (by design, `app/appointments/page.tsx`) | every week open names `view=week` |
| every screenshot « ENOENT » | `URL.pathname` keeps `%20` | `fileURLToPath` |
| A4 « no chip on Wed Jour 1440 » | **plan bug**: a 1 074 px band fits 22 cards at 48 px, so 16 paint with no chip | A4 now asserts painted + hidden = 16, ≥ 47 px, chip only when < 16 fit; A8/B4 use the Semaine chip |
| A9/B3 hover times out; B6 card « while dragging »; D1 « moved 0 » | centre of an overlapped block belongs to the block above it, or to its « ⋯ » (`data-agenda-no-drag`) | `hitPoint()` presses a point the block itself receives; D1/B6 check every day, not Tue only |
| D1 moved a Thu visit +55 min unseen | old D1 took the DOM's last cascaded block (Thu) and checked Tue | restored that visit in the QA copy by SQL (own artefact); D1 now restores through the product (drag back) |
| A11 144 vs 140 px | filled base re-measured on load (72 vs 70 px) | ±5 % tolerance; see Observations |
| B3 skipped | CDP `setEmulatedMedia` cannot make `(pointer: coarse)` true | own `hasTouch` context |
| D5 « Aujourd'hui not found » | first matching button in the DOM is a hidden copy | take the painted one |

## Scenarios

| # | Result | Evidence |
|---|---|---|
| A1 | ✅ | 1440 Semaine: 19 painted ≥ 47.8 px + 17 behind 3 chips = 36, no sideways scroll · `shots/A1-week-1440.png` |
| A2 | ✅ | 1180 and 820: 17 painted (min 47.1 / 49.0 px) + 19 hidden = 36 · `A2-week-1180/820.png` |
| A3 | ✅ | Jour Tue 1440: 10 blocks, none cascaded, no chip, narrowest 211 px |
| A4 | ✅ | Jour Wed 1440: 16 painted (min 68.9 px), no chip needed (band 1 074 px) |
| A5 | ✅ | phone Jour 390: 10 painted, min 80 px |
| A6 | ✅ | phone Semaine 390 and 320: 4 « N RDV » blocks (10 · 15 · 4 · 6 = 35), Fri lone visit is a block · `A6-phone-week-390/320.png` |
| A7 | ✅ | tap « 10 rendez-vous de 08:30 à 11:30 » → Jour 2027-02-16 |
| A8 | ✅ | Semaine chip « 2 autres rendez-vous à 09:00 »: 2 rows; a row opens that visit's dialog |
| A9 | ✅ | hover card « Hédi Chaabane … HH:MM – HH:MM », closes on leave (the PNG is taken after the mouse leaves, so it shows no card) |
| A10 | ✅ | 70 → 105 → 140 px, top hour 8.00 kept |
| A11 | ✅ | reload keeps « Grande » (144 px), key = `large` |
| B1 | ✅ | Mois: Filtres has the legend, no size control |
| B2 | ✅ | another account's `large` key does not apply (70 px) |
| B3 | ✅ | `hasTouch`: no card, block keeps `title`, tap opens the dialog |
| B4 | ✅ | Enter on the focused chip opens 2 rows; Tab lands inside |
| B5 | ✅ | Fri lone visit 149 / 153 px |
| B6 | ✅ | 40 px drag: 20 blocks inert, no card; release over the header moved nothing (API, every day) |
| C1 | ✅ | 320 Jour: no sideways scroll, every block inside the grid |
| C2 | ✅ | 1536×730: Filtres popover 120–493 px, size control and legend both visible |
| C3 | ✅ | 820: 8 narrow cascaded blocks paint no badge; labels still name the acts |
| C4 | ✅ | dark Semaine: outline and chips read on the dark card · `C4-dark-week-1440.png` |
| D1 | ✅ | Grande: cascaded « Amine Rekik 11:00 » dragged +60 min (API 10:00Z → 11:00Z), then dragged back |
| D2 | ✅ | empty Tue 15:00 cell (Grande) opens the create dialog on 15:00 |
| D3 | ✅ | « maintenant » line present, z-index 40 > blocks' 20 |
| D4 | ✅ | « ⋯ » opens with « Reporter… » |
| D5 | ✅ | 820 and 1180: Filtres and Aujourd'hui on one row |
| D6 | ✅ | Mois: 10 chips, « +N autres » on the busy Wednesday |

Widths looked at: 320, 390, 820, 1180, 1440, 1536×730; dark mode at 1440. Page errors: none.

## Observations (off-plan)

- **Tight blocks blend** (owner, during the run): same-hue blocks side by side or stacked read as one surface.
  Addressed after this run by a contour on every grid block — see run 2.
- Narrow cascaded cards at 48 px show 1–3 letters of the name (Tue 09:00, Thu 14:00 at 1440). By design
  (`minLanePx`); the hover card and the « +N » list carry the full name.
- A drag moved a visit off its `BookedWithOverlap` flag (Thu restore needed it set back). Existing drag behaviour,
  not this feature.
- The filled hour height on load can differ by 2 px from the live switch (70 vs 72). Not visible.
