# Rappels activés : le cabinet est prévenu

**Type:** Small · **Status:** APPROVED (owner, 2026-12-02 — /think-solution, option « Nouveauté personnelle »)

## Problem

When the vendor switches a cabinet's reminders on in the console (« Activer les rappels »), nothing tells the
doctor. SMS start leaving for their patients and the only trace in the app is a « Rappels SMS » card that silently
changed state in « Paramètres ».

## Decisions (owner, 2026-12-02)

| # | Question | Answer |
|---|---|---|
| D1 | How is the doctor told? | A **personal « Nouveauté »**: an e-mail to the cabinet's admins + an entry on their « Nouveautés » page (badge, guide). Other cabinets see nothing. |
| D2 | Cabinets switched on before this ships (Dr Hamdane, the owner's test cabinet) | A console button **« Envoyer l'annonce »** on the cabinet file. Nothing is sent by itself. |
| D3 | Switched off then on again | **Announced again, each time** it goes from off to on. A repeated « on » (double tap) announces nothing. |

## Behaviour

- **AC-1** Switching reminders from off to on records, in the same save, one announcement aimed at that cabinet only:
  subject « Les rappels SMS sont activés pour votre cabinet », two rows (24 h before + how-to; the monthly figure N
  in force after the switch + roll-over). Its recipients are the cabinet's active admins with an e-mail.
- **AC-2** The announcement is e-mailed by the existing news dispatcher (claim before send, retries, resume sweep).
- **AC-3** The cabinet's admins see it on « Nouveautés », counted in the unread badge. **No other cabinet** sees it,
  on the page, in the badge, or in « marquer lu ».
- **AC-4** The console's « Nouveautés » history lists product news only — a cabinet announcement is not in it.
- **AC-5** The console cabinet file, « Rappels » section, while reminders are on: « Annonce envoyée le … · n/m
  adresses » (+ « n échec(s) » / « envoi en cours »), or « Annonce non envoyée » + **« Envoyer l'annonce »**.
  « The current activation » = an announcement recorded at or after the last switch to on.
- **AC-6** « Envoyer l'annonce » is refused (with a code) when reminders are off, when the cabinet is unknown, and
  where vendor messaging is not sold. A double press sends one; a second tab finds the first one.
- **AC-7** No admin with an e-mail, or no SMTP on the server: the switch still succeeds; the announcement shows in the
  app with 0 addresses (« aucune adresse e-mail »).
- **AC-8** Switching off, or a repeated switch, records no announcement.

## Out of scope

- The bell. The « Nouveautés » badge is the signal (D1 picked the Nouveauté over the bell).
- Announcing a switch-off.
- Resending a failed announcement.
