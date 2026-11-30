# QA plan — WhatsApp hidden everywhere (owner, 2026-11-30)

**Change:** WhatsApp is not offered for now. One switch `Reminders:WhatsApp:Offered` (false unless set) stops the
channel server-side and every reminder screen hides WhatsApp. Kept by decision: the doctor's own WhatsApp chat
buttons (patients, visits, fournisseurs, stock, lab orders) and the vendor's own contact (« Aide », Abonnement).

**Stack:** isolated — API `:5099` (console site `:5444`) on a fresh copy `clinic_sms_qa`, web `:3099`, console `:3444`.
**Scan rule:** a screen passes when its visible text holds no « WhatsApp » other than the allowed vendor-contact
phrases (« Écrire à APEXA sur WhatsApp », and a link reading just « WhatsApp » inside the vendor contact block).

| ID | Tier | Layer | Scenario | Expected |
|----|------|-------|----------|----------|
| B1 | B | api | GET reminder-settings, reminder-allowance, reminder-log | `whatsAppOffered: false` on all three; `canConnect: false` |
| B2 | B | sql | clinic toggle WhatsApp ON in its row, book a visit | SMS row created, **no WhatsApp row** |
| C1 | A | browser | console fiche of Ibn Khaldoun after « Activer les rappels » | heading « Rappels », no « Expéditeur », no WhatsApp |
| C2 | A | browser | console « Annuler cette allocation » dialog (opened, then « Revenir ») | no WhatsApp |
| C3 | A | browser | console `/cabinets` | no WhatsApp |
| W1 | A | browser | `/rappels` at 1440 and 390 | no WhatsApp; no « Canal » filter; config heading « Forfait » |
| W2 | A | browser | « Configurer les canaux » sheet | no WhatsApp; title « Rappels » |
| W3 | A | browser | `/settings` | no WhatsApp except the vendor contact; link card « Rappels aux patients » |
| W4 | A | browser | patient « Modifier » dialog | label « Rappels automatiques », no WhatsApp |
| D1 | D | browser | `/patients` list | the doctor's WhatsApp chat button is still there (`wa.me` link) |
| D2 | D | browser | « Aide » menu | the vendor contact still offered when configured (⏭ if no number is configured on this stack) |
