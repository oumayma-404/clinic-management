# « Remplir la fiche » — progress

| Part | What | Status |
|------|------|--------|
| 1 | The reader + the « Remplir la fiche » box (every deployment) | Done — server `b3bd8c50`, web in the next commit |
| 2 | llama.cpp rewrite of leftover text + suggestions panel (hosted only, off by default) | Done — committed locally, not pushed |
| 3 | `feature/seance-dictation`'s transcript feeds the same box (hosted only) | Done — committed locally, not pushed. Parakeet v3 timing owed (needs the owner's recordings) |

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

## Part 2 — verification (2026-12-03)

Same private stack (API :5096, web :3096). Browser runs headed, in a visible Chrome.

| Gate | Result |
|------|--------|
| `npm run check:responsive` | 93 / 93 |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | OK |
| Unit suite, unfiltered | 8 033 passed · 0 failed · 6 skipped |
| `fiche-quick-entry-browser` + `fiche-suggestions-browser` (FICHE-45 … 55), API on `e2e/fiche-ai-stub.mjs` | 10 / 10 |
| `e2e/scripts/check-coverage.mjs` | no FICHE row flagged (its exit 1 is older rows) |
| `docker compose config`, profile off / on | off: no `fiche-ai`; on: `fiche-ai` present, context 4096, the API's `FicheAi__WorkerUrl` set |
| Container | runs as uid 1654, read-only root, no capability, no published port |
| Real model, typed séance, in the browser | the suggestions the doctor would expect (soin de carie 25 face O, Augmentin), added with « Ajouter » |
| Blast radius row 16 (API client), headed | 2 / 2 — « Annuler » on a chunked upload ends « Annulé » with no failure sentence and no PC de secours check (before, the abort took the « injoignable » path); a request held past its 20 s deadline still starts that check |

Measured with the real model: [`notes.md`](notes.md) § « The model, the prompt and the gate » and § « What it costs to
run ».

## Part 3 — verification (2026-12-04)

Same private stack (API :5096 on `clinic_fiche_qa`, web :3096), plus `e2e/speech-stub.mjs` on :8091 standing in for
the speech worker. Browser runs headed, in a visible Chrome.

| Gate | Result |
|------|--------|
| `npm run check:responsive` | 93 / 93 |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | OK |
| Unit suite, unfiltered | 8 073 passed · 0 failed · 6 skipped |
| `verify-schema` before / after the migration | the same 5 drifts, all data on this dev copy (audit chain, fiche links, messaging month, key ring ×2); after: 4 new `SeanceDictations` checks « present », no `xmin` column |
| `fiche-dictation` + `fiche-quick-entry` + `fiche-suggestions` (FICHE-45 … 58), headed | 13 / 13 (run 3) |
| `e2e/scripts/check-coverage.mjs` | no FICHE row flagged; tier 0 135 covered (its exit 1 is older rows) |
| `docker compose config`, profiles none / `dictation` / `fiche-ai` / both | `speech` and `fiche-ai` appear only with their own profile; both worker URLs empty unless `.env` sets them |

Three runs, and what each found:

- **Run 1 — 0 / 13: a probe bug.** The browser was pointed at `127.0.0.1:3096` while the API allows `localhost:3096`
  (CORS), so every page read « Serveur injoignable ». The green Part 2 run had used `localhost`.
- **Run 2 — 12 / 13: one product defect, FICHE-58.** Escape closed a fiche filled only by a dictation without
  « Abandonner les modifications ? ». The discard guard learns of changes from `input` events and a fill is a press.
  Fixed: the modal passes `filledFromBox` to the guard (blast radius row 38).
- **Run 3 — 13 / 13**, the whole plan again after the fix.

Not exercised: the recording itself (a driven Chrome has no microphone, so the tests upload the audio over the API),
and a real Whisper model — both owed with the owner's recordings.

## v2 — séances and money (2026-12-07)

Reader in `e6a84121`; the fill and the browser pass after it. Same private stack (web :3096, API :5096 on
`clinic_fiche_qa`), with `e2e/fiche-ai-stub.mjs` and `e2e/speech-stub.mjs` for the walk.

| Gate | Result |
|------|--------|
| `npm run check:responsive` | 93 / 93 |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | OK |
| Unit suite, unfiltered | 8 082 passed · 0 failed · 6 skipped |
| Browser walk, one launch (`qa/plan.md`, report `qa/run-1.md`) | 38 / 38 after one probe fix — FICHE-62…72 new, FICHE-45…61, billing guards, CARRY-01/02 |
| `e2e/scripts/check-coverage.mjs` | no FICHE row flagged (its exit 1 is older rows) |

Owed: the speech comparison on the owner's recordings (capture proxy on :8091 of the test copy), then REAL-06…08.
