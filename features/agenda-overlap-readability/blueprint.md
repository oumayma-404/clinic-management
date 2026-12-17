# Agenda: overlapping visits stay readable (blueprint)

**Status:** option chosen 2026-12-16 (Option 1, « Smarter layout »). **Built** on `feature/agenda-overlap-readability`;
what shipped and where it deviates from this plan: `notes.md`. Front-end only: no API change, no migration.
**Mock-up:** the « Agenda readability options » canvas (`https://claude.ai/artifact/UJf7Sj9bHUmoLpecEsMqM4`):
board *Today* against board *Option 1*, which is clickable (sizes, a visit, « +2 »).
**Branch from `origin/main` in a worktree.** The main checkout was on `feature/security-remediation`, two months
behind, and `appointment-calendar.tsx` differs from main by about 480 lines (dentist colours, waiting room, congés).

---

## Why (measured, read-only, prod, last 60 days, cancelled and absent visits excluded)

| Cabinet | Visits overlapping another | Deepest stack | Overlapping pairs starting ≥ 15 min apart |
|---|---|---|---|
| Dr Ferjaoui (2 dentists) | 83 % | 7+ (13 visits) | 56 % |
| Dr Wael Saad | 60 % | 5–6 | 50 % |
| TDental | 47 % | 4 | 33 % |
| Dr Omar | 38 % | 4 | 50 % |

- All four cabinets use the Windows app, and all four also use phones.
- About half of overlapping visits start a quarter-hour or more apart. Their name lines do not collide, so a
  cascade fits them without splitting the width.

What the code does today, on `origin/main`:

| Cause | Where |
|---|---|
| Every visit in a chain of overlaps gets `1/colCount` of the column for the **whole chain**, so a 3-hour implant makes every visit beside it 1/5 wide for 3 hours | `computeOverlapLanes` + `laneStyle`, `appointment-calendar.tsx` ~1400 and ~1645 |
| Lanes never widen into free space, so Chebbi alone at 11:00 next to the implant still gets 30 px | same |
| No cap and no « +N »: 6 visits at the same minute become 6 slivers | same |
| A 30-min visit is 24 px tall at 48 px/h, so it falls into `isVerySmall` and shows the name only, with no time, no act and no « ⋯ » | `renderAppointmentBlock` ~1766 |
| The hour height only grows to fill the screen. The user cannot make it taller | `hourHeight` ~1171 |
| Phone Semaine: 5 lanes in a ~46 px column, so each visit is a coloured line | phone branch ~1855 |
| Hover shows only the browser's plain `title` tooltip | `blockLabel` → `title` |

---

## Decisions (made; each one can be undone later)

