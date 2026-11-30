# PC de secours « en retard » pendant 13 jours — 2026-11-29

Cabinet du Dr Khaireddine Hamdane, relais `554a0a7d`. Lu sur la prod en lecture seule ; rien n'a été modifié.

## Ce qui a été mesuré

| Fait | Valeur |
|---|---|
| Dernier signe de vie | maintenant (heartbeat toutes les ~20 s) |
| Version | celle de la prod |
| Disque, horloge, fichiers | 27 Go libres, écart 0 s, 11/11 |
| Copie | `AppliedSeq` 2326 (14/11 16:05) contre 3625 — 1 299 changements de retard, rien appliqué depuis le 16/11 09:15 |
| Le PC dit | « je tiens les enregistrements », retour bloqué depuis le 16/11 00:01 (heure de Tunis) |
| Le cloud | `PcHoldingSinceUtc` NULL, dernière coupure rendue le 12/10 (`ReturnedCutSinceUtc` 11/10 23:10 UTC) |
| Travail perdu | aucun : pas d'écriture « via PC de secours » depuis le 12/10 ; 586 actions faites sur le cloud depuis le 16/11 |

## La cause

- `RelayLease.Load` lit un `relay-lease.json` illisible (JSON cassé, ou fichier tenu un instant par un antivirus)
  comme « je tiens les enregistrements depuis 1970 » — un choix voulu pour ne jamais perdre une coupure.
- 1970 est avant la dernière coupure rendue, donc le cloud y voit l'écho d'une coupure déjà rendue (`IsReturnedCut`)
  et ne pose pas `PcHoldingSinceUtc`.
- Le PC demande alors à rendre sa coupure ; `HandBackRelayCommand` refuse « not holding » (`PcHoldingSinceUtc` null).
  Le PC réessaie toutes les 30 s, pour toujours, et tant qu'il « tient » il n'applique plus rien du cloud.
- L'alerte « Retour au cloud bloqué » exige `PcHoldingSinceUtc` : elle ne part jamais. Seul « en retard » s'affiche,
  et les e-mails vendeur sont coupés depuis le 26/10 (décision, commit 6d704cc3).
- Pourquoi le fichier est devenu illisible ce soir-là : non prouvé sans les journaux du PC (coupure de courant à minuit
  la plus probable — `AtomicFile` ne forçait pas l'écriture sur le disque avant de remplacer le fichier).

## Le correctif

- **Le cloud le dit** : `ClinicRelay.IsStaleHolding` → `RelayHeartbeatAck.StaleCut`.
- **Le PC lâche une coupure vide** : `RelayHandback.DropStaleCutAsync` refuse les saisies, lit la coupure ; sans aucune
  écriture → il l'oublie et recopie au tick suivant ; avec des écritures → il les garde (une personne décide).
- **Le fichier ne se casse plus** : `AtomicFile` écrit sur le disque avant le remplacement ; `RelayLease.Load` relit un
  fichier tenu un instant avant de le croire illisible.
- Le PC du Dr Hamdane se répare seul à la mise à jour qui suit le déploiement de ce correctif.

## Durcissement (même PR)

- **Même piège, autre fichier** : `relay-state.json` illisible un instant au démarrage se lisait « copie arrêtée par
  précaution » — arrêt définitif, une personne doit agir. **Toute lecture d'un fichier du PC** passe maintenant par
  `AtomicFile.ReadAllText`/`ReadAllLines` (relit un fichier tenu un instant) ; `RelayFileReadCoverageTests` échoue sur
  un `File.ReadAll…` direct dans `Infrastructure/Relay`.
- **Une coupure gardée avec du travail ne reste plus muette** : `RelayAlertRules.IsStuckOnAReturnedCut` → « Retour au
  cloud bloqué » (cloche + incident console), avec une phrase qui dit que le cabinet travaille sur le cloud.
- **Preuve de bout en bout** : `e2e/relay-roundtrip/run.sh` arrête le PC après un retour, casse `relay-lease.json`,
  le redémarre, et exige qu'il se répare seul, que le cloud ne se verrouille jamais et que les deux copies redeviennent
  égales.

## Suite — 2026-11-30 : le PC mis à jour gardait sa coupure

- Après le déploiement de #132, le PC du Dr Hamdane s'est mis à jour seul (~11:05) mais n'a pas lâché sa coupure.
- Cause : en se croyant « en coupure » 13 jours, le PC a fait tourner le robot de l'agenda chaque minute (« En cours »,
  « Séance passée ») — ces écritures du robot remplissaient la coupure, et #132 ne lâche qu'une coupure vide.
- Correctif : seules les saisies d'une personne gardent la coupure (`ClinicChange.Automatic`, lu par `ReadCutAsync`).
  Le robot du cloud fait les mêmes écritures ; le contrôle horaire corrige ce qui reste sur la copie.
- Le banc relais plante maintenant 3 écritures du robot dans la coupure avant de redémarrer le PC (le cas réel).
- L'alerte « Retour au cloud bloqué » de #132 s'est bien levée à 10:40 pour ce PC.

### Filet de sécurité (même PR)

- Avant de lâcher une coupure, le PC l'écrit en entier (journal, lignes, journal d'activité) dans
  `api\.local\dropped-cuts\cut-<date>-<id>.json`, la relit, et seulement alors l'oublie. Pas de copie lisible → la
  coupure est gardée et le PC réessaie (`RelayDroppedCuts`).
- Une saisie marquée « robot » par erreur reste donc récupérable à la main depuis ce fichier.
- Les 5 plus récentes sont gardées (le disque ne grossit pas) ; « Effacer la copie » et la désinstallation les
  suppriment avec le reste du cabinet (elles contiennent des données patients).
- Le banc relais vérifie la copie sur le disque du PC (1 fichier, 3 écritures du robot).
