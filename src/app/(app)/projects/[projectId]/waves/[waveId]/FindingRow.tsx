"use client";

import { useState, type ReactNode } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import type { FindingStatus } from "@prisma/client";
import { cn } from "@/lib/utils";
import { NavigatorLink } from "@/components/ui/NavigatorLink";
import { updateFindingStatus } from "./actions";

/**
 * Jeden řádek nálezu — barva pozadí a stav tlačítek se mění OKAMŽITĚ po
 * kliknutí (optimistické UI), bez načtení celé stránky. Díky tomu se
 * seznam nálezů nepřeskládá (chybové/čisté/prázdné) hned po kliknutí —
 * k přeskládání dojde až při dalším skutečném načtení stránky (F5, návrat
 * na stránku), což je při postupném procházení dlouhého seznamu plynulejší.
 *
 * Tři stavy: ✗ chyba (OPEN), N nerelevantní (IGNORED — nedostatek existuje,
 * ale řešit ani opravovat se nebude; zůstane označený i po dalších importech
 * a nepočítá se jako chyba) a ✓ opraveno (RESOLVED).
 */
export function FindingRow({
  findingId,
  projectId,
  waveId,
  initialStatus,
  navigatorHref,
  reviewerInitials,
  reviewedByLabel,
  children,
}: {
  findingId: string;
  projectId: string;
  waveId: string;
  initialStatus: FindingStatus;
  navigatorHref: string | null;
  reviewerInitials: string[] | null;
  reviewedByLabel: string;
  children: ReactNode;
}) {
  const [status, setStatusState] = useState<FindingStatus>(initialStatus);
  const [pending, setPending] = useState(false);

  async function setStatus(next: FindingStatus) {
    if (pending || next === status) return; // dokud běží předchozí požadavek, druhý klik ignoruj
    const previous = status;
    setStatusState(next);
    setPending(true);
    try {
      const result = await updateFindingStatus(projectId, waveId, findingId, next);
      if (!result.ok) {
        // nález mezitím zmizel (nový import / "Zkontrolovat znovu" nálezy přepočítal)
        setStatusState(previous);
        window.alert("Data vlny se mezitím změnila (nový import nebo nová kontrola). Obnov prosím stránku (F5).");
      }
    } catch (err) {
      setStatusState(previous); // uložení selhalo (např. výpadek sítě) — vrátit vizuální stav zpět
      // eslint-disable-next-line no-console
      console.error("Uložení stavu nálezu selhalo:", err);
    } finally {
      setPending(false);
    }
  }

  const isOpen = status === "OPEN";
  const isIgnored = status === "IGNORED";
  const isResolved = status === "RESOLVED";

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl px-3 py-2",
        isOpen ? "bg-red-50" : isIgnored ? "bg-amber-50" : "bg-brand-green-50"
      )}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex shrink-0 items-center gap-1.5">
        <NavigatorLink href={navigatorHref} storageKey={`navigator-visited:${findingId}`} />
        <button
          type="button"
          disabled={isOpen || pending}
          title="Chyba (neopraveno)"
          className="rounded-full p-1 disabled:cursor-default"
          onClick={() => setStatus("OPEN")}
        >
          <XCircle className={cn("h-5 w-5", isOpen ? "text-red-500" : "text-slate-300")} />
        </button>
        <button
          type="button"
          disabled={isIgnored || pending}
          title="Nerelevantní — nedostatek nebudeme řešit ani opravovat, nepočítá se jako chyba"
          aria-label="Nerelevantní"
          className="rounded-full p-1 disabled:cursor-default"
          onClick={() => setStatus("IGNORED")}
        >
          <span
            className={cn(
              "flex h-5 w-5 items-center justify-center rounded-full border-2 text-[11px] font-bold leading-none",
              isIgnored ? "border-amber-500 bg-amber-400 text-white" : "border-slate-300 text-slate-300"
            )}
          >
            N
          </span>
        </button>
        <button
          type="button"
          disabled={isResolved || pending}
          title="Opraveno"
          className="rounded-full p-1 disabled:cursor-default"
          onClick={() => setStatus("RESOLVED")}
        >
          <CheckCircle2 className={cn("h-5 w-5", isResolved ? "text-brand-green-600" : "text-slate-300")} />
        </button>
        {reviewerInitials && (
          <div
            title={`Naposledy vyhodnotil: ${reviewedByLabel}`}
            className="ml-0.5 flex flex-col items-center justify-center gap-px leading-none text-[9px] font-semibold uppercase text-slate-400"
          >
            {reviewerInitials.map((letter, i) => (
              <span key={i}>{letter}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