| # | Decision | Why |
|---|---|---|
| D1 | **Mode chosen per chain of overlaps.** If side-by-side lanes would each be ≥ `readableLanePx` (112 px on desktop, 96 px on phone), keep lanes. Otherwise **cascade** | Jour on a computer (band ≈ 1 000 px) keeps today's look. Only a narrow column, Semaine or the phone, changes. Cascading on a wide band would cover second lines for no gain |
| D2 | **Cascade rule.** Visits whose starts are within one name line of each other (18 px, converted to minutes at the current hour height) sit **side by side**. A visit that starts later sits **on top, indented** one step: 14 px on desktop, 10 px on phone Jour. Depth = 1 + the deepest visit still running at its start, capped at 4 on desktop and 2 on phone | No name is ever covered. Each card keeps most of the width. The cap stops a long chain from drifting off the column |
| D3 | **Side-by-side mode widens into free lanes** (Google Agenda's « expand right »): a visit spans every lane to its right that has nothing in its time range | Fixes the « alone but narrow » case in lane mode too |
| D4 | **« +N » overflow.** A same-start group wider than fits (`minLanePx`: 48 px desktop, 40 px phone) shows the first `fit − 1` visits plus a « +N » chip. The chip opens a popover that lists the hidden visits; each row opens the visit | Nothing is hidden without a way in (frontend-web § 0). Same shape as the month view's « +N » |
| D5 | **« Taille des créneaux »**: Compacte / Normale / Grande = `HOUR_HEIGHT` × 1 / 1.5 / 2 as the **floor**. The existing « grow to fill the screen » still applies on top. **Default Compacte = today**, so nobody's screen changes size on the deploy day | A size change is a personal preference. Only dense cabinets need it, and a surprise taller grid would make everyone else scroll |
| D6 | The size control lives in **« Filtres »** (md and up), as a `ModeSegmented`. It is **remembered per account on this device**: `localStorage` key `apexa.agenda.taille.<email>`, following `lib/agenda/doctor-view.ts` | Same home and same storage rule as the praticien filter. The bar stays one row (820 px is its known risk) |
| D7 | **Phone keeps 64 px/h and gets no size switch.** At 64 px/h a 30-min visit already shows two lines | Removes no capability. The phone's problem is width, which D8 solves |
| D8 | **Phone Semaine:** a chain of ≥ 2 overlapping visits becomes **one « N RDV » block**, with one thin bar per visit in that visit's act colour (up to 8). Tapping it calls `onSelectDay(day)`, which opens that day in Jour. Single visits are unchanged | At ~46 px, « 4 / RDV » says more than 4 coloured lines. `onSelectDay` already exists (month → day) |
| D9 | **Hover card on the desktop block**, mouse only, built on Radix HoverCard (`@radix-ui/react-hover-card` 1.1.4 is **already a dependency**; only the `ui/` wrapper is new). **Information only**: patient, start–end + duration, every act, dentist, statut, présence, « devis », retard. **No buttons**, unlike the mock-up | Buttons in a hover card fight the drag gesture, and the block already carries « ⋯ » and the arrival bell. Touch keeps tap → dialog, so the card is never the only place this information appears (§ 9) |
| D10 | **Stacking by DOM order.** Blocks render sorted by start, then longer first. All stay `z-20`, because the sticky gutter and the move ghost (z-30) and the « maintenant » line (z-40) must stay above them. A cascaded block gets `outline outline-[1.5px] outline-card` as its separator | `box-shadow` is already used by `hover:shadow-md` and « En cours »'s `ring-2` (see `appointmentAppearance`'s note). No statut treatment uses `outline` |
| D11 | **Width tier by container query.** The block becomes `@container`. Below about 96 px of its own width, the « N actes » and « +retard » badges drop: the hover card and `aria-label` carry them. The **bell and « ⋯ » stay** (still gated on height, as today) | LEARNINGS « space-based gating hid a required affordance »: only information that is repeated elsewhere may drop, never a control. frontend-web § 10.2: an element whose width does not follow the window is sized with `@container` |

---

## Files to create

