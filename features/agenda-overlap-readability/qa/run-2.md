# QA run 2 — agenda overlap readability

**Status: GREEN (27/27 scenarios, 0 findings)**

## What changed since run 1

- Owner's request during run 1: every grid block gets a contour, so tight visits stop blending
  (`appointmentAppearance(…, { contour: true })` in `web/components/appointment-calendar.tsx`).
- Plan row **A12** added for it. No other source change; same `walk.mjs`.

## Environment

Same as run 1: worktree build on API :5096 / web `next dev` :3096, DB copy `clinic_agenda_qa`, same 37 visits.
Dev server hot-reloaded the change before the drive. The owner's headed Chrome was open on the same stack.
`tsc --noEmit` and `check:responsive` (100 checks) green after the edit; `npm run build` deferred — it shares
`.next` with the dev server the owner is testing on.

## Scenarios

All 26 rows of run 1 ✅ again, with the same figures (A1 19 + 17 = 36 at 1440; A2 17 + 19 at 1180/820; A6 35 in
4 clusters at 390/320; A10 70/105/140; B3 `hasTouch`; D1 +60 min and back; D5 one row at 820/1180).

| # | Result | Evidence |
|---|---|---|
| A12 | ✅ | light 22/22 and dark 22/22 grid blocks: 1 px top/right, 4 px rail, edge colour ≠ fill; month chip border-top 0 px · `shots/A12-contour-light.png`, `A12-contour-dark.png` |

Eye pass on the contour: 1440 Semaine and Jour (16 at 14:00), 390 Jour, dark 1440 — every block reads as its own
card, the cascaded white outline still separates a card from the one under it.

## Observations (off-plan)

- Run 1's observations stand (narrow cascaded names, drag clearing `BookedWithOverlap`, 2 px fill wobble).
