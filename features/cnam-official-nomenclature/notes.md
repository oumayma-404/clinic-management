# Les codes CNAM sont ceux de la nomenclature STMDLP — mot pour mot, et pour les documents seulement

**2026-12-08 → 2026-12-09.** Option 1 du [`blueprint.md`](blueprint.md), approuvée par la propriétaire, puis
la source remplacée le 2026-12-09. Local uniquement : rien n'est déployé, rien n'a touché la production.

## La source : la nomenclature STMDLP, pas la liste CNAM (décision du 2026-12-09)

> « i got the pdf from an actual dentist, so that must be the right version, we need to change all codes and
> acts to be exactly the ones in the pdf »

| | STMDLP « Honoraires minimales 2018 » | CNAM « Liste des actes » |
|---|---|---|
| Codes | **144** (`DCH000010`–`DCH090030`) | 100 |
| Cotations | toutes imprimées — **confirmées** | aucune |
| Accord préalable | n'en imprime aucun | colonne AP |
| Rôle ici | **l'autorité** : codes, libellés, lettres clés, cotations | l'AP seulement, via `cnamCodes` |

⚠️ **Les deux listes numérotent les mêmes actes différemment.** 55 des 100 codes CNAM désignent un *autre* acte
dans la STMDLP (DCH010030 = « Cavité composée … deux faces » à la CNAM, « Supplément pour technique adhésive » à
la STMDLP). Un code n'est donc jamais comparé d'une liste à l'autre par son numéro : `cnamCodes` dit quel acte
CNAM est le même acte.

## Ce qui a été livré

| Partie | Quoi |
|---|---|
| Transcription | `sources/dch-transcription.json` — 144 actes lus **sur les images des pages** (200 dpi), jamais sur du texte extrait. Chaque ligne nomme sa page, ses `cnamCodes` et son AP. |
| Seed | `DentalActCatalogSeed` = la transcription. 10 catégories (une par section) + « Consultation » (Cd, Cds). |
| Garde | `DentalActOfficialTranscriptionTests` — seed ⇄ transcription dans les deux sens, empreinte SHA-256 de chaque PDF, et l'ensemble des actes hors liste CNAM égal à `CnamActList`. |
| Correction des cabinets existants | `CorrectionFor` (pur) + `ClinicCatalogSeeder` : une ligne n'est corrigée **que si tous ses champs valent encore ce que nous avions livré** (pas d'honoraire saisi) — un seul champ changé par l'admin et la ligne reste entière, sinon sa cotation ou son prix se retrouverait sous le nom d'un autre acte ; les 44 nouveaux codes sont ajoutés **par code**. |
| Hors liste CNAM | `Domain/Services/CnamActList` — les 48 actes sans `cnamCodes` (implants, blanchiment, occlusodontie, couronnes…). Le serveur ne les estime pas ; **l'écran n'affiche plus aucune estimation, pour aucun acte** (2026-12-10, voir plus bas) |
| Interface | rallumée **sans le plafond** : page « Codes CNAM » (admin), bulletin BS1, arrêt de travail, « Identité CNAM » sur la fiche patient. Bulletin et arrêt de travail **proposés à nouveau** dans Documents et le dossier patient. |
| Formulaire d'un code | les 11 catégories du seed, dans son ordre — il en manquait 5, et modifier un tel acte le reclassait en « Soins conservateurs ». |

## Les codes CNAM ne servent qu'aux documents (décision de la propriétaire)

> « keep the cnam codes separate from the act types of the app, cnam codes is just for documents »

- Un code CNAM n'apparaît **que** sur le bulletin de soins. Jamais sur « Types de procédures », une ligne de
  devis ou une note d'honoraires.
- La page s'appelle « Codes CNAM », pas « Actes dentaires ».
- ⚠️ **Le plafond annuel n'est pas revenu.** Il se calculait sur `InvoiceLine.DentalActCodeId` — un code CNAM
  sur une note. Ce champ n'a plus d'écrivain depuis le 2026-09-13 (`cnam-ui-withdrawal`) et la règle ci-dessus
  lui interdit d'en retrouver un. Le serveur sert toujours `/cnam-ceiling`.
- `invoice-form-modal.tsx` garde l'aller-retour `dentalActCodeId` : rouvrir une ancienne note ne doit pas
  effacer ses codes. Il n'en écrit pas de nouveaux.

## Aucune estimation à l'écran, et la liste est validée (décision du 2026-12-10)

> « remove the cnam estimation, either we do it for all, or nothing, i do not want to sound unsure … and validate
> the list, do not give the list with a vérifier for codes cnam »

- **Plus aucun « Remb. indicatif »** sur le bulletin : ni par ligne, ni en total, ni « pas d'estimation »,
  « cotation à compléter » ou « estimation indisponible ». 48 actes sur 144 n'avaient pas d'estimation : un
  écran qui estime les uns et pas les autres a l'air de ne pas savoir.
