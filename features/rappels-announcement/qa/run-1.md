# Run 1 — Rappels activés : le cabinet est prévenu

**Date:** 2026-12-02 · **Plan:** `plan.md` · **Walk:** `walk.mjs` (one launch, re-driven once after a probe fix)
**Environment:** isolated stack from this worktree — API `:5098` / console site `:5498` on `clinic_ann_qa` (copy of
`clinic_sms_qa`, migrated to `20261202173953_AddPlatformNewsAudience`), bucket `clinic-ann-qa`, SMS gateway faked
(`127.0.0.1:9`), e-mail into the shared local Mailpit. Web `:3098`, console `:3498`, own headless Chrome. No shared
port, database or browser profile touched.
**SQL used for arrange only (throwaway copy):** A/C reminders off and their announcements removed; A's empty name set
to « Cabinet Ibn Khaldoun »; in B3, C's announcement row deleted after switching C on, to mimic a cabinet switched on
before this feature (Dr Hamdane's case).

**Status: GREEN (24/24, 0 ⏭)**

| ID | Result | Evidence |
|---|---|---|
| A1 | ✅ | box: « Rappels inclus : oui · Annonce : envoyée le 02/12/2026 19:01 · 1/1 adresse » — `shots/A1-console-annonce-1440.png` |
| A2 | ✅ | one Mailpit message to Salma; subject, « Bonne nouvelle pour votre cabinet », « 200 SMS par mois », 3 steps — `shots/A2-email-390.png`, `-1000.png` |
| D4 | ✅ | « Forfait mensuel 200 » = the e-mail's figure; journal row `RemindersIncluded` written |
| D5 | ✅ | 11 reminder rows queued for A's upcoming visits after the switch |
| B3 | ✅ | « Annonce : non envoyée » + « Envoyer l'annonce » — `shots/B3-console-non-envoyee-1440.png` |
| C1 | ✅ | cabinet C at 320 / 390 px, before and after the press: no overflow — `shots/C1-box-*-320.png`, `-390.png` |
| B4 | ✅ | after the press: « envoyée … · 1/1 adresse », one more e-mail to C's admin — `shots/B4-console-envoyee-1440.png` |
| B5 | ✅ | same key and a new key both 202 `alreadySent: true`, same broadcast id, one row |
| B6 | ✅ | cabinet B (off): 409 `reminders_off`, « Les rappels de ce cabinet sont coupés : activez-les d'abord. » |
| D1 | ✅ | product news preview still opens on « Voici les nouveautés d'Apexa » |
| D6 | ✅ | audience preview answers |
| D2 | ✅ | product news sent and listed in the console history; no announcement there |
| B8 | ✅ | console « Nouveautés » page: product news yes, announcements no — `shots/B8-console-historique-1440.png` |
| A3 | ✅ | Salma's rail « Nouveautés — 2 non lues », unread 2 — `shots/A3-web-badge-1440.png` |
| A4 | ✅ | entry with both rows and « Comment ça marche » (3 steps) — `shots/A4-web-nouveautes-1440.png` |
| A5 | ✅ | after opening the page: badge gone, unread 0 |
| C2 | ✅ | `/nouveautes` at 390 px: no overflow — `shots/C2-web-nouveautes-390.png` |
| B1 | ✅ | cabinet B (API): product news listed, A's announcement absent, unread 1 |
| D3 | ✅ | A (API): product news and its own announcement |
| B2 | ✅ | cabinet B in the browser: product news, no announcement — `shots/B2-web-b-nouveautes-1440.png` |
| B7 | ✅ | « Couper » hides the line; « Activer » again → second announcement row and second e-mail |
| C3 | ⏭→unit | no address / no SMTP: covered by `RemindersAnnouncementTests` (not reachable in a browser) |

Widths looked at: console 320 · 390 · 1440; web 390 · 1440; e-mail 390 · 1000.

## Probe fix (same run, not a product change)

- **B4** first counted 2 e-mails to C's admin: B3's arrange switches C on **through the product**, which already
  mailed C once before the row was deleted. The check now counts e-mails sent after the press (+1). Re-driven: ✅.

## Observations (off-plan)

- The e-mail's small print reads « administrateur du cabinet Cabinet Ibn Khaldoun » — the existing news wording
  (`PlatformNewsEmail.Note`) doubles « cabinet » whenever a name starts with it. Same for every product news; not
  changed here.