| File | Purpose |
|---|---|
| `web/lib/agenda/overlap-layout.ts` | **Pure, no imports** (the corpus check transpiles it alone). `layoutDayAppointments` (D1–D4) and `overlapClusters` (D8). The one owner of agenda overlap geometry |
| `web/lib/agenda/overlap-layout.corpus.json` | Scenarios and their expected placements, for the check below |
| `web/lib/agenda/slot-size.ts` | `SlotSize`, `SLOT_SIZE_SCALE`, `readSlotSize` / `writeSlotSize` (email-keyed, everything in try/catch, like `doctor-view.ts`) |
| `web/components/ui/hover-card.tsx` | Standard shadcn wrapper over `@radix-ui/react-hover-card` (Root / Trigger / Content, `PopoverContent`'s height-cap rule) |
| `web/components/agenda-appointment-preview.tsx` | The hover card's content, built from `AppointmentDto` with the same helpers the block uses (`appointmentActsSummary`, `appointmentStatusLabel`, `boardPresenceWord`, `blockDoctorName`) |
| `web/components/agenda-overflow-chip.tsx` | « +N » button + popover list (D4) |
| `features/agenda-overlap-readability/notes.md` | After shipping: what shipped and the traps (see Pitfalls) |

## Files to modify

| File | Change |
|---|---|
| `web/components/appointment-calendar.tsx` | **Delete** `computeOverlapLanes` and `laneStyle`. Add `placementStyle(bandLeftExpr, bandWidthExpr, placement)`. Measure the grid's **width** in the existing `ResizeObserver` effect (beside `gridViewportHeight`) and derive the band in px per view. `baseHourHeight = HOUR_HEIGHT * SLOT_SIZE_SCALE[size]` on desktop only (keep the literal `const HOUR_HEIGHT = 48`: `agenda-scroll` asserts it). Render placements in order; render overflow chips; phone Semaine → cluster blocks; desktop block wrapped in the hover card, `title` dropped there (aria-label kept), `@container` + D11. « Filtres » gains a « Taille des créneaux » section |
| `web/scripts/check-responsive.mjs` | Two new checks (Test strategy) |
| `web/components/CLAUDE.md` | Replace the lane sentence (« `computeOverlapLanes` packs … ») with the new owner and D1/D2 in one line each |
| `web/app/appointments/page.tsx` | Nothing, if the calendar reads the email itself. It already has `user` (`canEditAnyLeave(user?.role)`). Confirm `onSelectDay` is passed on phone too |

---

## Key signatures

```ts
// web/lib/agenda/overlap-layout.ts — pure; no imports; minutes from local midnight.
export interface LayoutInput {
  id: string
  startMin: number
  endMin: number          // the LIVE end: the caller passes liveBlockMinutes(…), never the booked duration
}

export interface LayoutOptions {
  bandPx: number          // one day's band in px; 0 = not measured yet → lanes mode, no overflow (today's behaviour)
  hourHeightPx: number
  nameLinePx: number      // 18
  readableLanePx: number  // 112 desktop · 96 phone
  minLanePx: number       // 48 desktop · 40 phone
  indentPx: number        // 14 desktop · 10 phone
  maxDepth: number        // 4 desktop · 2 phone
}

/** Geometry is in lane fractions + indent steps, so the calendar keeps positioning with CSS calc() (no drift on resize). */
export type Placement =
  | { kind: "block"; id: string; depth: number; slot: number; span: number; slots: number; minutesToNextStart: number }
  | { kind: "overflow"; ids: string[]; startMin: number; endMin: number; depth: number; slot: number; slots: number }

/** In paint order: later entries paint over earlier ones. */
export function layoutDayAppointments(items: readonly LayoutInput[], opts: LayoutOptions): Placement[]

/** Phone Semaine (D8): maximal chains of overlapping visits, singletons included. */
export function overlapClusters(items: readonly LayoutInput[]): { startMin: number; endMin: number; ids: string[] }[]
```

```ts
// appointment-calendar.tsx — the one place a placement becomes CSS
// left  = calc((bandLeft) + depth*indent px + ((bandWidth) - depth*indent px) * slot / slots)
// width = calc(((bandWidth) - depth*indent px) * span / slots - 2px)
const placementStyle = (leftExpr: string, widthExpr: string, p: Placement, indentPx: number): CSSProperties
```

```ts
// web/lib/agenda/slot-size.ts
export type SlotSize = "compact" | "normal" | "large"
export const SLOT_SIZE_SCALE: Record<SlotSize, number> = { compact: 1, normal: 1.5, large: 2 }
export function readSlotSize(email: string | null | undefined): SlotSize        // unknown or absent → "compact"
export function writeSlotSize(email: string | null | undefined, size: SlotSize): void
```

`renderAppointmentBlock(appointment, positionStyle, minutesToNextStart, colCount)` keeps its shape. `colCount`
becomes « lanes sharing the band » (`slots / span`) for the phone name-wrap rule, and the new options (cascaded or
not, the hover card on or off) go in one trailing options object rather than more positional arguments.

## Wiring

No DI and no provider: the size is local state in the calendar, seeded from `readSlotSize(user?.email)` **after**
mount (the hydration rule the `mounted` flag already follows) and written on change. The layout module is called
at the two render sites that call `computeOverlapLanes` today.

---

## Potential pitfalls

- **The live end, not the booked one.** `computeOverlapLanes` lanes a visit still « au fauteuil » past its booking
  by `liveBlockMinutes`. The new caller must pass the same `endMin`, or a stretched block is painted **under** the
  next patients.
- **`minutesToNextStart` keeps its meaning** (the next strictly later start across the whole day). The height
  floor `max(natural, min(floor, roomBelow))` is unchanged. Do not « improve » it to per-lane: the note at
  `MIN_APPT_HEIGHT` explains why a generous distance paints over a neighbour.
- **`bandPx === 0` on first paint.** Before the observer answers, fall back to lanes with no overflow. Otherwise a
  « +2 » flashes and then vanishes.
- **A size switch must not jump the scroll.** Read the hour at the top of the scrollport before the change and
  restore it after. Hang the effect on `hourHeight` as a number, never on an object (the `gridWindow` scar in
  `agenda-week-density/progress.md`).
- **Every `hourHeight` consumer moves together**: rows' `minHeight`, blocks, the « maintenant » line (reads the
  DOM), the drag hook's cell rects (read from the DOM), `createSelectionStyle` / `moveGhostStyle`. Nothing there
  hard-codes 48. Verify that in the diff, and in the browser.
