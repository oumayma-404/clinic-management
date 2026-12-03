# « Remplir la fiche » — progress

| Part | What | Status |
|------|------|--------|
| 1 | The reader + the « Remplir la fiche » box (every deployment) | Done — server `b3bd8c50`, web in the next commit |
| 2 | llama.cpp rewrite of leftover text + suggestions panel (hosted only, off by default) | Not started |
| 3 | `feature/seance-dictation`'s transcript feeds the same box (hosted only) | Not started |

## Part 1 — verification (2026-12-03)

Run on a private stack (API :5096 on a copy of the dev database, web :3096 standalone), so no shared tier was touched.

| Gate | Result |
|------|--------|
| `npm run check:responsive` | 93 / 93 |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | OK |
| Unit suite, unfiltered | 7 922 passed · 0 failed · 6 skipped |
| `e2e/specs/fiche-quick-entry-browser.spec.ts` (FICHE-45 … 51) | 7 / 7 |
| `e2e/scripts/check-coverage.mjs` | no new failure; tier 0 129 → 133 covered, every new row in a browser |

**Eye pass** — 320×640 · 390×844 · 844×390 · 820×1180 · 1180×820 · 1440×730, at rest and after a fill:
no sideways page scroll, the result line and « Annuler » inside the fiche at every size.

Two defects it found, both fixed:

- At 320 px the example text needs three lines and the box showed two, so it was cut. The box is three lines below `md:`.
- On a small phone the result line landed under the fiche's sticky footer, so a fill looked like it did nothing. It is
  now scrolled into view in the fiche's own scroller (never the page behind it).

One probe bug, not a product defect: `getByText` also matches a controlled `<textarea>` (React mirrors its value
into its text content), so « no Augmentin left » counted the box's own restored text. The spec's `shown()` excludes it.
