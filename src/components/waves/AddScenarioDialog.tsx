"use client";

import { useRef, useState } from "react";
import { FileText, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { cn } from "@/lib/utils";

type FormAction = (formData: FormData) => void | Promise<void>;

interface Option {
  id: string;
  label: string;
}

const SELECT_CLASS =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100";

/**
 * Dlaždice s plusem ("Přidat scénář") v nastavení vlny; klik otevře pop-up
 * se dvěma cestami: vybrat existující šablonu projektu, nebo rovnou založit
 * novou šablonu (přidá se do projektu i do vlny). U obou jde zkopírovat
 * pravidla z jiného scénáře projektu. `prominent` = vlna zatím nemá žádný
 * scénář, dlaždice je větší a zvýrazněná.
 */
export function AddScenarioDialog({
  templates,
  copySources,
  addAction,
  createAction,
  prominent = false,
}: {
  templates: Option[];
  copySources: Option[];
  addAction: FormAction;
  createAction: FormAction;
  prominent?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"template" | "new">(templates.length > 0 ? "template" : "new");

  function open() {
    setMode(templates.length > 0 ? "template" : "new");
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  const copySelect = (id: string) =>
    copySources.length > 0 ? (
      <div>
        <Label htmlFor={id}>Zkopírovat pravidla ze scénáře (nepovinné)</Label>
        <select id={id} name="copyFromScenarioId" defaultValue="" className={SELECT_CLASS}>
          <option value="">— nekopírovat, začít bez pravidel —</option>
          {copySources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
    ) : null;

  return (
    <>
      {prominent ? (
        <button
          type="button"
          onClick={open}
          className="group flex w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-brand-blue-300 bg-brand-blue-50/40 px-6 py-12 text-brand-blue-700 transition-colors hover:border-brand-blue-400 hover:bg-brand-blue-50"
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-blue-500 text-white shadow-soft transition-transform group-hover:scale-105">
            <Plus className="h-7 w-7" />
          </span>
          <span className="text-base font-semibold">Přidat první scénář</span>
          <span className="max-w-md text-center text-sm text-slate-500">
            Vlna zatím nemá žádný scénář — bez něj se do ní nedá nic naimportovat ani zkontrolovat.
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          className="group flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-white/50 px-6 py-5 text-slate-500 transition-colors hover:border-brand-blue-300 hover:bg-brand-blue-50/40 hover:text-brand-blue-600"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-400 transition-colors group-hover:bg-brand-blue-500 group-hover:text-white">
            <Plus className="h-5 w-5" />
          </span>
          <span className="text-sm font-medium">Přidat další scénář</span>
        </button>
      )}

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          // klik mimo okno (na ztmavené pozadí) pop-up zavře
          if (e.target === dialogRef.current) close();
        }}
        className="w-full max-w-lg rounded-2xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40"
      >
        <div className="space-y-6 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Přidat scénář</h2>
            <button
              type="button"
              onClick={close}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Zavřít"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-medium">
            {(
              [
                ["template", "Ze šablony projektu"],
                ["new", "Nová šablona"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={cn(
                  "rounded-lg px-3 py-2 transition-colors",
                  mode === value ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "template" ? (
            templates.length > 0 ? (
              <form action={addAction} className="space-y-6">
                <div>
                  <Label className="mb-2">Šablona</Label>
                  <div className="max-h-64 space-y-2 overflow-y-auto">
                    {templates.map((t, index) => (
                      <label
                        key={t.id}
                        className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 transition-colors hover:border-brand-blue-300 hover:bg-brand-blue-50/40 has-[:checked]:border-brand-blue-500 has-[:checked]:bg-brand-blue-50"
                      >
                        <input
                          type="radio"
                          name="scenarioTemplateId"
                          value={t.id}
                          defaultChecked={index === 0}
                          required
                          className="sr-only"
                        />
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-blue-50 text-brand-blue-600">
                          <FileText className="h-4 w-4" />
                        </span>
                        <span className="text-sm font-medium text-slate-900">{t.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                {copySelect("copy-from-template")}
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                  <Button type="button" variant="secondary" onClick={close}>
                    Zrušit
                  </Button>
                  <LoadingSubmitButton pendingText="Přidávám…">Přidat scénář</LoadingSubmitButton>
                </div>
              </form>
            ) : (
              <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                Všechny šablony projektu už ve vlně jsou (nebo projekt žádnou nemá). Založ novou v záložce „Nová
                šablona“.
              </p>
            )
          ) : (
            <form action={createAction} className="space-y-6">
              <div>
                <Label htmlFor="new-template-name">Název nové šablony</Label>
                <Input
                  id="new-template-name"
                  name="templateName"
                  placeholder="např. Cestovní pojištění 2026"
                  required
                  autoFocus
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  Šablona se přidá i do projektu, ať jde použít v dalších vlnách.
                </p>
              </div>
              {copySelect("copy-from-new")}
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <Button type="button" variant="secondary" onClick={close}>
                  Zrušit
                </Button>
                <LoadingSubmitButton pendingText="Zakládám…">Vytvořit a přidat</LoadingSubmitButton>
              </div>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