- **Overflow chip:** a real `<button>`, `aria-label` « 2 autres rendez-vous à 09:00 », carries
  `AGENDA_NO_DRAG_ATTR`, and goes `pointer-events-none` during a drag like the blocks. Visits behind it **cannot be
  dragged** from the grid. The edit dialog is the route, which is the same argument as the « ⋯ » height gate, so
  write that sentence beside it.
- **Hover card:** `openDelay` ≈ 400 ms so a mouse crossing the grid does not flash cards. Never open while
  `gridDrag.dragActive`. Radix HoverCard already ignores touch, so do not add a touch path. Its content uses the
  `PopoverContent` height cap (`--radix-…-available-height`); do not add a `max-h` that overrides it (the CLAUDE.md
  popover trap).
- **Drop `title` only where the hover card is mounted** (desktop). Two tooltips on one block reads as a bug.
  `aria-label` stays everywhere (§ 13).
- **Tablet band (md to lg)** is 116 px inside a horizontal scroller. That is the cascade branch with `fit = 2`.
  Check it at 820 px.
- **Phone Semaine cluster block:** a real `<button>` with an aria-label listing the visits (« 4 rendez-vous de
  09:00 à 10:00 : Kefi, Ben Salah, … »). The 28 px floor still applies. It replaces the lanes **only** when
  `isNarrow && view === "week"`.
- **Cancelled visits** (shown when « Afficher annulés » is on) take part in the layout like today. Do not drop them
  from it, or a struck-through block lands under a live one.
- **This file is hot.** Several features landed in it this month. Work from `origin/main`, `git status` before
  staging, `ListAgents` before the edit (shared-stack § 6).

---

## Blast radius (regression-safety § 1)

