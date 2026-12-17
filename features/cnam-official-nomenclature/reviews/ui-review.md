# UI review — Codes CNAM, BS1 bulletin, arrêt de travail (2026-12-10)

Read from the run-7/run-8 screenshots (`qa/shots/`) and the source. Enhancements, not defects — the device/UX
defects are in `feature-review.md`.

## BS1 editor (the screen used every day)

| # | Today | Better |
|---|---|---|
| U1 | Act fields have no labels, only placeholders (`Dent(s)`, `Cotation`, `Honoraires (DT)`, `dd/mm/yyyy`); once filled, « D 6 » and « 18.000 » say nothing | A label per column, once, like the paper's header |
| U2 | Each act is a ~220 px card (header « Acte N » + 3 rows + name); at 730 px tall two acts fit, six acts ≈ 1 300 px of scroll | One compact row per act in the paper's order — Date · Dent · Code · Cotation · Honoraires — with the act's name as a second line; the fiche's « at rest / armed » card pattern |
| U3 | A hand-added act's date is blank (`dd/mm/yyyy`, the browser's English placeholder) | Default to the bulletin's date |
| U4 | After a pick the field shows « DCH020050 »; the act's name is a muted caption | Name first, code as a chip — as the picker shows it |
| U5 | Honoraires typed and shown « 18.000 » (period) while the app prints « 18,000 » | The money input used elsewhere (`parseAmountInput`) |
| U6 | The preview blanks to a spinner/blur on every edit | Keep the last image until the new one is ready |
| U7 | Helper text under controls: « Son code conventionnel est imprimé sur chaque ligne… », « Partie soins dentaires — l'impression comprend tout le bulletin », « Format A4 », « Remplissez les informations »; label « Actes (depuis les soins dentaires) » | Remove; label « Actes » |
| U8 | Four stacked buttons; at 730 px « Télécharger PDF » is below the fold and « Réinitialiser » (wipes the form) sits beside « Imprimer » | Sticky footer: Imprimer + Enregistrer; Télécharger PDF and Réinitialiser (with a confirm) in « ⋯ » |
| U9 | The arrêt preview is two tiny pages, unreadable at 1440 | Click to enlarge |
| U10 | « Retirer l'acte 1 » removes a typed line at once, named by number | Name it by its code; offer « Annuler » in the toast |

## « Code acte » picker and « Choisir les séances »

| # | Today | Better |
|---|---|---|
| U11 | Every section heading repeats its BS1 table (« Consultations · Actes dentaires ») — 10 of 11 say the same | Only VI says « → Prothèses dentaires » |
| U12 | Items show code + cotation, no fee | Fee right-aligned — it is what gets filled |
| U13 | A séance already put on this bulletin is not marked; it can be added twice | « Déjà sur le bulletin » on that row |

## Codes CNAM page

| # | Today | Better |
|---|---|---|
| U14 | « Statut » column is empty on every active row | Drop it; the dimmed row + « Inactif » badge says it |
| U15 | « Lettre clé » (chip) + « Coefficient » in two columns | One « Cotation » column « D 6 », as on the paper and the picker |
| U16 | « 18,000 DT » wraps on two lines in « Tarif » at 1440 | Numeric, no-wrap cell |
| U17 | A red « Désactiver » on all 146 rows | In « ⋯ », as on the cards; keep « Modifier » |
| U18 | The code is in larger type than the désignation | Mono, normal size; the name is what is read |
| U19 | The card repeats the page title (« Codes CNAM · 146 actes » under « Codes CNAM ») | Keep the count only |
| U20 | The AP paragraph in a dashed box above the list (90 px at 390) reads like a caveat | One line, or remove — the row badge says it |
| U21 | 25 per page cuts sections across pages | Section chips (Consultations, I … IX) as a filter |
| U22 | Phone card: three uppercase label rows (Tarif / Lettre clé / Coefficient) per code | One line: « Cd · CD 1 · 30,000 DT » |
| U23 | Edit form: subtitle lists the fields; « Désignation (FR) »; « Catégorie » here, « section » on the page; « Tarif par défaut », « Tarif », « Honoraires » for one number; lettre clé and coefficient on two rows | No subtitle; « Désignation »; « Section »; one name (« Honoraires »); one « Cotation » row [D][20] |
| U24 | `Cotation`'s docstring still says every DCH act ships without a cotation and the estimate needs one; its explanation is hover-only (`title`) | Update the comment; no hover-only text |