- **La carte « Valeurs de la lettre clé » est retirée** de « Codes CNAM » : elle ne servait qu'à l'estimation.
- **« À vérifier » est retiré** : plus de badge, plus de bannière « Données provisoires », plus de « Confirmer
  les données ». La note sur l'accord préalable de la prothèse adjointe ne dit plus « à confirmer avec votre
  caisse ».
- **Les données suivent** : au démarrage, `ClinicCatalogSeeder` confirme toute ligne qui nomme encore son acte
  officiel (`DentalActCatalogSeed.NamesOfficialAct` : libellé, lettre clé, cotation). Une ligne dont un admin a
  changé le libellé reste provisoire — c'est la sienne, pas la nôtre — mais rien ne l'affiche.
- ⚠️ **Le serveur est intact et ne sert plus à l'écran** (le précédent de `cnam-ui-withdrawal`) :
  `CnamReimbursementCalculator`, `POST /dental-acts/reimbursement-estimates`, les lectures/écritures des valeurs de
  lettre clé, `ConfirmDentalActsCommand` et la raison `NotOnCnamList`. `DentalActDto.isProvisional` reste sur le
  fil. Remettre l'estimation, c'est un rendu — mais pour tous les actes, ou pour aucun.

## Ce qui est sûr, et ce qui ne l'est pas

| Fait | Niveau | Source |
|---|---|---|
| Les 144 codes, libellés, lettres clés, cotations | Confirmé (décision de la propriétaire) | PDF STMDLP ; sa seconde liste a les mêmes codes et cotations |
| Accord préalable | Probable | l'AP de l'acte CNAM correspondant |
| Prothèse sans accord préalable | Probable | communiqué CNAM du 22/04/2019 (presse) ; la liste CNAM l'imprime encore |
| Cd 30 · Cds 45 · D 3 DT | Confirmé | convention 2020, annexe p. 22 ; tarifs CNAM déc. 2022 ; la STMDLP aussi |
| Z (radiographies) | sans valeur | aucune valeur Z ne colle à Z8 = 15 DT et Z25 = 45 DT (sans effet : aucune estimation n'est affichée) |

⚠️ **CD : la liste collée par la propriétaire dit 50 DT, le PDF et la CNAM disent 30 DT.** Le seed garde 30.

## La correction de démarrage — vérifiée sur une copie de la base de dev

Copie `clinic_cnam_qa` (8 cabinets), API du worktree sur :5096, envois sortants coupés, bucket jetable.

| Vérifié | Résultat |
|---|---|
| 1er démarrage | « 100 corrections » par cabinet, 44 codes ajoutés partout → 146 lignes par cabinet |
| 1 152 lignes DCH comparées au JSON (libellé, lettre, coefficient, AP) | **0 écart** |
| AP | 24 lignes par cabinet |
| Ids / codes en double | 0 / 0 |

⚠️ **Un libellé tapé par un admin garde son code, même si ce code désigne maintenant un autre acte**, et ne
reçoit pas la cotation du nouvel acte (`An_Admin_Label_Never_Gets_The_New_Acts_Cotation`). L'admin doit le
revoir à la main.

⚠️ **Un code renommé par un admin n'est pas réajouté.** La ligne garde l'id déterministe de son code d'origine ;
le complément voit l'id et n'insère rien.

## Pièges

- **`UpdatedAt` et `IsProvisional` ne disent pas « personne n'y a touché ».** Seule la comparaison champ par
  champ avec `ShippedDefaultFor` (figé) répond.
- **Les lignes livrées sont confirmées au démarrage** depuis le 2026-12-10 (la propriétaire a validé la liste) —
  seulement celles qui nomment encore l'acte officiel. Avant, la passe corrigeait les valeurs sans jamais confirmer.
- **`AddDentalCore` lit le seed vivant.** Garder les noms `Id`, `CodeActe`, `DesignationFr`, `Category`,
  `RequiresAccordPrealable` et chaque libellé ≤ 300 caractères. Le test vérifie la longueur.
- **Jamais `pdftotext`.** Il décale la colonne des codes de la liste CNAM d'une ligne p. 33. Le PDF STMDLP est
  un scan.
- **Une ancienne note avec `DentalActCodeId`** reçoit maintenant un partage CNAM (les cotations ne sont plus
  `null`). Combien de notes en production : à lire, en lecture seule, avec l'accord de la propriétaire.
- **Le test lit `.git` comme fichier OU dossier** : dans un worktree, `.git` est un fichier.

## Le bulletin se remplit à la main là où le cabinet ne sait pas (décisions du 2026-12-09)

- **Identité CNAM du patient** : plus sur la fiche patient, plus de bannière « Bulletin incomplet ». Le patient
  écrit son identifiant, son régime et le lien de parenté sur le papier. Le serveur ne demande plus que des actes
  lisibles (`BulletinCnamValidation`). Une identité déjà enregistrée reste imprimée.
- **Type de prise en charge** : plus de champ, et plus aucune case cochée — même pour un bulletin enregistré avec
  `careType`. Le dentiste coche MO / hospitalisation / grossesse après l'impression.
- **Pré-remplir depuis les soins** : on coche des séances (plus de dates Du/Au, chaque acte a la sienne), et les
  lignes sont toujours du plus ancien au plus récent (`sortBulletinActsOldestFirst`).
- **Code professionnel de santé** : si le praticien n'en a pas, le champ apparaît sous « Praticien traitant » (BS1
  et arrêt). Saisi là, il s'imprime et il est enregistré dans ses paramètres (`PUT /doctors/{id}/code-professionnel-sante`).
  ⚠️ N'importe quel rôle remplit un code **vide** ; en remplacer un existant demande le praticien lui-même ou un
  compte qui dirige le cabinet — sinon une secrétaire écraserait le code d'un dentiste depuis un formulaire.
