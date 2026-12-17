/**
 * Where each visit of one agenda day sits in its column — **the one owner of overlap geometry**
 * (`features/agenda-overlap-readability`). `appointment-calendar.tsx` turns a placement into CSS and nothing else.
 *
 * ⚠️ **Pure and import-free, on purpose.** `check:responsive`'s `agenda-layout-corpus` transpiles this file alone
 * and runs `overlap-layout.corpus.json` through it, so an import here breaks the only test it has.
 *
 * ── The two modes, chosen per chain of overlapping visits ───────────────────────────────────────────────────
 *
 * **Lanes** — side by side, Google-style, and each visit widens right into lanes that are free for its whole time
 * range. Kept whenever every lane would still be `readableLanePx` wide: Jour on a computer (a ~1 000 px band) looks
 * exactly as it always did.
 *
 * **Cascade** — for a narrow band (Semaine, a tablet, a phone), where five lanes of a 150 px column are five
 * coloured lines. Visits whose names would collide — starts closer than one name line, `nameLinePx` converted to
 * minutes at the current hour height — share a « group » and go side by side (packed into lanes, so back-to-back
 * visits reuse one). A later group sits ON TOP of what is still running, indented one step per level, so every
 * card keeps most of the width and no name is lost: a later group starts at least `COVERED_NAME_MIN_SHARE` of a
 * name line below every earlier name.
 *
 * ⚠️ **Nothing is hidden without a way in.** A group wider than the band can hold at `minLanePx` shows
 * `fit − 1` visits and one overflow chip listing the rest (the month view's « +N », one surface over).
 */

/** One visit of the day, in minutes from local midnight. */
export interface LayoutInput {
  id: string
  startMin: number
  /** The LIVE end — `liveBlockMinutes(…)`, never the booked duration — or a stretched « au fauteuil » block is laid out under the next patients. */
  endMin: number
}

export interface LayoutOptions {
  /** One day's band, in px. `0` = not measured yet → lanes, no overflow (the behaviour before this module). */
  bandPx: number
  hourHeightPx: number
  /** The height of a block's name line — what must never be covered. */
  nameLinePx: number
  /** Below this, side-by-side lanes are slivers and the chain cascades instead. */
  readableLanePx: number
  /** The narrowest card worth painting; a group that cannot keep it overflows into a chip. */
  minLanePx: number
  /** One cascade level's indent. */
  indentPx: number
  /** Cascade levels before a chain stops drifting right. */
  maxDepth: number
}

/**
 * Geometry as lane fractions + indent levels, so the calendar keeps positioning with CSS `calc()` against the
 * band (no px drift while the window resizes between two measurements):
 *
 *   inset = depth × indentPx · avail = band − inset
 *   left  = band.left + inset + avail × slot / slots · width = avail × span / slots
 */
export type Placement =
  | {
      kind: "block"
      id: string
      startMin: number
      depth: number
      slot: number
      span: number
      slots: number
      /** Distance to the next STRICTLY later start of the whole day (`Infinity` when none) — the height floor's cap. */
      minutesToNextStart: number
    }
  | {
      kind: "overflow"
      /** The hidden visits, earliest first. */
      ids: string[]
      startMin: number
      endMin: number
      depth: number
      slot: number
      slots: number
    }

interface Item {
  id: string
  startMin: number
  endMin: number
}

const overlaps = (a: Item, b: Item) => a.startMin < b.endMin && b.startMin < a.endMin

/**
 * How much of a covered name line must stay visible for a chained start to cascade over it rather than join its
 * group (and perhaps go behind the chip). 0.6 of an 18 px line leaves ~11 px: the cap height of the 12 px name.
 */
const COVERED_NAME_MIN_SHARE = 0.6

