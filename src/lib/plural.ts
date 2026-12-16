/**
 * Česká čísla se slovem: 1 → one, 2–4 → few, jinak (0, 5+) → many.
 * count(1, "návštěva", "návštěvy", "návštěv") → "1 návštěva".
 */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n >= 2 && n <= 4) return few;
  return many;
}

export function count(n: number, one: string, few: string, many: string): string {
  return `${n} ${plural(n, one, few, many)}`;
}
