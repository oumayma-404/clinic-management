# QA run 1 — WhatsApp hidden everywhere

**Date:** 2026-11-30 · **Plan:** `plan.md` · **Driver:** `walk.mjs` · **Shots:** `shots/`
**Environment:** isolated — API `:5099` / console site `:5444` on a fresh copy `clinic_sms_qa`, web `:3099`,
console `:3444`. Shared stack untouched.

## Outside the browser

| Check | Result |
|---|---|
| unit suite, unfiltered | 7 736 ✅ (+ switch off/on, provider never resolves WhatsApp when off, mapping flag, bell names no channel) |
| web `check:responsive` · `tsc` · `build` | ✅ · ✅ · ✅ |
| console `check:responsive` · `tsc` · `build` | ✅ · ✅ · ✅ |

## Probe fixes (not source changes)

| Symptom | Cause | Fix |
|---|---|---|
| C2 « no allocation » | the button's accessible name is its `aria-label` (« Annuler l'allocation de … »), not its text | match on the visible text |
| W4 empty label | the consent sits in « Coordonnées », folded by default | open the section first |

## Scenarios — 27 ✅ · 0 ❌ · 0 ⏭

| ID | Outcome | Evidence |
|----|---------|----------|
| B1 | ✅ | settings / allowance / log all `whatsAppOffered: false`; `canConnect: false` |
| B2 | ✅ | clinic row WhatsApp ON + a booking → `2:1` (one SMS row, no WhatsApp row) |
| C1 | ✅ | heading « Rappels », no « Expéditeur », no WhatsApp — `C1-console-fiche.png` |
| C2 | ✅ | cancel dialog: no WhatsApp — `C2-cancel-dialog.png` |
| C3 | ✅ | `/cabinets`: no WhatsApp |
| W1 | ✅ | `/rappels` at 1440 and 390: no WhatsApp, no « Canal » filter, « Forfait », subtitle « … · SMS » — `W1-rappels-*.png` |
| W2 | ✅ | channels sheet: title « Rappels », only the e-mail block — `W2-channels-sheet.png` |
| W3 | ✅ | `/settings`: no WhatsApp; « Rappels aux patients » |
| W4 | ✅ | patient dialog: « Rappels automatiques » |
| D1 | ✅ | the doctor's WhatsApp chat buttons still on `/patients` (38) |
| D2 | ✅ | « Écrire à APEXA sur WhatsApp » still in « Aide » |

**Status: GREEN**
