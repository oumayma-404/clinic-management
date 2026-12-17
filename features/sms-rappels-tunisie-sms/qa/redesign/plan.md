# QA plan — « Rappels », option A (band · chips · full-width log · side sheet)

**Change:** `/rappels` rebuilt per the approved option A (owner, 2026-12-01). The 22 rem right-hand column is gone:
a band of equal cells states the message and the forfait, the status chips count what they list (new server field
`statusCounts`), the log takes the whole width in five columns, and the editor is a side sheet.

**Stack:** isolated — API :5099 on `clinic_sms_qa` (a copy of `clinic_management`), SMS pointed at a dead port
(`127.0.0.1:9`), throwaway bucket `clinic-sms-qa`; web `next dev` :3099; own headless Chrome. Driver: `walk.mjs`.

**Accounts:** Salma (admin, TOTP) · `qa.secretary@ibnkhaldoun.test` (password only).

## A — happy path

| ID | Scenario | Expected (observable) | Layer |
|---|---|---|---|
| A1 | Admin opens `/rappels` at 1440×900 | header button « Modifier le message »; band has 3 cells side by side (status, bubble, forfait); table with headers PATIENT · RENDEZ-VOUS · ENVOI PRÉVU · ENVOYÉ · STATUT; no horizontal overflow on `main` | browser |
| A2 | Each status chip with a non-zero count is pressed | the list's total (« sur N » in the pager) equals the chip's number; « Tous » equals the sum | browser |
| A3 | « Modifier le message » at 1536×730 | sheet « Message de rappel » opens, focus on its title, switch + send-time chips + textarea + count « … / 157 caractères · 1 SMS » + phone preview; « Enregistrer » inside the viewport | browser |
| A4 | Append « QA » to the text and press « Enregistrer » | sheet closes, toast, the band's bubble shows the new text; then « Message par défaut » + save puts the default back | browser + sql |
| A5 | « Historique » in the forfait cell | dialog « Historique du forfait » with month rows and the counting note | browser |

## B — alternate paths

| ID | Scenario | Expected | Layer |
|---|---|---|---|
| B1 | Type in the sheet, press « Annuler » | discard confirmation (`alertdialog`); keeping returns to the sheet with the text intact; discarding closes it | browser |
| B2 | Open `/rappels#rappels-sms` | the sheet opens by itself | browser |
| B3 | Secretary opens `/rappels` | no « Modifier le message », no message cell, status cell says Activés/Désactivés, log visible, no overflow | browser |
| B4 | Reminders not included (vendor switch off — arranged in SQL on the copy, then restored) | band reads « Non inclus », no header button, no forfait meter | browser |
| B5 | Press « échecs », press it again | first press: it is `aria-pressed`, list filtered; second: « Tous » pressed | browser |
| B6 | A colleague saves the settings while the sheet is open (API PUT), then « Enregistrer » | refusal banner with « Recharger »; « Recharger » reloads and the save then succeeds | browser + api |

## C — edge cases

| ID | Scenario | Expected | Layer |
|---|---|---|---|
| C1 | 320×740 | band stacked, « Modifier » in the band's status row, header button hidden, chips scroll inside their row, cards (no table), no page overflow | browser |
| C2 | 390×844 sheet | sheet full width, « Enregistrer » visible | browser |
| C3 | 820×1180 and 1180×820 | no overflow; band 3 cells at 1180, stacked or 3 at 820 per its box; table or cards per the log's box | browser |

## D — regression sweep (blast radius)

| ID | Scenario | Expected | Layer |
|---|---|---|---|
| D1 | Paramètres → « Ouvrir « Rappels » » | lands on `/rappels` | browser |
| D2 | SMS switched off in the sheet, period set to an empty window | empty state « Les rappels ne sont pas encore activés » with « Activer les rappels SMS », which opens the sheet; switch back on afterwards | browser |
| D3 | `/rappels?status=failed` | « échecs » chip pressed, URL cleaned to `/rappels` | browser |
| D4 | WhatsApp is named nowhere on `/rappels` | page text has no « WhatsApp » | browser |
| D5 | `GET /clinics/reminder-log` | carries `statusCounts` with four integers | api |
