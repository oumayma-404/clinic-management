# Cabinet de groupe — round 2 (2026-11-28)

Source: the owner's new cabinet de groupe (2 dentists, 7 accounts) and a read-only sweep of `main`.
Preview: https://claude.ai/artifact/XK6enfauR3gLYdaaVVu7Ky. Owner's choices (2026-11-28): a colour per dentist ·
the dentist stored on the document · fix all 14 · one matricule fiscal for the cabinet (so « money papers print
only the cabinet » is **not** a bug and is out).

Foundation commit (`aadd9041`): `Doctor.AgendaColorHex` (nullable, palette-only, `SetAgendaColor`) and
`MedicalDocument.IssuingDoctorId` (nullable, no FK) + migration `AddDoctorAgendaColorAndDocumentIssuer`. No backfill.

## Rule that holds everywhere

« Cabinet de groupe » = **2+ active practitioners**. Every new control or behaviour below appears only then; a
one-dentist cabinet sees exactly what it saw before. The test is the active roster count, never the number of accounts.

## WP-A — who signs, who did it

| # | Change | Contract |
|---|---|---|
| A1 | Documents: « Émis par » picker | `MedicalDocument.SetIssuingDoctor(id, name, specialty)`. Create **and** update resolve `IssuingDoctorId` against the clinic's roster (retired included) and take name, spécialité (French, `DoctorSpecialtyLabels`), cachet and n° from that one record. Update with no id keeps what is stored. `MedicalDocumentDto.IssuingDoctorId`. `FicheOrdonnanceEmitter` sets it too. Editor default: the document's own › legacy exact name match › the RDV's dentist › the signed-in dentist › the only active one › empty; 2+ and empty → save refused « Choisissez le praticien ». |
| A2 | Fiche: « Praticien » | `patient-record-modal` sends `doctorId` on create and update. `UpdateDentalRecordCommand.DoctorId` + `DoctorIdSpecified` (tri-state). A change re-issues the fiche's own ordonnance(s) and moves the fiche's note attribution. |
| A3 | Ordonnance aperçu | `PreviewFicheOrdonnanceQuery` takes the picker's dentist and the RDV, resolves like the save. |
| A4 | Treatment from booking | `StartTreatmentCommand.DoctorId` → `plan.SetDoctor`; the booking dialog sends its dentist. |
| A5 | Next séance | every « Planifier » caller passes `defaultDoctorId = plan.doctorId`. |
| A6 | Devis / note forms | « Praticien » on create; a note's attribution correctable (`DoctorId` tri-state on update); /factures rows show the dentist. |
| A7 | Exports | `rendez-vous.csv` names the dentist from the record; `fiches-de-soins.csv` gains « Praticien ». |

## WP-B — the agenda says whose RDV

| # | Change | Contract |
|---|---|---|
| B1 | Colour per dentist | `DoctorAgendaColor` (Application): stored colour, else a default by order of arrival that skips colours a colleague chose. `DoctorDto.AgendaColorHex` always filled. `PUT /api/doctors/{id}/agenda-color` `{ colorHex: string \| null }`; a colour held by another active dentist → `agenda_color_taken`. **Never through the roster save.** |
| B2 | One painter | `web/lib/agenda/appointment-hue.ts`: 2+ dentists → the dentist's colour (none → neutral), else the lead act's. Agenda (block, month chip, phone dots, week strip), dashboard day, RDV list, patient visits. Legend « Praticiens » replaces « Actes » then. Initials chip stays. Derived guard in `check:responsive`. |
| B3 | Paramètres | swatch per practitioner (2+ only), colleague's initials on a taken colour, « Automatique » resets. |
| B4 | Dashboard day | follows the dashboard's dentist filter; one « Au fauteuil » per busy dentist; load % over the sum of each dentist's hours; « Plages libres » per dentist, link carries the dentist. |
| B5 | Overlap warning | the booking dialog's wording matches `AppointmentScheduling`. |

## WP-C — who is told, and the totals

| # | Change | Contract |
|---|---|---|
| C1 | Roster save | `PUT /clinics/doctors` retires only ids the client lists in `retiredDoctorIds` (loaded − kept). A dentist added meanwhile is untouched. |
| C2 | End-of-visit push | re-queuing supersedes the pending one; cancel / absent / delete drops it; a dentist change in the salle d'attente moves bell + push and sends « Patient arrivé » to the new dentist. |
| C3 | RDV pushes | created / cancelled / moved / reminder name the dentist; at 2+ dentists a dentist is reached only for their own RDV (and unassigned ones), desk staff for all — one audience rule for bell and push. |
| C4 | Google Calendar | the event names the dentist from the record, and follows a reassignment. |
| C5 | /factures totals | `GET /invoices/revenue?doctorId=` with the list's semantics. |
| C6 | Dashboard refunds | follow the dentist filter through the refunded note's dentist. |

## Blast radius (shared symbols)

| Symbol | Other consumers | Verdict |
|---|---|---|
| `DoctorDto` | every picker, `useDoctors`, waiting room, users page | must re-test — a new field only |
| `procedureColorHex` | 8 files paint by act | must change — all go through `appointment-hue.ts` |
| `PUT /clinics/doctors` | Paramètres only (onboarding uses create) | must change + re-test |
| `AddressedTo` (notification audience) | bell, push fan-out, unread count | must change once, re-test all three |
| `UpdateDentalRecordCommand` | fiche modal, « Terminer la séance », continuation | must re-test — tri-state: absent = unchanged |
| `MedicalDocument` update path | editor, `PdfGenerationJob` (no user) | must re-test — no id + no user keeps the stored identity |
| PR #116 « a chip, never the block colour » | `doctor-chip.tsx`, notes | reversed at 2+ dentists; notes updated |
