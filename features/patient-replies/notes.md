# Réponses des patients au rappel — what shipped

Branch `feature/patient-replies`. Blueprint: [`blueprint.md`](blueprint.md) (option 1, decided 2026-12-03) ·
blast radius: [`blast-radius.md`](blast-radius.md) · QA: [`qa/`](qa/) (plan + runs).

## The shape

| Question | Answer |
|---|---|
| What does the patient get? | One line at the end of the reminder SMS: `Répondre : app.apexa.tn/r/K7p2Qx9m` (no scheme, 8 Base62 chars). |
| What can they answer? | « Je confirme ma présence » · « Je serai en retard » (5/10/15/20/30 min, the visit's Tunisian day only) · « J'annule » + a reason. |
| Where is the answer stored? | `PatientReply` — its own fact, one row per answer, the latest wins. **The appointment row is never written by the patient.** |
| Who rings? | « En retard » and « J'annule » post an **urgent** staff-chat message from `patient`. « Je confirme » rings nothing. |
| What does the desk see? | Agenda block (mark + dashed red outline on a cancel request, day/week/month), RDV window panel, salle d'attente tag, « Rappels » column « Réponse ». |
| How does the desk answer a cancel request? | « Libérer le créneau » (the existing cancel, motif prefilled « Annulé par le patient (SMS) : … ») or « Garder le rendez-vous ». |
| Where does it run? | `HostedMultiTenant` only — `DeploymentProfile.ServesPatientReplyLinks`. A LAN server has no public address. |

## Decisions easy to undo by accident

- **The window is decided from the LIVE appointment, never from the link.** `PatientReplyWindow.Evaluate` is the one
  owner: the page read and the answer command both ask it, so the buttons shown and the answers accepted cannot
  disagree. A moved visit shows its new time; a cancelled one says so. The link has no expiry column for that reason.
- **A cancel request is final on the patient's side.** Once sent, the page shows the request and no button, until
  the desk answers. « Garder » re-opens confirm + cancel for the patient (« Le cabinet a gardé votre rendez-vous. »).
- **« En retard » never writes `LateArrivalMinutes`.** That field means a delay *measured* at arrival and is legal only
  from `InProgress`. The announced delay lives on the reply; a measured one outranks it in `replyBadge`.
- **The ring goes to the dentist's secrétariat when it is open, else to the cabinet's thread — never skipped.**
  The call-in skips a closed desk; a patient's answer must not. `StaffMessage.PatientSender` (`"patient"`) is its own
  arm in `StaffConversation`: it alerts **every** active member and offers « Je m'en occupe » to all of them. Posting
  as the dentist (call-in's trick) would have silenced the dentist, since `Alerts` skips the sender.
- **The link row is saved BEFORE the SMS leaves**, and a retry mints a **new** code while the old row stays valid — an
  attempt reported as failed may still have been delivered.
- **The stored SMS text holds a MASKED code** (`/r/********`). `Notification.Message` is shown in the Rappels sheet;
  a live code there is a credential. Only `sha256(code)` is stored (`PatientReplyLink.TokenHash`).
- **The code travels in a POST body**, never in an `/api` path: every `/api` request logs its path.
  `POST /api/public/replies/lookup` and `/answer`, rate-limited `patient-reply` (60/min/IP — mobile carriers share IPs).
- **One answer for every « no ».** Unknown code, LAN deployment, unconfigured host: the same 404 body.
- **The SMS still fits 157 characters.** The link is measured from the real host; a template that cannot hold it
  drops the link rather than cutting text, and the sheet says why.
- **The per-cabinet switch « Lien pour répondre » is ON by default.** Off → no new links; an old link shows the visit
  and « Pour répondre, appelez le cabinet. »
- **`PatientReplyLink` is excluded from the clinic archive** (a restored row would re-arm a code); `PatientReply`
  travels with it.
- **A patient is an audit actor of its own**: `patient|{linkId}` — « Patient (lien SMS) » in the journal, neither a
  colleague nor cabinet activity in the vendor's counters.
- **`NotificationCategory.PatientReply = 31` is push-only**, never a bell row. Lock-screen text is fixed:
  « Réponse d'un patient », no name, no reason.
- **The public page never uses `lib/api/client.ts`** — its 401 handler would tell a patient « Session expirée ».
  `lib/public/patient-reply.ts` is its own fetch, and `/r/` is a **prefix** in `public-routes.ts`.

## Not verified here

- The SMS job minting a link end to end (no SMS may leave the dev machine) — covered by `NotificationJob*` and
  `ReminderText` unit tests and the sheet's preview.
- That Android **and** iPhone turn a scheme-less `app.apexa.tn/r/…` into a link — needs one real SMS, which needs the
  owner's OK. If either does not, add `https://` and reserve the 8 characters.
- Phone push and the Windows toast for the ring.
