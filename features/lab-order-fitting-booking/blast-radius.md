# Blast radius — « Prothèse reçue → RDV de pose »

| # | Touching | What it is | Other consumers | Verdict |
|---|----------|------------|-----------------|---------|
| 1 | `LabWorkOrder.AppointmentId` | its meaning becomes « le RDV de pose » (D1) | lab page row link, Create/Update lab commands (echo it), `LabOrderAppointmentLink`, `CalendarImportRevertRules.LabOrderBlocker`, FK `SetNull` | must re-test — lab form edit keeps the link; a deleted visit clears it |
| 2 | `CreateAppointmentCommand.LabWorkOrderIds` | new create-only field | 7 booking callers + waiting list + recurring expansion — all omit it | unaffected — additive, absent = nothing linked |
| 3 | `AppointmentDto.LabOrders` | new read field | 4 build sites (Get, GetList, Create, Update) | must change — all four (guard `Every_AppointmentDto_Built_In_The_Application_Carries_Its_Lab_Orders`) |
| 4 | `LabWorkOrderDto` fitting fields | derived read fields | 5 producers (Create, Update, UpdateStatus, List, Link) | must change — all five (guard `Every_Producer_Of_A_Lab_Work_Order_Dto_Applies_The_Fitting_Projection`) |
| 5 | `FreeDayMapping.ToDto()` | mapping extracted from `GetFreeSlotsQuery` | « Reporter »'s free slots | must re-test — same JSON |
| 6 | `GET /appointments/free-slots` | new route beside `GET /appointments/{id}` | the single-visit read | unaffected — literal outranks `{id:guid}` (guard `The_Booking_Strip_Route_Outranks_The_Single_Visit_Read`) |
| 7 | `PostponeForm` → `components/free-slot-picker.tsx` | the day chips + times moved out (not copied) | agenda ⋯ « Reporter », « À clôturer » ⋯, post-visit popup, `PostponeAppointmentDialog` | must re-test — no visible change |
| 8 | `CreateAppointmentDialog` (+ `presetLabOrder`, free-slot strip) | shared booking dialog | patient file, plans strip, traitements suivis, devis workspace, suites à planifier, waiting list, agenda | must re-test — strip only when opened with no date/time; an agenda click shows none |
| 9 | `CarriedBooking.labOrder` | the draft carried across a server switch | `useCarriedDraft` restore on the agenda | unaffected — optional field, absent on older drafts |
| 10 | `/lab-orders` page | pose line, ⋯ entries, « Pose à planifier » toggle, `appointments` realtime | export (now sends `fitting`), URL seed/write, `clearFilters` (now also clears the laboratory) | must re-test — no refetch storm on an agenda broadcast |
| 11 | Lab status labels | moved to `lib/api/lab-orders.ts` (`LAB_ORDER_STATUS_LABELS`) | lab page `STATUS_LABELS`, RDV window « Prothèse » line | unaffected — same four words, one map now |
| 12 | `EditAppointmentDialog` header | « Prothèse : … » line + « Marquer posé » | every door opening a visit | must re-test — empty when the visit has no bon |
| 13 | QA F-1 · `CreateAppointmentDialog` seeds the first free start | once per opening, when the strip shows and no time was chosen | lab page, plans strip + traitements suivis (`defaultDay`: the time only, on that day), devis workspace, suites à planifier, patient file door | must re-test — A2/A3 (lab), D4 (patient file); a carried draft and a typed time are never overwritten |
| 14 | QA F-2 · agenda dialog `defaultDate`/`defaultTime` | withheld while `bookingPatientId` is set (`?patientId=`) | patient page header « Planifier un RDV » + the Rendez-vous tab's empty-state button; agenda cell click and « Nouveau » unchanged | must re-test — D4 strip shown, B8 still none |
| 15 | QA F-3 · RDV window prothèse line | a real space before « (Reçu) » | the link's accessible name | unaffected — text only |
