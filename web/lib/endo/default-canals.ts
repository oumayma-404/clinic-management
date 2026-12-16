/** The canals a tooth is offered by default (editable); upper vs lower comes from the FDI number alone. */

const quadrant = (tooth: number) => Math.floor(tooth / 10)
const position = (tooth: number) => tooth % 10
const isDeciduous = (tooth: number) => quadrant(tooth) >= 5
const isUpper = (tooth: number) => [1, 2, 5, 6].includes(quadrant(tooth))

export function defaultCanalsFor(tooth: number): string[] {
  if (isDeciduous(tooth)) return ["Canal"]
  const pos = position(tooth)
  if (isUpper(tooth)) {
    if (pos === 4) return ["V", "P"]
    if (pos >= 6) return ["MV", "DV", "P"]
    return ["Canal"]
  }
  if (pos === 6 || pos === 7) return ["MV", "ML", "D"]
  if (pos === 8) return ["M", "D"]
  return ["Canal"]
}

/** The extra canal worth one tap on this tooth (MV2 on an upper first/second molar, DL on a lower one). */
export function suggestedExtraCanals(tooth: number): string[] {
  if (isDeciduous(tooth)) return []
  const pos = position(tooth)
  if (pos !== 6 && pos !== 7) return []
  return isUpper(tooth) ? ["MV2"] : ["DL"]
}

/** Where the working length is usually measured from, for a canal of this tooth. */
export function defaultReferenceFor(tooth: number, canal: string): string {
  const pos = position(tooth)
  if (pos <= 2) return "Bord incisif"
  if (pos === 3) return "Pointe canine"
  const name = canal.trim().toUpperCase()
  if (name === "CANAL") return "Cuspide V"
  if (name.startsWith("MV") || name === "M") return "Cuspide MV"
  if (name === "ML") return "Cuspide ML"
  if (name === "DL") return "Cuspide DL"
  if (name.startsWith("D")) return "Cuspide DV"
  if (name === "P") return "Cuspide P"
  if (name === "V") return "Cuspide V"
  return ""
}
