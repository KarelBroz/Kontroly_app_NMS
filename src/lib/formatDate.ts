/**
 * Datum/čas pro zobrazení v pražském čase. Server běží na Vercelu v UTC,
 * takže holé toLocaleString("cs-CZ") ukazovalo časy o 1–2 hodiny dřív
 * (a po 23:00 i jiný den).
 */
export function formatDateTime(value: Date | string | number): string {
  return new Date(value).toLocaleString("cs-CZ", { timeZone: "Europe/Prague" });
}

export function formatDate(value: Date | string | number): string {
  return new Date(value).toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague" });
}