| Symbol touched | Who else consumes it | Verdict |
|---|---|---|
| `computeOverlapLanes` (deleted) | Semaine + Jour render sites only | replaced. `agenda-layout-has-one-owner` stops a second copy |
| `laneStyle` (deleted) | the same two sites | replaced by `placementStyle` |
| `hourHeight` / `baseHourHeight` | rows, blocks, now-line, drag cell rects, create/move previews, scroll effects | **must re-test** (drag, click-to-create, now-line, scroll restore) |
| `renderAppointmentBlock` | every block, desktop + phone | **must re-test**: click, drag start, « ⋯ », bell, presence, late badge, devis chip, doctor chip |
| phone Semaine branch | phone Semaine only | changed by design (D8) |
| « Filtres » popover | desktop bar md+ | **must re-test** the bar stays one row at 820 / 1180 (only the popover's content changes) |
| `apexa.agenda.*` storage | `doctor-view.ts` (`.praticien.`) | separate key, no collision |
| `ui/hover-card.tsx` (new) | none | safe |
| `check:responsive` `agenda-scroll`, `agenda-phone-week-gutter`, `agenda-gestures` | their literals and counts are unchanged | must still pass |
| Month view, congé bands, closed-hours hatch | not touched | regression sweep only |

---

## Test strategy

`web/` has no test runner, so the gate is `check:responsive` + `tsc --noEmit` + `build`, plus a browser pass.

1. **`check:responsive` → `agenda-layout-corpus`** (new). Transpile `lib/agenda/overlap-layout.ts` with
   `typescript.transpileModule` (`typescript` is already a devDependency), import it from a `data:` URL, and run
   `overlap-layout.corpus.json`. Invariants, all asserted per scenario:
   - every input id appears **exactly once**, as a block or inside one overflow chip;
   - **no two name lines collide**: for any two placed blocks that overlap in time, their top `nameLinePx` strips
     (in px from `bandPx`) do not intersect;
   - every placed width ≥ `minLanePx` (when `bandPx ≥ minLanePx`);
   - paint order is start-ascending, and a block that covers another comes after it;
   - a visit overlapping nothing gets the full band (`depth 0, span = slots = 1`);
   - **wide band (1 000 px) with ≤ 8 overlaps ⇒ no cascade** (all `depth 0`): Jour on a computer keeps today's look;
   - `bandPx = 0` ⇒ lanes mode, no overflow.

   Scenarios: the mock-up morning (implant 08:30–11:30 plus 9 visits), 4 at the same minute, back-to-back
   15-min visits, a 4 h visit with singles after it, a waiting-room stretched end, 15 at the same minute
   (Ferjaoui-shaped), and each one at 116 / 160 / 332 / 1 000 px. Two tripwires: an empty corpus fails, and so
   does a corpus where no scenario produces an overflow.
2. **`check:responsive` → `agenda-layout-has-one-owner`** (new). `appointment-calendar.tsx` declares no
   `computeOverlapLanes`, no `colEnds`, and no `/ colCount` lane arithmetic, and imports `layoutDayAppointments`.
   Comments are masked, as in N40.
3. `npx tsc --noEmit` and `npm run build`.
4. **Browser: `/test-in-browser`**, on an isolated stack with its own throwaway cabinet. Create its visits over
   the API, shaped like the measured mornings. Never touch shared records.

   | Tier | Scenarios |
   |---|---|
   | A happy | Semaine dense day at 1440 / 1180 / 820; Jour at 1440 (looks like today); phone Jour + Semaine at 390 and 320 |
   | B switch | Compacte → Normale → Grande: scroll stays on the same hour; reload keeps the size; another account on the same PC does not inherit it |
   | C hover | mouse shows the card after the delay; no card during a drag; with coarse pointer emulated (CDP), no card and a tap opens the dialog |
   | D overflow | « +2 » opens the list; a row opens the right visit; the keyboard reaches the chip and the rows |
   | E sweep | drag a cascaded block (lands on the right slot), click-to-create beside a stack, now-line above the blocks, « au fauteuil » stretched block, « ⋯ » actions, arrival bell, congé band, Mois, dark mode, the 730 px-tall laptop |

---

## Rollout

- One PR, no migration, no API change. Push and deploy only with her OK.
- After the deploy: tell the four dense cabinets about « Taille des créneaux », since its default is Compacte. Her
  call on the channel.

## Out of scope

- Columns per dentist (option 2), a « Liste » view (option 3), real chairs (option 4).
- Drag-to-resize, and the month view's desktop « +N autres » (it already opens the day on a cell click).
