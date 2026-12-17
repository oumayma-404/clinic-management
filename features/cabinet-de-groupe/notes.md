# Cabinet de groupe — what shipped, and why

Plan: [plan.md](./plan.md) · blast radius: [blast-radius.md](./blast-radius.md). Source: the investigation page
« Cabinet de groupe readiness » (2026-11-16), every point checked against prod's code.

## Every RDV with a patient names its dentist (US-1)

- **One rule, `AppointmentPractitioner.ResolveAsync`**, asked by the three commands that book (create, update, recurring
  series): a booking that names a dentist, or has no patient, is left alone; a patient booking with none gets the
  cabinet's only active practitioner, and is refused with `practitioner_required` when there are several.
  `AppointmentPractitionerCoverageTests` fails when a file building an `Appointment` does not ask it.
- **Why the one-dentist half matters today**: on prod, 90 of the 121 RDV secretaries booked since September named no
  dentist. Such an RDV cannot reach anyone with « Patient arrivé », credits a secretary's fiche to nobody, and — under
  L2b — blocks every chair. The booking dialog pre-picked the signed-in dentist only, and a secretary is not one.
- ⚠️ **On update the rule runs only when the save SENDS the dentist field** (`DoctorIdSpecified`). A drag, « Reporter »,
  a status change or a lateness never send it and must keep working on an old RDV that has none. The edit dialog always
  sends it, so opening and saving such an RDV is where it gets its dentist.
- ⚠️ **No backfill.** Old RDV keep `DoctorId` null until edited; no prod data was rewritten.
- The rule resolves the dentist **before** the overlap and hours checks, so both judge the slot against the dentist the
  RDV will carry — a secretary's booking now meets the dentist's congés and hours, which a null dentist skipped.
- A « créneau occupé » (no patient) may stay cabinet-wide: the dialog offers « Tout le cabinet » (a sentinel, since a
  Radix item cannot carry ""), because it now pre-picks a dentist.
- **The edit dialog shows the dentist the save will name** (QA run 3 observation): a patient RDV with none, at a
  one-dentist cabinet, opens on that dentist — it read « Aucun praticien » while the server stored the dentist.
  ⚠️ **Derived on render, never written into the form state**: opening a visit must not make it dirty, so the merge
  snapshot and the carried draft keep the raw value. « Aucun praticien » stays for a « créneau occupé » and for a
  cabinet with no dentist.
