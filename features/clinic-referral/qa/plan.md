# QA plan — clinic-referral (parrainage)

**Stack:** isolated — API from the worktree on `:5196` (console listener `:5499`), DB `clinic_referral_qa` (a copy of
the dev DB, migrated), MinIO bucket `clinic-referral-qa`, web `next dev :3196`, console `next dev :3197`, mailpit
(shared, read-only use). Browser: playwright-core + Chrome from the scratchpad. Money rows written on the throwaway
DB only — the change under test is about recording payments.

**Actors:** `salma.benyoussef@…` (admin, Ibn Khaldoun, code read from SQL) = **parrain**. A new cabinet signed up
through `/signup?parrain=<code>` = **filleul**. A console account created by the `platform-account` verb = **vendeur**.

| ID | Tier | Layer | Scenario | Expected (observable) |
|----|------|-------|----------|-----------------------|
| P1 | A | api | `GET /api/auth/referral-codes/<parrain code>` anonymous | 200, `referrerName` = the parrain's clinic name |
| P2 | B | api | `GET /api/auth/referral-codes/ZZZZZZ` | 404, `code: referral_code_unknown` |
| A1 | A | browser | parrain opens `/abonnement` | « Parrainage » card shows the 6-char code, « Partager sur WhatsApp » href = `wa.me/?text=` containing the code and `/signup?parrain=`, « 0 remise gagnée sur 5 », « Aucun confrère inscrit… » |
| A2 | A | browser | visitor opens `/signup?parrain=<code>` | the « Code de parrainage » field holds the code, « Invité par <name> » shown |
| A3 | A | browser+sql | visitor completes the 3 steps and submits | the neutral acknowledgement; `ClinicSignups.ReferralCode` = code |
| A4 | A | browser+sql | visitor opens the e-mailed verify link (mailpit) | « Votre cabinet est créé »; `Referrals` row: parrain → new clinic, `Source=1`, `RewardPercent=20`; new clinic has a `ReferralCode` |
| A5 | A | browser | parrain `/abonnement` again | the new cabinet listed « En essai » |
| A6 | A | browser | vendeur opens the filleul's page in the console | « Parrainage » section « Parrainé par <parrain> »; the payment sheet shows « Parrainé par … ce premier paiement lui fait gagner une remise de 20 % » |
| A7 | A | browser+sql | vendeur records 12 months / 699 DT for the filleul | success outcome; parrain's `StaffNotifications` row category 31 (`ReferralRewardEarned`), `TargetRole=admin`; `Referrals.RewardNoticedAtUtc` set |
| A8 | A | browser | parrain opens the bell | « <filleul> s'est abonné » row with the message « −20 % … » |
| A9 | A | browser | parrain `/abonnement` | « 1 remise gagnée sur 5 », « −20 % sur votre prochain paiement », the filleul « Abonné · remise gagnée » |
| A10 | A | browser | vendeur opens the parrain's page | « Remises gagnées 1 sur 5 », « À appliquer au prochain paiement −20 % », the filleul listed |
| A11 | A | browser+sql | vendeur opens the parrain's payment sheet, remises ticked, types tarif 699 | « Montant reçu » auto-fills `559,200`; after save the history row reads « 699,000 DT − 20 % parrainage → · 559,200 DT »; `Referrals.RewardPeriodId` = that entry, `SubscriptionPeriods.ListAmount` = 699 |
| A12 | A | browser | parrain `/abonnement` | the filleul « Remise utilisée le <today> », no « −20 % » box |
| B1 | B | browser | `/signup`, type `ZZZZZZ` in the code field | « Code inconnu… », « Continuer » disabled |
| B2 | B | browser | `/signup`, type `ABCD` | « Un code compte 6 caractères. », « Continuer » disabled |
| B3 | B | browser+sql | the filleul's admin (trial, no parrain yet? — **no**: use the filleul, already referred) opens `/abonnement` | « Parrainé par <parrain> », **no** « Vous avez un code » form |
| B4 | B | browser | a cabinet never referred and never paid (second sign-up without code) opens `/abonnement`, types its own code | refusal under the field « C'est le code de votre propre cabinet… »; then the parrain's code → « Parrainé par <parrain> », form gone |
| B5 | B | browser | console: cancel preview on the parrain's discounted payment | « 1 remise parrainage redeviendra disponible. » (dialog closed with « Retour », nothing cancelled) |
| B6 | B | browser | console: cancel preview on the filleul's first payment | none of the referral lines (its parrain's remise is already used) — expected absent |
| B7 | B | browser+sql | → see E1/E2 (driven since run 3) | |
| B8 | B | browser | → see E11/E12 (driven since run 3) | |
| C1 | C | browser | `/abonnement` card at 320 / 390 / 820 / 1440 | `main` has no horizontal overflow; code, buttons and rows readable (screenshots read) |
| C2 | C | browser | `/signup` step 1 at 320 with « Invité par » | no horizontal overflow; message wraps |
| C3 | C | browser | console payment sheet with remises at 1536 × 730 | « Enregistrer le paiement » visible without scrolling the page |
| D1 | D | browser | `/setup` (wizard, not sign-up) | no « Code de parrainage » field; step-1 fields inside the card at 320 px |
| D2 | D | browser | `/abonnement` state, contact and history cards still render (admin) | « État de l'abonnement », « Contactez-nous », « Historique de l'abonnement » present |
| D3 | D | browser | console payment for a cabinet with NO remises | no remises block; payment recorded as before |
| D4 | D | browser | sign-up without a code | acknowledgement shown, `ClinicSignups.ReferralCode` NULL (used by B4) |
| D5 | D | browser | bell opens and lists other rows | panel renders |
| D6 | D | browser | console cancel preview on a payment with no referral effect | the usual three lines only |

