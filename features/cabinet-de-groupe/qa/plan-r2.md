# QA plan — cabinet de groupe, round 2 (2026-11-28)

Scope: `features/cabinet-de-groupe/plan-2.md` (WP-A documents/attribution · WP-B colours/dashboard · WP-C
roster/notifications/totals), commits `aadd9041..6573c570`.

Stack: isolated — API :5099 (Debug, worktree `cabinet-de-groupe`) on `clinic_cdg2_qa` (a copy of the dev DB; the
new migration ran on the copy only), bucket `cdg2-qa-throwaway`, web `next dev` :3099, playwright-core Chrome.
Cabinet « Ibn Khaldoun » (`f64a8a75…`): **Salma Ben Youssef** (admin + dentist, TOTP), **Nadia Trabelsi**
(doctor), secretary `qa.secretary@ibnkhaldoun.test`. Each run arranges its own RDV/documents (stamped). The
post-visit popup is served empty. SQL is used for reads and to arrange/revert our own artefacts only.

| ID | Tier | Layer | Steps | Expected (observable) |
|---|---|---|---|---|
| P1 | A | api | GET clinic status as Salma | both active practitioners carry a distinct `agendaColorHex` |
| P2 | B | api | PUT `/doctors/{nadia}/agenda-color` with Salma's colour; then `#123456` | 409 `agenda_color_taken`; 400 `agenda_color_off_palette` |
| P3 | A | api+sql | Roster PUT with only [Salma, Nadia] while a 3rd practitioner Z exists (stale page), no `retiredDoctorIds` | 200; Z still `IsActive` |
| P4 | A | api+sql | Roster PUT with `retiredDoctorIds=[Z]` | Z inactive; Salma, Nadia active |
| P5 | A | api | Secretary books an RDV for Nadia; read the bell as Salma, Nadia, secretary | the « créé » notice: Nadia ✓, secretary ✓, Salma ✗; its text names « Nadia Trabelsi » |
| P6 | A | api | `/invoices/revenue` with and without `doctorId=Nadia` | the filtered figures are Nadia's notes only (≠ unfiltered when Salma has notes) |
| P7 | A | api+sql | `PUT /invoices/{id}/doctor` on an arranged draft note | 200; `Invoices.DoctorId` = Nadia |
| A1 | A | browser+sql | Secretary: `/documents/prescription?patientId=` → « Enregistrer » with « Émis par » empty, then pick Nadia → save | first press refused « Choisissez le praticien »; saved doc `IssuingDoctorId` = Nadia, `DoctorName` names Nadia |
| A2 | A | browser+sql | Salma reopens A1's document (`?documentId=`) → « Émis par » → « Enregistrer » | reads Nadia (not Salma); after save `IssuingDoctorId` still Nadia |
| A3 | A | browser | Salma: `/documents/prescription?appointmentId=<Nadia's RDV>` | « Émis par » pre-picked Nadia |
| A4 | A | browser+sql | Salma opens the fiche of an arranged Nadia RDV (`?addRecord`) → « Praticien de la séance » | reads Nadia; switching to Salma and saving stores `DentalRecords.DoctorId` = Salma |
| A5 | A | browser | Agenda Semaine 1440, « Tous les praticiens », the arranged day | Salma's block border = Salma's colour, Nadia's = Nadia's; « créneau occupé » amber; initials chips |
| A6 | A | browser | Agenda « Filtres » legend | « Praticiens — couleur du rendez-vous » lists both names; no « Actes » list |
| A7 | A | browser+api | Paramètres › Praticiens → Nadia « Couleur d'agenda » → a free colour | toast; API `agendaColorHex` = picked; Salma's swatch reads « prise par Salma… » and is disabled |
| A8 | A | browser | Dashboard « Aujourd'hui » with one RDV in progress per dentist | two « Au fauteuil » entries, each naming its dentist |
| A9 | A | browser | `/factures` → Praticien « Nadia » | « Total encaissé » hint reads « notes de ce praticien, hors échéances de devis »; rows name the dentist |
| A10 | A | browser | Salma: « Traitements » → « Planifier » on Nadia's arranged treatment | booking dialog's Praticien reads Nadia |
| A11 | A | browser | Nouveau devis form, Nouvelle note form | a « Praticien » field is present |
| A12 | A | browser+sql | Paramètres roster: open, then a practitioner Z2 is added via API, then edit Salma's phone → Enregistrer | Z2 still active (sql) |
| B1 | B | browser+sql | Salma opens a Nadia fiche and saves without touching « Praticien » | `DoctorId` still Nadia |
| B2 | B | browser | Agenda: an arranged patient RDV with no dentist (SQL-nulled, our own row) | neutral grey border; legend shows « Sans praticien » |
| B3 | B | browser | Booking dialog for Salma at the time of a « Tout le cabinet » block | the warning does not say « réservé pour ce praticien » |
| C1 | C | browser | Agenda Semaine at 390 and 320 | no sideways scroll of `<main>`; blocks coloured by dentist |
| C2 | C | browser | Paramètres colour popover at 320 | popover fits (right edge ≤ viewport) |
| C3 | C | browser | Document editor at 390 and 1536×730 | « Émis par » visible and usable |
| C4 | C | browser | Fiche modal at 390 | « Praticien de la séance » visible |
| D1 | D | browser | Agenda « Mois » 1440 | month chips coloured by dentist |
| D2 | D | browser | Dashboard Praticien filter → Nadia | the day board narrows (one « Au fauteuil ») with no error |
| D3 | D | browser | Plain « Nouveau rendez-vous » as Salma | Praticien pre-picked Salma |
| D4 | D | browser | `/salle-attente` | renders today's board, no error |
| D5 | D | browser | Patient page « Rendez-vous » tab | renders, no failure notice |
| O1 | D | browser | One dentist (Nadia inactive, SQL on the copy): agenda | block border = act colour; legend lists « Actes »; no « Praticiens » |
| O2 | D | browser | One dentist: `/documents/prescription` as Salma | no « Émis par »; the paper names Salma |
| O3 | D | browser | One dentist: Paramètres › Praticiens | no « Couleur d'agenda » |
| O4 | D | browser | One dentist: a fiche | no « Praticien de la séance » |

Widths: 1440×900 · 1536×730 · 820×1180 · 390×844 · 320×844.
