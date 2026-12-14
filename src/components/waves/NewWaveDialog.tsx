"use client";

import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { cn } from "@/lib/utils";

const MONTHS = [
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

/**
 * Dlaždice s plusem ("Založit novou vlnu") v mřížce vln projektu; klik
 * otevře pop-up s názvem vlny a kalendářem období — co stránka, to rok,
 * měsíce se zaškrtávají klikem (víc měsíců = terén napříč měsíci). Vlna
 * má jeden rok, takže výběr měsíce na jiné stránce začne výběr znovu
 * v tom roce. Období je nepovinné.
 */
export function NewWaveDialog({ action }: { action: (formData: FormData) => void | Promise<void> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [pageYear, setPageYear] = useState(currentYear);
  const [year, setYear] = useState<number | null>(null);
  const [months, setMonths] = useState<number[]>([]);

  function open() {
    setPageYear(year ?? currentYear);
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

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
    year && months.length > 0 ? `${months.map((m) => MONTHS[m - 1]).join(", ")} ${year}` : null;

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="group flex h-full min-h-[184px] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-white/50 text-slate-500 transition-colors hover:border-brand-blue-300 hover:bg-brand-blue-50/40 hover:text-brand-blue-600"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 transition-colors group-hover:bg-brand-blue-500 group-hover:text-white">
          <Plus className="h-6 w-6" />
        </span>
        <span className="text-sm font-medium">Založit novou vlnu</span>
      </button>

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          // klik mimo okno (na ztmavené pozadí) pop-up zavře
          if (e.target === dialogRef.current) close();
        }}
        className="w-full max-w-lg rounded-2xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40"
      >
        <form action={action} className="space-y-6 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Nová vlna</h2>
            <button
              type="button"
              onClick={close}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Zavřít"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div>
            <Label htmlFor="new-wave-name">Název vlny</Label>
            <Input id="new-wave-name" name="name" placeholder="např. Prosinec, Q1 2026, Vlna 1" required autoFocus />
          </div>

          <div>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <Label className="mb-0">Období terénu (nepovinné)</Label>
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
                {MONTHS.map((label, index) => {
                  const month = index + 1;
                  const selected = year === pageYear && months.includes(month);
                  const isNow = pageYear === currentYear && month === currentMonth;
                  return (
                    <button
                      key={label}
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
                      <span className={cn("text-[11px]", selected ? "text-white/90" : "text-slate-500")}>{label}</span>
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
            {months.map((m) => (
              <input key={m} type="hidden" name="months" value={m} />
            ))}
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <Button type="button" variant="secondary" onClick={close}>
              Zrušit
            </Button>
            <LoadingSubmitButton pendingText="Zakládám…">Založit vlnu</LoadingSubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