- **The visit prompt goes to the dentist AND whoever booked** (owner's call, 2026-11-16): `StaffNotification.AlsoTargetUserId`
  (migration `AddStaffNotificationAlsoTarget`, one nullable column, no backfill), read by the single audience clause
  `AddressedTo`. The secretary at a cabinet where she fills the fiches keeps her prompts once the RDV names the dentist.
  ⚠️ The push decorator reads its audience **off the row the feed just wrote**, rather than re-deriving it — it had its
  own copy of the target rule, so the phone and the bell could have reached different people.
- Browser half: `web/lib/appointments/practitioner.ts` (the server's sentence word for word, the seed order: carried
  draft › the caller's `defaultDoctorId` › the signed-in dentist › the only one).

## You can see whose RDV is whose (US-2)

- With 2+ active dentists, each agenda block shows the dentist's **initials** (`components/agenda/doctor-chip.tsx`),
  and the block's accessible name says « avec Dr … » at every size. ⚠️ **Round 2 reversed « a chip, never the block
  colour »** on the cabinet's request (« we don't care about the act colour codes »): at 2+ dentists the block itself
  wears the dentist's colour (`lib/agenda/appointment-hue.ts`, `DoctorAgendaColor` server-side) and the chip stays,
  re-tinted, because colour is never the only carrier. At one dentist nothing changed.
- **A filtered view keeps the RDV that name no dentist** — the agenda through `?includeUnassigned=true` (off by default,
  so the export and the congé count keep the strict filter), « À clôturer » in its SQL predicate. Without it, filtering
  hid every « créneau occupé » and every old unassigned visit from every dentist at once.
- The « Praticien » choice is **remembered per account on the device** (`lib/agenda/doctor-view.ts`, browser storage,
  every access in try/catch) and shared by the agenda and « À clôturer ». The URL still wins. A dentist's first visit
  opens on their own RDV; everyone else's on « Tous les praticiens ».
- Phones get the Praticien select in the agenda's panel — below `md:` the bar holding it is hidden, so a phone could
  remove the filter's chip and never pick a dentist.

## One practitioner record per dentist (US-3)

- `PractitionerLink` is the one rule for the three doors that tie an account to a practitioner: inviting a colleague
  (`CreateClinicUserCommand.ExistingDoctorId`, and `DoctorInfo` now accepted for an admin who is also a dentist),
  promoting one to « Médecin » (links the **one** unlinked record with the same e-mail, else creates), and the new
  « Lier à un praticien » (`PUT /api/users/{id}/practitioner`).
- ⚠️ `Doctor.LinkToUser` refuses a record already linked to another account — linking is never a way to take a
  colleague's cachet and history. An account that already has a record is refused, never re-pointed. Merging two
  records is not offered (none on prod).
- The users list shows « Praticien : … » or « Sans fiche praticien » per admin/doctor account.
- `useDoctors().currentUserDoctor` now searches the whole roster for a `userId` match before trying e-mail or name: in
  one `find`, an unlinked record sharing the person's e-mail could win over their own linked one.

## Not done here

⚠️ **Deviation from the plan:** the « sans compte » badge on the Paramètres practitioner list was not built. The users
screen states it per account instead (« Praticien : … » / « Sans fiche praticien »), and « Lier à un praticien » is the
fix — so the question is answered where it can be acted on.

Privacy between associates, a « par praticien » money table, rétrocession, a dentist on the devis PDF and in reminders,
per-dentist letterhead, refusing to retire a practitioner who still has an account.

## Round 2 — WP-A: who signs, who did it

- **A document is issued in ONE dentist's name** — `MedicalDocument.SetIssuingDoctor` + `DocumentIssuer`: the id, the
  printed name and the spécialité (`DoctorSpecialtyLabels`) come from the same record as the cachet. Create and update
  take a valid `IssuingDoctorId` (this roster, retired included); an update naming nobody keeps the stored issuer (it
  used to fall back to the caller, re-stamping a colleague's ordonnance with the reader's cachet). The background PDF
  job stays verbatim. ⚠️ Two name conventions, both pre-existing: the fiche's ordonnance prints « Dr. Nom », the
  editor's documents the bare name (the certificat already says « Docteur … »).
- **Editor « Émis par »** at 2+ dentists only: the document's own › legacy exact name › the RDV's › the signed-in ›
  the only one › nobody; nobody → « Choisissez le praticien » on save / print / download. A legacy document no
  roster name matches keeps its printed name.
- **Fiche « Praticien »** (2+): `UpdateDentalRecordCommand.DoctorId` is tri-state (absent = unchanged) and never
  un-attributes. A change re-issues the fiche's own documents (`FicheOrdonnanceEmitter.ReissueAsync`) and moves its
  notes' attribution, in the save's transaction. `FichePractitioner` is the one rule for create, update and the
  aperçu, which now also takes the visit.
- **Treatments and next séances**: `StartTreatmentCommand.DoctorId` (the booking's dentist); every plan-booking door
  passes `defaultDoctorId` — `check:responsive` **N61** derives the doors from the dialog's props.
- **Devis / notes**: « Praticien » on create at 2+; `PUT /invoices/{id}/doctor` corrects a note on any status (the
  devis' own shape); /factures rows name the dentist at 2+. Nothing printed changes — one matricule fiscal.
- **Dossier export**: `rendez-vous.csv` names the dentist from the record, `fiches-de-soins.csv` gains « Praticien ».
- **A corrected fiche's PDF follows**: a re-issued ordonnance already filed as a PDF gets it re-drawn
  (`IDocumentPdfQueue` → `PdfGenerationJob`), after the commit, best-effort.

## Round 2 — WP-B: the agenda says whose RDV

- **A colour per dentist**: `Doctor.AgendaColorHex` (nullable, palette-only). `DoctorAgendaColor` answers it: the
  stored one, else by order of arrival (blue, coral, teal, violet, amber, green, rose, olive, sky, indigo, mint),
  skipping colours a colleague shows. Slate is never offered — it means « Sans praticien ». « Taken » is the colour
  shown today, automatic ones included, so picking never repaints anyone else. Nothing is written until somebody picks.
- ⚠️ **Saved through `PUT /api/doctors/{id}/agenda-color`, never the roster save** (a replace-whole-list setter).
  Refusals: `agenda_color_taken` (409), `agenda_color_off_palette` (400). `DoctorRosterProjection` is the one
  `DoctorDto` builder.
- **One painter**: `lib/agenda/appointment-hue.ts` — 2+ dentists → the dentist's colour (none → slate), else the lead
  act's. Agenda block, month chip, phone dots, legend, dashboard ribbon and « Au fauteuil », RDV list, patient visits,
  booking recap. `check:responsive` **N60** fails any other read of `procedureColorHex`.
- **Dashboard « Aujourd'hui »** follows the « Praticien » filter (shared with « L'argent »); one « Au fauteuil » per
  busy dentist; load % over the sum of each dentist's hours (congés not counted); « Plages libres » per dentist.
- **Overlap warning** uses the server's own rule (`competesFor`); a cabinet-wide block reads « au cabinet ».

## Round 2 — WP-C: who is told, and the totals

- **Roster save retires only what the screen removed** (`retiredDoctorIds`); a dentist added meanwhile is untouched;
  an absent field retires nobody.
- **RDV notices at 2+ dentists**: created / cancelled / moved / 24 h reminder name the dentist, and a dentist's account
  is told only of its own RDV and of RDV with no dentist; desk accounts (no practitioner record) of all.
  `StaffNotificationRules.ColleaguesOf` is the one rule for the bell (`StaffNotificationRepository.ForViewer`: list,
  unread count, « Tout effacer », popup) and the phone. The RDV's CURRENT dentist decides.
- **End-of-visit push**: a re-queue supersedes the pending one; cancel / absent / delete withdraws it; the dispatch job
  re-checks the visit; a dentist change in the salle d'attente follows the edit dialog's rule
  (`AppointmentDentistNotices`) and sends « Patient arrivé » to the new dentist. The 24 h reminder now moves with a
  reschedule.
- **Google Calendar** names the dentist from the record and re-syncs on a reassignment. One calendar per cabinet.
- **/factures totals and dashboard refunds** follow the dentist filter (that dentist's notes; a devis instalment names
  no dentist, and the hint says so).

QA: `qa/plan-r2.md`, `qa/r2-run-1.md` (GREEN 37/37).
