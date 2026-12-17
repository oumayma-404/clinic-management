# QA run 3 — console « Utilisation » (after the 35-point review)

**Date:** 2026-12-17 · isolated stack: QA API (:5096 public / :5446 console) rebuilt from the branch, console standalone
:3096 rebuilt, DB copy `clinic_usage_qa`. Same `walk.mjs`, renamed fields followed, plus rows G1–G7 (API) and H1–H11
(browser) for the fixes. No peers on these ports.

**Arranged on the throwaway copy only (SQL, said here):** 4 visits of one cabinet given salle d'attente times (one
called before its arrival, one walk-in), and the copy's one session given a junk device label — the copy had no
waiting-room use and one session, so G4 / G6 would otherwise have passed on nothing.

| IDs | Result |
|---|---|
| A1–A4 · B1-api B2-api B3 · C3-api · D2 (public port 404) | ✅ |
| G1 same day reused within 30 s, `fresh=true` recomputes | ✅ |
| G2 a day before 2020 → 400 `usage_day_invalid` | ✅ |
| G3 « Depuis l'inscription » = live SQL (patients, numbered devis, notes without drafts) for all 8 cabinets | ✅ |
| G4 devices only from the fixed list (junk label → « Autre appareil ») | ✅ |
| G5 no staff name is an e-mail | ✅ |
| G6 salle d'attente per cabinet = SQL aggregate `4,3,1,1,13,20` (the call before arrival skipped) | ✅ |
| G7 no generic field name left in the payload | ✅ |
| login · D4 · A6 · B5-today · A5 · F1–F3 · C3 · A7 · B5-past · B1 (now with « Cabinets », no « Réessayer ») · B2 · B4 · C1 · C2 · D3 | ✅ |
| H1 820 px: week / totals / salle d'attente are cards, no squeezed table | ✅ |
| H2 screen reader: « 10 h : 12 », « mar. 1 : 236 » | ✅ |
| H3 320 px: name column 104 px, stays pinned after a swipe | ✅ |
| H4 320 px: 8 days scroll in their box, no overlap, page does not scroll | ✅ |
| H5 « Recalculer » moves « calculé à » (seconds shown) · waiting line « Calcul de la journée en cours… » seen | ✅ |
| H6 read failure → « Utilisation illisible » + Réessayer / Voir aujourd'hui / Cabinets; API back → Réessayer loads the day | ✅ (separate probe `h6.mjs`, my own API stopped for a minute) |
| H7 no « ouvert à »; chips from the fixed set (« RDV modifiés ou clôturés », « Devis et traitements ») | ✅ |
| H8 1440 px: salle d'attente table full width | ✅ |
| H9 RDV tiles: 4 columns at 1440, 2 at 390 | ✅ |
| H10 390 px: « Total » card, « Semaine : 4 421 », no « 0 » field | ✅ |
| H11 one shared menu, « Cabinets » current on /cabinets | ✅ |

Widths read: 320×730 (full page), 1536×730; H rows measured 320 / 390 / 820 / 1440.

## Found during the run, fixed in the same cycle
| Finding | Verdict | Root cause | Fix |
|---|---|---|---|
| Page scrolled 88 px sideways at 320 | product (mine) | the new `sr-only` labels are absolute; the two chart scroll boxes were not `relative`, so the labels escaped | `relative` on both + `check:responsive` `scroller-contains-its-absolutes` (proved red) |
| A7 / B2 / B4 / B5-past read « Calcul de la journée… » | probe | the page now streams; the probe read too early, then matched Next's route announcer (`role="alert"`) | `settle()` waits inside `main` for the day bar or a refusal |
| H9 « 3 columns » | probe | selector hit the hidden card list's grid | `article > dl` |

**Status: GREEN (46/46, 0 ⏭)**
