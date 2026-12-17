// Not in `cnam.ts`: every capitalised literal there must be a régime or a lien (CnamClosedSetContractTests).

/**
 * The sections of the CNAM codes (`DentalActDto.category`), in the dentist's PDF order with the consultations first.
 * Stored values: `DentalActCatalogSeed.Sections` is the server's copy and DentalActCatalogSeedTests holds the order.
 */
export const CNAM_ACT_SECTIONS = [
  "Consultation",
  "Actes isolés",
  "Soins conservateurs",
  "Soins chirurgicaux",
  "Parodontologie",
  "Pédodontie",
  "Orthopédie dento-faciale",
  "Prothèse",
  "Occlusodontie",
  "Blanchiment",
  "Implantologie",
]

const SECTION_NUMERALS: Record<string, string> = {
  "Soins conservateurs": "I",
  "Soins chirurgicaux": "II",
  "Parodontologie": "III",
  "Pédodontie": "IV",
  "Orthopédie dento-faciale": "V",
  "Prothèse": "VI",
  "Occlusodontie": "VII",
  "Blanchiment": "VIII",
  "Implantologie": "IX",
}

/** The only section the BS1 prints in its « Prothèses dentaires » table; every other act goes in the top table. */
export const PROTHESE_SECTION = "Prothèse"

export function isProtheseSection(category: string | null | undefined): boolean {
  return category === PROTHESE_SECTION
}

/** A section heading as the PDF numbers it (« VI · Prothèse »); a clinic's own category is shown as written. */
export function cnamSectionTitle(category: string): string {
  if (category === "Consultation") return "Consultations"
  const numeral = SECTION_NUMERALS[category]
  return numeral ? `${numeral} · ${category}` : category || "Sans section"
}

/** The BS1 table an act of this section is written in. */
export function bs1TableLabel(category: string | null | undefined): string {
  return isProtheseSection(category) ? "Prothèses dentaires" : "Actes dentaires"
}

/** Consecutive runs of one section, in the order given — the server already sorts the codes by section. */
export function sectionRuns<T>(items: readonly T[], sectionOf: (item: T) => string): Array<{ section: string; items: T[] }> {
  const runs: Array<{ section: string; items: T[] }> = []
  for (const item of items) {
    const section = sectionOf(item)
    const last = runs[runs.length - 1]
    if (last && last.section === section) last.items.push(item)
    else runs.push({ section, items: [item] })
  }
  return runs
}
