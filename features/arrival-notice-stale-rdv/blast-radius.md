# Blast radius — « Signaler l'arrivée » leaves the RDV window stale

Change: `fix/arrival-notice-stale-rdv` (2065f648). Web only; the server is untouched.

| # | Symbol touched | Who else consumes it | Verdict |
|---|----------------|----------------------|---------|
| 1 | `useArrivalAction(…, onSent?)` — new optional 4th argument, **awaited** after the toast, so `sending` lasts one more read | `edit-appointment-dialog.tsx` (passes it) · `appointment-quick-actions.tsx` (agenda « ⋯ » menu, does not) · `ArrivalBell` (agenda block, does not) | **must re-test** the two doors that pass nothing: they must still send, toast and stop spinning |
| 2 | `go()` order — toast now fires before `onSent` resolves | the three hosts above · the « Signaler à nouveau » confirm (`AlertDialog` in the same hook) | **must re-test** the resend confirm and the « déjà signalé » refusal |
| 3 | `reconcileWith(server, ownWrite = [])` — new optional argument filtering the « quelqu'un d'autre » banner | the open-time re-read effect · « Recharger » (`reloadFromServer`) · the new arrival re-read | **must re-test**: the open-time reconcile and « Recharger » still name a colleague's change (default `[]`) |
| 4 | `setRefreshed(fresh)` after the arrival — moves `source`, so `versionToSend`, the récapitulatif and « À encaisser » read the new copy | `source` readers in the dialog: save, cancel, delete, « À encaisser », plan acts (`source.patientId`) | **must re-test** save and « Annuler le RDV » after an arrival; the others key on ids that do not change |
| 5 | `openVisitIdRef` guard — a late re-read is dropped once the window closed or moved on | the dialog's single instance on `/appointments` (one dialog, re-used for every visit) | **must re-test**: close right after the press, open another visit, it shows and saves its own data |
| 6 | Server writer `SendArrivalNoticeCommand` → `MoveInWaitingRoom(Waiting)` (unchanged) | salle d'attente board | **must re-test** the board still shows the patient waiting |
| 7 | `arrivalInFlight` (QA F-1 fix) — locks « Enregistrer », the « ⋯ » menu and the form submit while the arrival and its re-read run | this window only: save, « Annuler le RDV », « Supprimer », Enter in a field | **must re-test** every row that saves (A2, A3, B1–B6, C2, C3) and the fast press (B5, B5b) |
