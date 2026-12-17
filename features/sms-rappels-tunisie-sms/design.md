# Design — « Rappels » page, option A

**Status: APPROVED** (owner, 2026-12-01: « A go ») · canvas: https://claude.ai/artifact/1TGtTcsK5SaVY4V4urN8qy ·
mockups: `mockups/01-rappels-desktop.dc.html`, `02-rappels-phone.dc.html`, `03-message-sheet.dc.html` (Design-canvas
artboards; they render inside the canvas artifact, which supplies `support.js`).

## Why

The 2026-11-30 page put the message editor, the forfait and its history in a 22 rem right-hand column beside the log.
Owner: « so not practical … super unbalanced ». A form edited once a month took a third of the screen; the log, read
every day, was squeezed to three columns.

Three options were shown (A band + full-width log · B tabs · C summary right). **A** was picked.

## The page, top to bottom

| Block | Desktop | Phone (< 640) |
|---|---|---|
| Header | « Rappels » + « Modifier le message » on the right | title only; « Modifier » moves into the band |
| Band (`reminder-band.tsx`) | 3 equal cells: SMS on/off + send time · what the patient reads · forfait (+ « Historique ») | one card, stacked: status row with « Modifier » · bubble · forfait |
| Filters | status chips (each counts what it lists) + period at the row's end | chips scroll sideways; period on one row below |
| Log (`reminder-log-table.tsx`) | full width, 5 columns: Patient · Rendez-vous · Envoi prévu · Envoyé · Statut | cards: name → status → rendez-vous / envoi / envoyé / destinataire, reason under a failure |
| Editor (`reminder-message-sheet.tsx`) | right side sheet, 512 px | full screen; sticky Annuler / Enregistrer |

## Decisions

| Decision | Reason |
|---|---|
| The band hinges on its **own** width (`@container`, 672 px), not the viewport | at 820 px with the rail the box is ~530 px — three cells would be ~170 px each |
| Chips count from a **new server field** (`statusCounts`: period + channel, never the status filter) | the old clinic-wide counters made a chip read 0 and open 22 rows |
| The sheet **re-reads** the settings on open and saves with that version | the page's copy is as old as its last refetch; a peer's save must come back as a 409 with « Recharger » |
| History in a dialog, with the « what counts » note | read once to reconcile a bill; not worth page space |
| Secretary: status + forfait only | the settings read is admin-only; the status comes from the log's `sendingChannels` |
| « Non inclus »: one cell, no meter, no editor | a meter at « 0 sur 0 » reads as a spent forfait |
| Chips scroll (no wrap) below `lg:` | wrapped at 820 px they left « échecs » alone on a line |
| Phone dates: one row, two equal tracks, `px-2` | wrapped, « au » dangled; at 320 the year clipped until the padding came down |

## States

- Band: loading skeletons · settings read failed (« Réessayer ») · forfait failed (« Réessayer », no figure) ·
  « Pas encore mesuré » (no meter) · épuisé (red meter + sentence + contact) · ≤ 10 % left (amber + contact).
- Sheet: loading · read failed (« Réessayer ») · refusal under the text · 409 banner with « Recharger » · discard
  confirmation on every close channel.
- Log: loading · failed (« Réessayer ») · nothing yet · nothing matching (« Effacer les filtres ») · no channel
  (« Activer les rappels SMS » → the sheet).

## Device contract

320 / 390 / 820 / 1180 / 1280 / 1440 and 1536 × 730 checked by `qa/redesign/walk.mjs` (no page overflow; sheet
footer on screen at 730 px). Touch targets grown, not overlaid (chips `coarse:h-11`, links `coarse:min-h-11`).
