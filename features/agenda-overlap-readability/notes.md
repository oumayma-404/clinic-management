# Agenda: overlapping visits stay readable — what shipped

Option 1 of `blueprint.md` (2026-12-16). Front-end only: no API change, no migration.

## The agenda lays a day out through one pure module

- `web/lib/agenda/overlap-layout.ts` decides where every visit sits; `appointment-calendar.tsx` only turns a
  `Placement` into a `calc()` (`placementStyle`). `computeOverlapLanes` and `laneStyle` are deleted.
- **Two modes per chain of overlapping visits.** Lanes (side by side, each visit widening right into free lanes)
  while every lane stays ≥ `readableLanePx`; otherwise a **cascade**: later groups sit on top, indented one step
  per level, and what a group cannot hold at `minLanePx` goes behind a « +N » chip.
- The band width is **measured** (`overlayRef` in the existing ResizeObserver). `0` on first paint → plain lanes,
  no chip, so nothing flashes.
- ⚠️ The module is **import-free on purpose**: `check:responsive`'s `agenda-layout-corpus` transpiles it alone and
  runs `overlap-layout.corpus.json` through it. An import there breaks the only test it has, and
  `agenda-layout-has-one-owner` fails on one.

## How a cascade group is formed (deviates from the blueprint's one-line rule)

The blueprint said « starts within one name line sit side by side ». Built literally, a chain of starts 10 min
apart (each within one line of the previous) became one ever-wider group and most of it went behind the chip.
The rule is two phases:

| Phase | Who joins the group | If they do not fit |
|---|---|---|
| A | starts within one name line of the group's **first** start | behind the chip — no cascade could show them |
| B | chained starts (within one line of the **previous** one) | while they land in a shown lane. Otherwise the chain is **cut at its widest gap**, if that gap leaves the covered name `COVERED_NAME_MIN_SHARE` (0.6) of its line; with no such gap, it joins and hides |

- 0.6 of an 18 px line leaves ~11 px, the cap height of the 12 px name.
- Measured on the mock-up morning: 5 hidden visits → 2 at 116 and 144 px.
- **The depth is clamped** so two cards still fit at `minLanePx` (one, on a band too narrow for two). Without the
  clamp a deep group at 116 px had `fit = 1` and showed a chip alone, its whole group hidden.

## Device tuning lives in the calendar, not the module

| | readableLanePx | minLanePx | indentPx | maxDepth | nameLinePx |
|---|---|---|---|---|---|
| Desktop | 112 | 48 | 14 | 4 | 18 (`MIN_APPT_HEIGHT`) |
| Phone | 96 | 40 | 10 | 2 | **28** (`MIN_APPT_HEIGHT_PHONE`) |

- ⚠️ Phone `nameLinePx` is 28, not the blueprint's 18: `nameLinePx` **is** the block's height floor, and a phone
  block's floor is 28. With 18, the cascade would treat the lower 10 px of a phone name line as free to cover.
- The corpus check reads these two objects from `appointment-calendar.tsx`; they are never copied.

## « Taille des créneaux » scales the FILLED hour height (deviates from D5)

- `hourHeight = isNarrow ? fill : round(fill × SLOT_SIZE_SCALE[size])` — ×1 · ×1.5 · ×2.
- ⚠️ The blueprint said `HOUR_HEIGHT × scale` as a floor under the fill. On a laptop the fill is already ~80 px/h,
  so `48 × 1.5 = 72` changed nothing and « Normale » looked exactly like « Compacte ».
- Default Compacte = the agenda as it was. Per account on this device: `apexa.agenda.taille.<email>`.
- The hour at the top of the view is kept across a switch (`pendingScrollHourRef`, applied by the initial-scroll
  effect).
- Hidden in Mois (no hour grid) and absent on a phone (D7: the phone's problem is width).

## The « +N » chip

- A real `<button>` with `AGENDA_NO_DRAG_ATTR`, aria-label « N autres rendez-vous à HH:MM »; its popover lists the
  hidden visits as the month view's chips, each opening the visit.
- ⚠️ A visit behind the chip **cannot be dragged** from the grid: the edit dialog is the route, the same argument
  as the « ⋯ » height gate.
- ⚠️ The chip is one name line tall (18 px desktop, 28 px phone) — small for a gloved finger on a tablet. Every
  hidden visit is also reachable in Jour, where the band is wide and the chain goes back to lanes.

## Phone Semaine: one « N RDV » block per chain (D8)

- A chain of two or more is `renderPhoneWeekCluster`: the count, « RDV » from 40 px tall, one bar per visit in its
  hue (up to 8), and a tap opens that day in Jour. A lone visit is drawn as before.

## Every block has a contour (added after QA run 1, owner's request)

- Tight visits of one hue read as one surface. Each grid block now has a 1 px edge on top/right/bottom in its own
  hue at `--act-tint-edge` (the dashboard act card's hairline token); the 4 px rail and the statut strip are
  unchanged. A « créneau occupé » takes the warning ink, a cancelled visit the muted one.
- A `border`, not an inset ring: `box-shadow` already carries hover elevation and the « En cours » ring.
- Grid blocks only (`appointmentAppearance(…, { contour: true })`). Month chips stay without: their row height is
  counted (`PHONE_MONTH_CHIP_ROW_PX`).
- Side effect: an « Absent » visit's dashes now run round the whole block, not just the rail.

## Hover card (mouse only)

- `ui/hover-card.tsx` + `agenda-appointment-preview.tsx`, 400 ms delay, never during a drag, closed by the block's
  click. Information only — no buttons (they would fight the drag).
- The block's `title` is dropped only where the card is mounted; a coarse pointer keeps it. `aria-label` stays
  everywhere.
- Below ~96 px of its own width (`@container`) a block drops the late pill and the « N actes » badge — both are in
  the card and the aria-label. The bell and « ⋯ » are never dropped.

## Guards

- **N67 `agenda-layout-corpus`** — every visit exactly once · a chip hides ≥ 2 and never its whole group when the
  band holds two cards · start-ascending paint order · inside the band and ≥ `minLanePx` · a later card leaves a
  covered name its 0.6 · a lone visit takes the whole band · a band wide enough for every lane does not cascade ·
  band 0 is plain lanes. Tripwires: no chip, no cascade or no side-by-side lanes anywhere in the corpus.
- **N67 `agenda-layout-has-one-owner`** — no first-fit lane packer or retired name outside the owner; the calendar
  calls `layoutDayAppointments`; the owner imports nothing.
- Both were proved red on six deliberate breaks (no name floor, a chip dropping a visit, never lanes, no depth
  clamp, an import in the owner, a second packer).