- **Honoraires** : choisir un acte remplit « Honoraires » avec la colonne « Honoraire » de la liste STMDLP
  (chaque acte D = cotation × 3,000 DT ; les deux radios Z sont imprimées 15 et 45 DT ; Cd 30 et Cds 45 viennent
  de la convention). Le montant reste modifiable. ⚠️ Il ne remplace jamais un montant tapé par le dentiste ni le
  montant d'une séance pré-remplie — c'est ce que le patient a payé. Il suit l'acte tant que personne n'y a touché
  (`withPickedFee`, qui garde en mémoire ce que le dernier choix a écrit ; cette mémoire n'est pas enregistrée).
- **Où vit le montant** : `DentalActCode.DefaultFee` (« Tarif » sur « Codes CNAM »), modifiable par cabinet. Les
  nouveaux cabinets le reçoivent au seed ; les existants au démarrage (`DentalActCatalogSeed.FeeFor`) — seulement
  sur une ligne **sans** tarif qui nomme encore l'acte officiel (désignation, lettre clé, cotation). Un tarif tapé
  par un admin, zéro compris, n'est jamais touché. ⚠️ Un admin qui **vide** le tarif le verra revenir au prochain
  démarrage : « aucun tarif » est l'état que nous avons livré ; taper 0 dit « pas de montant proposé ».

## Les sections du PDF, et le tableau « Prothèses dentaires » du BS1 (décision du 2026-12-09)

- **Les codes sont rangés comme dans le PDF** : Consultations, Actes isolés, I Soins conservateurs … IX
  Implantologie — sur « Codes CNAM » (un titre par section, plus de colonne « Catégorie ») et dans la liste
  « Code acte » du bulletin quand rien n'est tapé. Le serveur trie par section (`DentalActCatalogSeed.Sections`) :
  la liste est paginée, un tri dans le navigateur ne rangerait qu'une page.
- **Section VI (DCH060010–DCH060240) s'imprime dans « Prothèses dentaires »** (5 lignes, une feuille de plus si
  pleine) ; tout le reste, DCH090030 et Cd/Cds compris, dans le tableau du haut — comme la liste que la
  propriétaire a fournie.
- **C'est la section de l'acte dans le catalogue qui décide**, au moment d'enregistrer : la ligne garde
  `prothese: true`. ⚠️ Un bulletin enregistré **avant** ce changement n'a pas ce drapeau : il s'imprime dans le
  tableau du haut tant qu'on ne l'a pas réenregistré. Le moteur d'impression ne lit que le drapeau, jamais le code.
- ⚠️ Les sections vivent dans `web/lib/cnam-sections.ts`, **pas** dans `cnam.ts` : `CnamClosedSetContractTests`
  refuse toute chaîne en majuscule dans `cnam.ts` qui ne soit pas un régime ou un lien.

## QA

`qa/run-3.md` — GREEN, 34/34 en navigateur + 2 lignes SQL. `qa/run-5.md` — GREEN, 62/62 (les décisions ci-dessus). `qa/run-6.md` — GREEN, 69/69 (les honoraires). `qa/run-7.md` — GREEN, 82/82 (les sections, le tableau prothèses ; le PDF imprimé est lu par `qa/bs1-tables.py`).

## Reste à faire

- Avant tout déploiement : lecture **en lecture seule** de la production — les lignes qu'un admin a modifiées
  (la correction les laissera) et les notes portant un `DentalActCodeId` — puis `/check-prod-integrity` avant et
  après. Avec l'accord de la propriétaire.
- `RD` 2,000 DT n'a pas de source.
