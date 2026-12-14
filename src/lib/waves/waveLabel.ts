/**
 * Krátký popisek vlny pro prokliky (karta projektu na homepage): název
 * vlny, doplněný o rok, pokud ho název sám neobsahuje — "Prosinec" +
 * 2026 -> "Prosinec 2026", ale "2026-12", "Q1 2026" nebo "Vlna 1" (bez
 * vyplněného roku) zůstanou beze změny.
 */
export function waveLabel(wave: { name: string; year: number | null }): string {
  const name = wave.name.trim();
  if (wave.year && !name.includes(String(wave.year))) return `${name} ${wave.year}`;
  return name;
}