/** Earliest first, then longer first (it paints under), then id — so equal inputs always lay out the same way. */
function sorted(items: readonly LayoutInput[]): Item[] {
  return items
    .map((it) => ({ id: it.id, startMin: it.startMin, endMin: Math.max(it.endMin, it.startMin + 1) }))
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Maximal chains of visits that overlap one another, in start order (singletons included). */
function chains(items: Item[]): Item[][] {
  const out: Item[][] = []
  let current: Item[] = []
  let maxEnd = -Infinity
  for (const it of items) {
    if (current.length > 0 && it.startMin >= maxEnd) {
      out.push(current)
      current = []
      maxEnd = -Infinity
    }
    current.push(it)
    maxEnd = Math.max(maxEnd, it.endMin)
  }
  if (current.length > 0) out.push(current)
  return out
}

/** First-fit lanes: a lane frees once its last visit has ended. */
function packLanes(items: Item[]): { laneOf: Map<string, number>; count: number } {
  const laneEnds: number[] = []
  const laneOf = new Map<string, number>()
  for (const it of items) {
    let lane = laneEnds.findIndex((end) => end <= it.startMin)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(it.endMin)
    } else {
      laneEnds[lane] = it.endMin
    }
    laneOf.set(it.id, lane)
  }
  return { laneOf, count: laneEnds.length }
}

/** How many lanes, from its own rightwards and below `limit`, a visit may cover without meeting another in time. */
function spanOf(item: Item, lane: number, limit: number, members: Item[], laneOf: Map<string, number>): number {
  let span = 1
  for (let next = lane + 1; next < limit; next++) {
    if (members.some((other) => laneOf.get(other.id) === next && overlaps(item, other))) break
    span++
  }
  return span
}

/**
 * The day's placements, in **paint order**: later entries paint over earlier ones.
 *
 * ⚠️ `minutesToNextStart` keeps the meaning the height floor was built on (`MIN_APPT_HEIGHT`'s note): the next
 * strictly later start across the whole day, never per lane — a too-generous distance paints over a neighbour.
 */
