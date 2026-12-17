# Sources — the texts behind the « Codes CNAM »

Everything `DentalActCatalogSeed` holds comes from the files below, and `dch-transcription.json` says which page
each act was read from. `DentalActOfficialTranscriptionTests` pins the seed to the transcription in both
directions and checks each PDF against the hash recorded here — **replacing a file is a review event**.

## Which list, and why (2026-12-09)

The catalogue is the **STMDLP** list: 144 acts, codes `DCH000010`–`DCH090030`. The owner chose it on 2026-12-09:
the PDF was handed to her by a practising dentist as the list in use, and the list she pasted from a second source
(all professions) carries the same 144 codes and the same cotations — only its labels are shortened.

The CNAM « Liste des actes » (100 codes) numbers the same acts differently: **55** of its codes name another act in
the STMDLP list (DCH010030 is « Cavité composée … deux faces » at CNAM and « Supplément pour technique adhésive » at
the STMDLP). It is kept as `cnam-liste-des-actes.json` for one reason: the STMDLP prints **no accord préalable**, so
each act takes the flag of the CNAM act it matches (`cnamCodes`).

## The rule

**Read the page images, never extracted text.** `pdftotext` shifts the code column of the CNAM list by one row on
page 33; that is how DCH020060/070/080 once shipped naming the wrong tooth group. The STMDLP file is a scan.

## Files

| File | What it is the authority for | SHA-256 |
|---|---|---|
| `stmdlp-nomenclature-honoraires-2018.pdf` | Syndicat Tunisien des Médecins Dentistes de Libre Pratique, « Nomenclature des actes dentaires — Honoraires minimales 2018 », printed pp. 1–6: the **codes**, **designations**, **lettres clés**, **cotations** and **honoraires** of all 144 acts, plus « CD 30,000 DT · D 3,000 DT ». Received from the owner (from a practising dentist), file name « Nomenclature des actes dentaires CNAM STMDLP 2019 ». | `f30c43c0d8442510120511c42fc17c07fa4e1080367557b1210033d9b6e365b5` |
| `cnam-RBactes.pdf` | CNAM « Liste des actes des professions de santé », chapitre VII « Dents et gencives », pp. 33–36: the **accord préalable** column, through `cnam-liste-des-actes.json`. Downloaded from `cnam.nat.tn/doc/upload/RBactes.pdf`. | `a3e6bf0b31fb7fa3cf5a724593b81bdca11232678ced4e3372c0bfe4387a7848` |
| `ministere-nomenclature-juin-2006-copie.pdf` | Ministère de la Santé « Nomenclature des actes des professions de santé », juin 2006 — a third-party copy. **Superseded** by the STMDLP list for cotations; kept as the evidence of the 2026-12-08 review. | `7f6c8b99d597f3b3215bc9c2b790b1fc3f5880a477aba5eac5c90d9a9608f7ac` |
| `cnam-convention-medecins-dentistes-2020.pdf` | Convention sectorielle des médecins dentistes de libre pratique (CNAM/STMDLP), signed 17/12/2020, honoraires annex p. 22: **Cd 30 DT · Cds 45 DT · D 3 DT** from 01/01/2021. Downloaded from `cnam.nat.tn/doc/upload/NOU_CONV_MED_DENTISTE.pdf`. | `ca181f865df9c453c81c15f628caf134c2c7f08fda72c7046e41ba0852c33b25` |
| `cnam-tarifs-dec-2022.pdf` | CNAM tariff table, December 2022: the convention values above, **unchanged**. Downloaded from `cnam.nat.tn` (TARIFS-v1dec_2022.pdf). | `5b402eb5dd89efefb20f9080be4464fe54bbd496074bac1857ca96a1eb5bdb0f` |

## How sure each part is

| Part | Grade | Why |
|---|---|---|
| The 144 codes, designations, lettres clés, cotations | Confirmed | the STMDLP file, read page by page at 200 dpi; same codes and cotations as the owner's second list; `cotationStatus: confirmee` by the owner's decision |
| The « Honoraire » column (`honoraire`) | Confirmed | read from the page images (2026-12-09); every D act = cotation × 3,000 DT, held by `A_D_Acts_Honoraire_Is_Its_Cotation_At_The_Lists_Valeur`; the two Z radiographs as printed, 15 and 45 DT. Pre-fills « Honoraires » on the bulletin |
| Accord préalable | Likely | the matched CNAM act's flag; the STMDLP prints none |
| Prothèse without accord préalable | Likely | CNAM communiqué of 22/04/2019, read in the press; the CNAM file still prints AP. Both flags kept (`accordPrealable`, `accordPrealableCnam`) |
| Z (radiographs) has no valeur | — | the app holds no valeur for Z, and Z8 = 15 DT / Z25 = 45 DT do not fit one valeur × cotation — the estimate reads « — » |
| An act absent from CNAM's list (48 of 144) | — | `cnamCodes: []`. No CNAM estimate is shown for it: nothing says CNAM reimburses it (implants, blanchiment, occlusodontie, couronnes…) |

## Conventions used in the transcription

- A designation is the row's own text. A row the PDF prints under a heading carries that heading, joined by
  « : », **only when it does not name an act alone** (« Groupe molaire », « D'une dent incluse », « Une dent »,
  « Premier élément », « Par soustraction »…). « Par implant supplémentaire » takes its section title,
  « Implantologie », since its heading is the act above it.
- Spelling and punctuation are the source's, typos included (« désépaicissement », « flotante », « cochets »,
  « crôchets », « quatres séances », « clichets », « intrabucale », « ( par élément) »). Verbatim means not corrected.
- Three things are not verbatim, all typography: the « - » list marks before DCH020410/420 are dropped; two lines
  printed with their word spaces lost are spaced (« Gingivectomie quelleque soit » → « quelle que soit »,
  « dysmorphosesimportantes » → « dysmorphoses importantes »; the Section II note shows the same fault on every
  word).
- `section` is the PDF's (« Actes isolés », I–IX); `category` is the filter the app shows, one per section.
- `rules` holds the notes printed for several acts (anesthésie non cotée, pâte radio-opaque, radio pré-opératoire,
  renouvellement des prothèses après 3 ans, visites CD × 1,5 / × 2).
- `cnamCodes` lists the CNAM act(s) naming the same act. Two CNAM acts match none: DCH010060 (pulpotomie) and
  DCH020150 (canine incluse). Three CNAM extraction lines (by tooth group) fold into one STMDLP act each.
