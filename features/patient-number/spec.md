# Feature Specification: Numéro patient

**Status:** APPROVED
**Type:** Small
**Created:** 2026-12-04
**Scope:** Full
**Feature:** Every patient gets a short number — N° 1, 2, 3… — unique in the cabinet, shown in the list and on the patient's page.

## Overview
A doctor asked for a simple patient number he can say on the phone and write on a paper file. Each cabinet counts
its own patients from 1, the number is given automatically and never changes. Staff see it in the patients list
and on the patient's page, and can find a patient by typing it in the search.

## What Changes
- A new patient gets the cabinet's next number automatically — every way a patient is created (form, CSV import,
  « Ancien logiciel » import, new patient from the photo import).
- Existing patients are numbered once, oldest first (by « créé le », so an imported patient keeps its old date's rank).
- A number never changes and is never given twice — not after a deletion, not after a merge. Archived patients keep theirs.
- Patients list: a « N° » column (desktop); « N° 247 » on the phone card.
- Patient page: « N° 247 » beside the name in the header.
- Search (patients list + header search) finds a patient by its number.

## Acceptance Criteria
- **AC-1:** In a cabinet whose last number given is 1046, creating a patient gives N° 1047, visible on its page right after saving.
- **AC-2:** Two patients created at the same moment get two different numbers. No two patients of one cabinet ever share a number.
- **AC-3:** Numbers are per cabinet: two cabinets each start at N° 1.
- **AC-4:** After the update, every existing patient has a number; the cabinet's oldest patient is N° 1 and there is no gap.
- **AC-5:** A CSV import of 20 new patients gives 20 numbers following the last one, in file order.
- **AC-6:** Delete N° 1047 (the last one), then create a patient → N° 1048, never 1047 again.
- **AC-7:** No form offers to type or change the number; a request that sends one is ignored.
- **AC-8:** Patients list at 1440 px: « N° » is the first column. At 390 px: the card's subtitle reads « N° 247 · 34 ans ».
- **AC-9:** Patient page: « N° 247 » is shown beside the name; at 320 px a long name wraps and the number stays fully visible, no horizontal scroll.
- **AC-10:** Typing « 247 » or « N° 247 » in the search lists patient N° 247 (phone matches may appear too). « 24 » does not match N° 247.

## Data / Schema Changes
- `Patient.Number` — int, required, unique per cabinet, set once at creation.
- Cabinet keeps « last patient number given » — so a deleted number is never re-given (AC-6).
- Migration numbers existing patients by `CreatedAt` then `Id`, per cabinet, and sets the counter to the max.
- `PatientDto.number` (int) added to the patient reads. No new endpoint; the existing search parameter also matches the number.

## Device Behaviour
- **Leading device:** desk.
- **Narrow width (< 640):** no new column — the number joins the card's subtitle line; on the patient page it sits after the name and wraps with it.
- **Touch:** nothing new to tap; floor = `~/.claude/skills/DEVICE-CONTRACT.md`.

## Out of Scope
- Printing the number on documents (ordonnance, note d'honoraires, devis), the agenda, the pickers, the CSV export.
- Editing a number; a per-year format (« 247/2026 »).
- Re-using the old software's dossier number (« dossier n° 8/2022 » stays in the import note).
- Sorting the list by number.

## Edge Cases (Critical only)
- Merge of a duplicate: the kept patient keeps its number; the other number is not re-given.
- Restoring a cabinet archive puts numbers back as they were; an archive made before this feature gets numbers on restore, oldest first.
