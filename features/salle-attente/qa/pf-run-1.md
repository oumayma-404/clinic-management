# QA run 1 — « Plusieurs fauteuils » (2026-12-14)

Plan: `qa/pf-plan.md` · driver: `qa/pf-walk.mjs` · environment: API `:5099` (Debug build of 3772da03) + `next dev`
`:3099` from the worktree, DB copy `clinic_pf_qa` (migrated to `20261204194522_AddPatientNumber`), bucket
`clinic-pf-qa`. Nothing of the shared `:5000` / `:3000` stack touched. Dentist `qa.doctor` (Nadia) + desk
`qa.secretary`, two browser contexts side by side.

Widths looked at (screenshots read): dentist panel 1440 × 900, 390 × 844, 320 × 640, 1536 × 730; desk board 1440;
`/appointments` header pill 1440.

Drives: two. The first drive's 320 / 390 shots were covered by the walk's own « X est appelé » toasts (four calls
in ten seconds) — a probe gap, not the product: the walk now closes them before C1's shots. The second drive is
the one reported below.

## Scenarios

| ID | Outcome | Evidence |
|---|---|---|
| B3 | ✅ | secretary → `PUT /waiting-room/chairs` 403 `waiting-room-not-your-chairs` |
| D1 | ✅ | switch off: second « Patient suivant » ended p1 (status 4), only p2 seated |
| A1 | ✅ | label « Plusieurs fauteuils », heading « Mes fauteuils », toast « Plusieurs fauteuils : « Patient suivant » ne termine plus personne », no « 2 fauteuils » / « deux fauteuils » on the page · `shots/pf-A1-switch-on-1440.png` |
| A2 | ✅ | 4 × « Patient suivant » → 4 « Terminer », « Patient suivant » still names p7, no « occupés » state · `shots/pf-A2-four-seated-1440.png` |
| A3 | ✅ | desk « Au fauteuil » holds the 4, none in « Terminé » · `shots/pf-A3-desk-board-1440.png` |
| C1 | ✅ measured · ❌ eye | `main` never scrolls sideways at 390 / 320 / 1536 × 730 and all 4 « Terminer » are laid out — but the 320 shot shows two collisions (F1, F2) · `shots/pf-C1-panel-*.png` |
| A5 | ✅ | `/appointments`: header pill offers « Suivant » for p7 with 4 seated · `shots/pf-A5-pill-appointments-1440.png` |
| B2 | ✅ | desk seats a 5th and a 6th: 200, 200, 6 in Nadia's chairs |
| D2 | ✅ | Salma's patient seated, Nadia keeps 6 |
| A4 | ✅ | « Terminer » on p4: p4 status 4 and in « Terminé » at the desk, 5 still seated, panel 5 « Terminer » |
| B1 | ✅ | switch off → toast « Un seul fauteuil »; next call: p9 alone, the 5 others status 4 · `shots/pf-B1-one-chair-after-1440.png` |
| B4 | ✅ | « Pas là » on p11: back waiting « Pas là · 21:58 », p10 still seated · `shots/pf-B4-pas-la-1440.png` |
| PAGE | ✅ | no page errors |

## Findings

1. **F1 · minor · at 320 px the panel heading runs into the switch.** Repro: dentist, `/salle-attente`, 320 × 640,
   switch on. Expected: « Mes fauteuils » and « Plusieurs fauteuils » readable. Observed: the heading is squeezed
   to a few pixels and its text runs under the switch (« Mes fauteu… » over the toggle). Introduced by this change:
   the switch label grew from « 2 fauteuils » to « Plusieurs fauteuils ». Owner:
   `web/components/waiting-room/doctor-next-panel.tsx:111` — the heading is `min-w-0 flex-1` with no basis, so the
   row never wraps the switch group to its own line. Evidence: `shots/pf-C1-panel-320x640.png`.
2. **F2 · minor · at 320 px a seated patient's name runs under « Pas là ».** Repro: same screen, 4 seated just
   called. Observed: « Leila Pf7y13c », « Youssef Pf7y13d »… overlap the « Pas là » icon; at 390 the longest name
   touches it. Pre-existing with « 2 fauteuils » on, now reachable with up to N rows. Owner:
   `doctor-next-panel.tsx:132` — the name column is `min-w-0 flex-1` with no basis, so the buttons never wrap below
   it. Evidence: `shots/pf-C1-panel-320x640.png`, `shots/pf-C1-panel-390x844.png`.

## Observations (off-plan)

- Calling four patients in a few seconds stacks four « est appelé » toasts plus the staff-chat arrival notices over
  the panel at 320. Real use spaces the calls out; not chased.

**Status: RED (2 findings, worst minor)**

## Fixes applied (cycle 1)

| Finding | Verdict | Root cause | Files | Blast radius |
|---------|---------|------------|-------|--------------|
| F1 | confirmed | the heading was `min-w-0 flex-1`: a 0 basis that shrinks to nothing, so `flex-wrap` never moved the switch to its own line | `doctor-next-panel.tsx` (heading `grow basis-24`) | one element, this file only |
| F2 | confirmed | the name column was `min-w-0 flex-1` (0 basis, so the buttons never wrap) and its grid track took the full name's width, so the name painted under « Pas là » | `doctor-next-panel.tsx` (seated row: `grow basis-28` + `min-w-0` on the link) | `PatientNameLink` itself unchanged (36 call sites untouched); the class is passed here only |
| F2 next door | confirmed | same markup on the « En salle d'attente pour moi » rows (wait pill + « Appeler »): a long name ran under both at 320 **and** 390 | same file (queue row: same two classes) | same |

**Guard added:** `pf-walk.mjs` C1 now measures « text painted under a sibling control » in every panel row and the
heading, with a long-named patient queued behind another so a row carries « Appeler ». Proven against the unfixed
panel first: it reported 7 collisions at 320 (+ 2 px sideways scroll) and 3 at 390, then 0 on the fix.
**Gates after the last edit:** check:responsive 93/93 ✅ · tsc ✅ · build ✅ (no `api/` change since the suite: 7 938 ✅)
**Re-run:** pf-run-2.md — GREEN (15/15, 0 ⏭)
