/** The first value of a search parameter — a repeated `?q=a&q=b` reads as `a`. */
export function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
