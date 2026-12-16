export const MONTHS = [
  "Leden",
  "Únor",
  "Březen",
  "Duben",
  "Květen",
  "Červen",
  "Červenec",
  "Srpen",
  "Září",
  "Říjen",
  "Listopad",
  "Prosinec",
];

/** Období vlny pro popisky: "Listopad, Prosinec 2026", "Prosinec", "2026" nebo null. */
export function formatWavePeriod(wave: { year: number | null; months: number[] }): string | null {
  const monthNames = wave.months.map((m) => MONTHS[m - 1]).filter(Boolean);
  if (monthNames.length > 0 && wave.year) return `${monthNames.join(", ")} ${wave.year}`;
  if (monthNames.length > 0) return monthNames.join(", ");
  if (wave.year) return String(wave.year);
  return null;
}
