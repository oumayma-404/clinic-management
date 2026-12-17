/** « 20,5 », « 20.5 » and « 20 » all read as 20.5 / 20 — never `parseFloat`, which reads « 20,5 » as 20. */
export function parseMm(raw: string): number | null {
  const text = raw.trim().replace(/\s*mm$/i, "").replace(",", ".")
  if (!/^\d{1,3}(\.\d+)?$/.test(text)) return null
  return Math.round(Number(text) * 10) / 10
}

/** One decimal, comma: 20.5 → « 20,5 », 20 → « 20,0 ». */
export function formatMm(value: number): string {
  return value.toFixed(1).replace(".", ",")
}

/** A whole number typed in a field (ISO size, taper), or null when blank or not a number. */
export function parseWhole(raw: string): number | null {
  const text = raw.trim()
  return /^\d{1,3}$/.test(text) ? Number(text) : null
}