export function layoutDayAppointments(input: readonly LayoutInput[], opts: LayoutOptions): Placement[] {
  const items = sorted(input)

  const nextStart = new Array<number>(items.length).fill(Number.POSITIVE_INFINITY)
  for (let i = items.length - 2; i >= 0; i--) {
    nextStart[i] = items[i + 1].startMin > items[i].startMin ? items[i + 1].startMin : nextStart[i + 1]
  }
  const gapOf = new Map<string, number>()
  items.forEach((it, i) => gapOf.set(it.id, nextStart[i] - it.startMin))

  const block = (it: Item, depth: number, slot: number, span: number, slots: number): Placement => ({
    kind: "block",
    id: it.id,
    startMin: it.startMin,
    depth,
    slot,
    span,
    slots,
    minutesToNextStart: gapOf.get(it.id) ?? Number.POSITIVE_INFINITY,
  })

  const out: Placement[] = []
  for (const chain of chains(items)) {
    const { laneOf, count } = packLanes(chain)

    // Lanes: unmeasured (first paint), or wide enough that every lane stays readable.
    if (opts.bandPx <= 0 || opts.bandPx / count >= opts.readableLanePx) {
      for (const it of chain) {
        const lane = laneOf.get(it.id) ?? 0
        out.push(block(it, 0, lane, spanOf(it, lane, count, chain, laneOf), count))
      }
      continue
    }

    // Cascade.
    const minutesPerPx = 60 / Math.max(opts.hourHeightPx, 1)
    const nameLineMin = opts.nameLinePx * minutesPerPx
    const partialMin = opts.nameLinePx * COVERED_NAME_MIN_SHARE * minutesPerPx
    // Never indent past the point where two cards still fit at `minLanePx` (one, on a band too narrow for two):
    // the indent only shows the edge of the visit underneath, and a card too narrow to read shows nothing.
    const need = (opts.bandPx >= 2 * opts.minLanePx ? 2 : 1) * opts.minLanePx
    const deepest = opts.indentPx > 0 ? Math.max(0, Math.floor((opts.bandPx - need) / opts.indentPx)) : 0

    const placed: { endMin: number; depth: number }[] = []
    let next = 0
    while (next < chain.length) {
      const first = chain[next]
      const running = placed.filter((p) => p.endMin > first.startMin)
      const depth = Math.min(
        deepest,
        running.length === 0 ? 0 : Math.min(opts.maxDepth, 1 + Math.max(...running.map((p) => p.depth))),
      )
      const fit = Math.max(1, Math.floor((opts.bandPx - depth * opts.indentPx) / opts.minLanePx))

      /*
       * The group: every start whose name would collide with one already in it. Two phases.
       *
       * A — starts within one name line of the FIRST: no cascade can show these, so they always join, and what
       *     the band cannot hold goes behind the chip.
       * B — chained starts (within one name line of the previous one): they join while they land in a shown lane.
       *     When one does not, the chain is cut at its widest gap, if that gap leaves the covered name at least
       *     `COVERED_NAME_MIN_SHARE` of its line, and the rest cascades on top. With no such gap it joins and hides.
       */
      const group: Item[] = [first]
      next++
      while (next < chain.length && chain[next].startMin < first.startMin + nameLineMin) group.push(chain[next++])
      const phaseB = group.length
      while (next < chain.length && chain[next].startMin < group[group.length - 1].startMin + nameLineMin) {
        const candidate = chain[next]
        const before = packLanes(group).count
        const after = packLanes([...group, candidate])
        const shownLanes = before > fit ? fit - 1 : fit
        if ((after.laneOf.get(candidate.id) ?? 0) < shownLanes) {
          group.push(candidate)
          next++
          continue
        }
        let cut = -1
        let widest = partialMin
        for (let k = phaseB; k <= group.length; k++) {
          const start = k === group.length ? candidate.startMin : group[k].startMin
          const gap = start - group[k - 1].startMin
          if (gap >= widest) {
            widest = gap
            cut = k
          }
        }
        if (cut === -1) {
          group.push(candidate)
          next++
          continue
        }
        next -= group.length - cut
        group.length = cut
        break
      }

      const lanes = packLanes(group)
      if (lanes.count <= fit) {
        for (const it of group) {
          const lane = lanes.laneOf.get(it.id) ?? 0
          out.push(block(it, depth, lane, spanOf(it, lane, lanes.count, group, lanes.laneOf), lanes.count))
        }
      } else {
        // Too many to show: the first `fit − 1` lanes paint, the rest go behind one chip in the last slot.
        const shown = fit - 1
        const hidden: Item[] = []
        for (const it of group) {
          const lane = lanes.laneOf.get(it.id) ?? 0
          if (lane < shown) out.push(block(it, depth, lane, spanOf(it, lane, shown, group, lanes.laneOf), fit))
          else hidden.push(it)
        }
        out.push({
          kind: "overflow",
          ids: hidden.map((it) => it.id),
          startMin: Math.min(...hidden.map((it) => it.startMin)),
          endMin: Math.max(...hidden.map((it) => it.endMin)),
          depth,
          slot: shown,
          slots: fit,
        })
      }
      for (const it of group) placed.push({ endMin: it.endMin, depth })
    }
  }

  // Start order is paint order: a cascaded group always starts after what it covers. Stable, so a group's own
  // blocks keep their lane order and its chip comes after the blocks it sits beside.
  return out
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.startMin - b.p.startMin || a.i - b.i)
    .map(({ p }) => p)
}

/**
 * Maximal chains of overlapping visits, singletons included, in start order — the phone's Semaine (D8), where a
 * ~46 px column cannot hold two cards and a chain is drawn as one « N RDV » block instead.
 */
export function overlapClusters(input: readonly LayoutInput[]): { startMin: number; endMin: number; ids: string[] }[] {
  return chains(sorted(input)).map((chain) => ({
    startMin: chain[0].startMin,
    endMin: Math.max(...chain.map((it) => it.endMin)),
    ids: chain.map((it) => it.id),
  }))
}
