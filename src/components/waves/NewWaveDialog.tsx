"use client";

import { useRef } from "react";
import { Plus, X } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { MonthPeriodPicker } from "@/components/waves/MonthPeriodPicker";

/**
 * Dlaždice s plusem ("Založit novou vlnu") v mřížce vln projektu; klik
 * otevře pop-up s názvem vlny a kalendářem období (MonthPeriodPicker).
 * Období je nepovinné.
 */
export function NewWaveDialog({ action }: { action: (formData: FormData) => void | Promise<void> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  function open() {
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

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

          <MonthPeriodPicker />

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
