"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Label } from "@/components/ui/Label";
import { cn } from "@/lib/utils";
import { MONTHS } from "@/lib/waves/months";

/**
 * Kalendář období vlny — co stránka, to rok, měsíce se zaškrtávají klikem
 * (víc měsíců = terén napříč měsíci). Vlna má jeden rok, takže výběr měsíce
 * na jiné stránce začne výběr znovu v tom roce. Výsledek posílá ve formuláři
 * jako skrytá pole "year" a "months" (stejně jako dřív checkboxy).
 */
export function MonthPeriodPicker({
  initialYear = null,
  initialMonths = [],
  label = "Období terénu (nepovinné)",
}: {
  initialYear?: number | null;
  initialMonths?: number[];
  label?: string;
}) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  // Měsíce bez roku (starší data) se ukážou v aktuálním roce a uložením rok dostanou.
  const startYear = initialYear ?? (initialMonths.length > 0 ? currentYear : null);
  const [pageYear, setPageYear] = useState(startYear ?? currentYear);
  const [year, setYear] = useState<number | null>(startYear);
  const [months, setMonths] = useState<number[]>(initialMonths);

  function toggleMonth(month: number) {
    if (year !== pageYear) {
      setYear(pageYear);
      setMonths([month]);
      return;
    }
    const next = months.includes(month) ? months.filter((m) => m !== month) : [...months, month].sort((a, b) => a - b);
    setMonths(next);
    if (next.length === 0) setYear(null);
  }

  function clearPeriod() {
    setYear(null);
    setMonths([]);
  }

  const summary =
    year && months.length > 0 ? `${months.map((m) => MONTHS[m - 1]).join(", ")} ${year}` : year ? String(year) : null;

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <Label className="mb-0">{label}</Label>
        {summary && (
          <button type="button" onClick={clearPeriod} className="text-xs font-medium text-slate-400 hover:text-slate-600">
            Zrušit výběr
          </button>
        )}
      </div>
      <div className="rounded-xl border border-slate-200 p-3">
        <div className="mb-3 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setPageYear((y) => y - 1)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Předchozí rok"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="text-base font-semibold text-slate-900">{pageYear}</span>
          <button
            type="button"
            onClick={() => setPageYear((y) => y + 1)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Další rok"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {MONTHS.map((monthLabel, index) => {
            const month = index + 1;
            const selected = year === pageYear && months.includes(month);
            const isNow = pageYear === currentYear && month === currentMonth;
            return (
              <button
                key={monthLabel}
                type="button"
                onClick={() => toggleMonth(month)}
                aria-pressed={selected}
                className={cn(
                  "flex flex-col items-center rounded-xl border py-2 transition-colors",
                  selected
                    ? "border-brand-blue-500 bg-brand-blue-500 text-white"
                    : "border-slate-200 text-slate-700 hover:border-brand-blue-300 hover:bg-brand-blue-50",
                  !selected && isNow && "border-brand-blue-300"
                )}
              >
                <span className="text-lg font-semibold leading-tight">{month}</span>
                <span className={cn("text-[11px]", selected ? "text-white/90" : "text-slate-500")}>{monthLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-sm text-slate-500">
        {summary ? (
          <>
            Vybráno: <span className="font-medium text-slate-800">{summary}</span>
          </>
        ) : (
          "Klikni na měsíc, ve kterém běží terén – jde vybrat víc."
        )}
      </p>
      {year && <input type="hidden" name="year" value={year} />}
      {year && months.map((m) => <input key={m} type="hidden" name="months" value={m} />)}
    </div>
  );
}
