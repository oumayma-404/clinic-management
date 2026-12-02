# QA plan — Rappels activés : le cabinet est prévenu

**Stack (isolated, mine):** API `:5098` (console site `:5498`) from this worktree on `clinic_ann_qa` (a copy of
`clinic_sms_qa`, migrated to `AddPlatformNewsAudience`), bucket `clinic-ann-qa`, SMS gateway faked
(`127.0.0.1:9`), e-mail into the shared Mailpit (`:8025`, local sink). Web `:3098`, console `:3498`.
Walk: `walk.mjs`, run from the scratchpad (playwright-core lives there).

**Cabinets:** A = Ibn Khaldoun (`f64a8a75…`, admin Salma) · B = « Cabinet QA Annonce B » (provisioned for this
pass) · C = « Cabinet Horaires » (`706c78a2…`, switched on « before the feature » by a SQL arrange on the copy).

**Arrange (SQL, throwaway copy, said in the report):** A and C off, no announcement rows; A named « Cabinet Ibn
Khaldoun » (the copy holds an empty name); C set `RemindersIncluded = true` dated yesterday, no announcement.

## A — happy path

| ID | Scenario | Expected (observable) | Layer |
|---|---|---|---|
| A1 | Console, cabinet A, « Activer les rappels » | box reads « Rappels inclus : oui » and « Annonce : envoyée le … · n/n adresse(s) » (or « envoi en cours ») | browser |
| A2 | Mailpit after A1 | one message to Salma, subject « Les rappels SMS sont activés pour votre cabinet », body has « Bonne nouvelle pour votre cabinet », « 200 SMS par mois », the 3 « Rappels → … » steps | api |
| A3 | Web as Salma (A), rail | « Nouveautés » carries an unread badge | browser |
| A4 | `/nouveautes` as Salma | entry with the subject, 2 rows, « Comment ça marche » with 3 steps | browser |
| A5 | Reload after A4 | badge gone (page marked read) | browser |

## B — alternate paths

| ID | Scenario | Expected | Layer |
|---|---|---|---|
| B1 | Cabinet B admin: `GET /news`, `GET /news/summary` | A's announcement absent; unread 0 | api |
| B2 | `/nouveautes` as B admin | no « rappels SMS sont activés » entry | browser |
| B3 | Console C: box | « Annonce : non envoyée » + « Envoyer l'annonce » | browser |
| B4 | Press « Envoyer l'annonce » | line becomes « Annonce : envoyée le … »; Mailpit has the message to C's admin | browser + api |
| B5 | `POST …/reminders/announcement` for C again, same key and a new key | 202, `alreadySent: true`, same broadcast id, still one row | api |
| B6 | Same POST for B (reminders off) | 409, French refusal, code `reminders_off` | api |
| B7 | Console A: « Couper les rappels » then « Activer » again | after off: no « Annonce » line; after on: a second announcement row for A, a second e-mail | browser + sql |
| B8 | Console « Nouveautés » history | lists no cabinet announcement (subject absent) | browser |

## C — edge cases

| ID | Scenario | Expected | Layer |
|---|---|---|---|
| C1 | Console cabinet C file at 320 and 390 px, before and after the press | no horizontal overflow; button and status readable | browser |
| C2 | `/nouveautes` as Salma at 390 px | entry readable, no overflow | browser |
| C3 | No admin e-mail / no SMTP | in-app only, 0 addresses | ⏭ unit-tested (`RemindersAnnouncementTests`) |

## D — regression sweep (blast-radius `must re-test` rows)

| ID | Row | Expected | Layer |
|---|---|---|---|
| D1 | #7 composer | console news preview still opens on « Voici les nouveautés d'Apexa » | api |
| D2 | #4 history | a product news sent to all is still listed in the console history | api |
| D3 | #2/#15 feed | that product news is on BOTH A's and B's page | api |
| D4 | #8 switch | after A1: « Forfait mensuel » 200 and the journal shows « Rappels inclus » | browser |
| D5 | #8 resync | after A1, A's upcoming visits have pending SMS rows | sql |
| D6 | #6 audience | the news audience preview still lists active cabinets' admins | api |
