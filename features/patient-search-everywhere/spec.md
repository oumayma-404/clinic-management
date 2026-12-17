# Feature Specification: Patient search everywhere

**Status:** APPROVED
**Type:** Small
**Created:** 2026-12-15
**Scope:** Full
**Feature:** Every box where a user looks for a patient finds them by name, phone or N° dossier — the patients page's rule, everywhere.

## Overview
The patients page finds a patient by name (either order, no accents), any of their phone numbers, or their N°
(« 247 », « N° 247 », « #247 »). Most other boxes only know the name, and several load the whole cabinet into the
browser to do it. One rule, applied by the server, in every place a user searches for a patient.

## What Changes
- **Patient pickers** (choose a patient) — all use one shared server-searched picker:
  new RDV, facture, devis, bon de labo, liste d'attente, série récurrente, document editor.
  Already server-searched and kept as they are: header search, salle d'attente arrival, staff chat link,
  « Autre patient » (photos / fichiers), devis « changer de patient ».
- **Lists filtered by their patient** match the patient with the same rule, on top of what they match today:
  factures, devis, bons de labo, liste d'attente, séries récurrentes, caisse (extrait), chèques, créances,
  reste à payer, relance.
- Each picker result shows name, N° and phone, so two namesakes can be told apart.
- When the term is a N°, that patient is listed first — patients page included.
- Every patient search box's placeholder names the three keys (name, phone, N°).

## Acceptance Criteria
- **AC-1:** In every picker listed above, typing a last name, « prénom nom », « nom prénom », a phone fragment
  (primary or additional number) or « 247 » / « N° 247 » / « #247 » finds the same patients the patients page finds.
- **AC-2:** A picker searches the whole cabinet on the server; a patient beyond the first 500 (or any page) is found
  like any other. No picker loads the full patient list into the browser any more.
- **AC-3:** In every list above, typing a patient's phone or N° shows that patient's rows; what the list matched
  before (facture n°, devis n°, libellé, banque, note…) still matches.
- **AC-4:** Typing « 12 » puts patient N° 12 first in every picker and on the patients page, ahead of phone matches.
- **AC-5:** A list row of an **archived** patient is still found by that patient's name, phone or N°; pickers keep
  excluding archived patients, as the patients page does by default.
- **AC-6:** A failed search shows « Réessayer », never « Aucun patient ».
- **AC-7:** At 320 px, every picker shows name, N° and phone per result with no horizontal scroll; on a coarse
  pointer each result is ≥ 44 px tall.

## Device Behaviour
- **Leading device:** desk (reception PC), then tablet at the chair.
- **Narrow width (< 640):** the picker is full width inside its dialog/sheet; N° and phone wrap under the name.
- **Touch:** results are tappable rows, 44 px on a coarse pointer; nothing is hover-only.
- Floor: `~/.claude/skills/DEVICE-CONTRACT.md`.

## Out of Scope
- Changing the matching rule itself (e.g. a phone typed without spaces vs stored with spaces) — same rule as today's patients page.
- The vendor console (it searches cabinets, not patients) and the old-software import's internal patient matching.
- Non-patient search keys in the lists (n° facture, libellé…) — unchanged.

## Edge Cases (Critical only)
- « 247 » in factures / devis matches invoice/devis numbers containing 247 **and** patient N° 247 — both shown.
- A one-digit N° (« 7 ») must search: the picker starts searching from the first character.
- A list's own non-patient rows (a dépense in la caisse) still match on their own fields only.