## Added for run 3 (owner asked: « test all of them »)

Money rows are written on the throwaway DB only — the change under test is how payments and cancellations move remises.

| ID | Tier | Layer | Scenario | Expected (observable) |
|----|------|-------|----------|-----------------------|
| E0 | A | browser | friends #3–#6 sign up with the parrain's code and verify | each cabinet created, referral row written |
| E1 | B | browser+sql | parrain's sheet open on « 1 × 20 % »; friend #3 pays in a second tab; Enregistrer in the first | refusal « … ont changé depuis l'ouverture du formulaire. Rechargez la page. »; no period written; #3's payment rang the bell |
| E2 | B | browser | after that refusal | the sheet offers a way back (« Recharger ») — repo rule for a 409; after a page reload the sheet reads « 2 × 20 % = −40 % » |
| E3 | B | browser | cancel friend #3's only payment | preview « Cabinet Dentaire Ibn Khaldoun perdra la remise que ce premier paiement lui a fait gagner. »; parrain card: #3 « En essai », « −20 % » left |
| E4 | B | browser+sql | re-record #3's payment | no second bell row; #3 « Abonné · remise gagnée »; card « −40 % » |
| E5 | A | browser+sql | friend #4 pays; parrain sheet; tarif 699; **double-click** Enregistrer | « 3 × 20 % = −60 % », « Montant reçu » `279,600`; exactly one period (699 → 279,600) with 3 referrals linked |
| E6 | B | browser | cancel that −60 % payment | preview « 3 remises parrainage redeviendront disponibles. »; card « −60 % » again |
| E7 | B | browser | cancel the A11 −20 % payment | preview « 1 remise parrainage redeviendra disponible. »; card « −80 % » |
| E8 | D | cli+sql | friend #5's first payment through `subscription-grant` | parrain gets a bell row; card « 5 remises gagnées sur 5 », « −100 % » |
| C4 | C | browser | console sheet with 5 remises at 390 × 844 and 820 × 1180 | no sideways overflow in the sheet; « Enregistrer le paiement » on screen |
| E9 | A | browser+sql | sheet « 5 × 20 % = −100 % », tarif 699 | « Montant reçu » `0,000`; saved; history « 699,000 DT − 100 % parrainage → 0,000 DT »; 5 referrals linked; card all « Remise utilisée », no « prochain paiement » box |
| E10 | B | browser+sql | friend #6 pays (past the limit) | no bell row; #6 « Abonné » (no remise) |
| E11 | B | browser | a **secretary** invited into the parrain's cabinet signs in, opens « Abonnement » | no « Parrainage » card; state card present |
| E12 | B | browser | a **doctor** invited likewise | same |
| C5 | C | browser | `/signup` step 1 at 390 and 820 | every field inside the card |
| C6 | C | browser | coarse pointer (CDP): card « Copier », « Partager sur WhatsApp », « Copier le lien »; « Vous avez un code ? » field + « Valider » (a fresh unreferred cabinet); `/signup` code field | each ≥ 44 px tall |
| C7 | C | browser | dark mode: card, `/signup` code field, console sheet | readable — screenshots read |
| D7 | D | browser | « Copier » and « Copier le lien » | clipboard holds the code, then the `/signup?parrain=` link |
| G1 | — | gate | `node e2e/scripts/check-coverage.mjs`; console `tsc` + `npm run build` | green |

