import type { ReactNode } from "react";
import { formatDateTime } from "@/lib/formatDate";
import { count, plural } from "@/lib/plural";
import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import {
  CheckCircle2,
  RefreshCw,
  Settings,
  AlertTriangle,
  Trash2,
  Upload,
  ClipboardCheck,
  Filter,
  Download,
} from "lucide-react";
import { FindingStatus, RuleType, SystemCheckType } from "@prisma/client";
import type { BadgeTone } from "@/components/ui/Badge";
import { RULE_TYPE_LABELS, SYSTEM_CHECK_LABELS } from "@/lib/rules/labels";
import { isVisitDataEmpty } from "@/lib/visits/emptyVisit";
import { ConfirmSubmitButton } from "@/components/ui/ConfirmSubmitButton";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { buildNavigatorUrl } from "@/lib/navigator";
import { findMultipleSpaceSpots } from "@/lib/rules/grammarCheck";
import { fixMojibakeFileName } from "@/lib/fixMojibakeFileName";
import { importWaveFile, rerunWave, deleteImportBatch } from "./actions";
import { buildVisitWhere } from "./visitFilters";
import { FindingRow } from "./FindingRow";
import { AutoSubmitSelect } from "./AutoSubmitSelect";
import { branchName } from "@/lib/visits/visitInfo";
import { buildQuestionLabels, formatQuestionLine, secondaryQuestionCode } from "@/lib/rules/questionLabels";
import { requireUser } from "@/lib/auth/session";
import { PersonalDataWarning, PersonalDataConfirm } from "@/components/import/PersonalDataWarning";

const DEFAULT_PAGE_SIZE = 50;
const PAGE_SIZE_OPTIONS = [
  { value: "10", label: "10" },
  { value: "25", label: "25" },
  { value: "50", label: "50" },
  { value: "100", label: "100" },
  { value: "200", label: "200" },
  { value: "all", label: "Všechny" },
];
const STATUS_OPTIONS = [
  { value: "all", label: "Všechny" },
  { value: "error", label: "S chybou" },
  { value: "clean", label: "Bez chyby" },
  { value: "empty", label: "Bez odpovědí" },
];
const SORT_OPTIONS = [
  { value: "priority", label: "Chybové nahoře (výchozí)" },
  { value: "newest", label: "Nejnovější první" },
  { value: "oldest", label: "Nejstarší první" },
  { value: "id", label: "ID kontroly (vzestupně)" },
];
// Typ chyby k filtrování — RuleType hodnoty přímo, systémové kontroly s
// předponou "SYS_" (viz buildVisitWhere ve visitFilters.ts).
const FINDING_TYPE_OPTIONS = [
  { value: "all", label: "Všechny" },
  ...Object.values(RuleType).map((t) => ({ value: t as string, label: RULE_TYPE_LABELS[t] })),
  ...Object.values(SystemCheckType).map((t) => ({
    value: `SYS_${t}`,
    label: SYSTEM_CHECK_LABELS[t] ?? t,
  })),
];

// Každá kategorie nálezu má vlastní barvu, ať se dá napříč přehledem rychle rozlišit.
const RULE_TYPE_TONE: Record<RuleType, BadgeTone> = {
  [RuleType.REQUIRED]: "blue",
  [RuleType.ALLOWED_VALUES]: "purple",
  [RuleType.NUMERIC_RANGE]: "cyan",
  [RuleType.CONDITIONAL_REQUIRED]: "indigo",
  [RuleType.PRODUCT_ALLOWLIST]: "green",
  [RuleType.NUMERIC_THRESHOLD_CONSISTENCY]: "amber",
  [RuleType.CONDITION]: "red",
};
const SYSTEM_CHECK_TONE: Record<string, BadgeTone> = {
  [SystemCheckType.REAL_DATE_WINDOW]: "amber",
  [SystemCheckType.GRAMMAR]: "indigo",
  [SystemCheckType.BRANCH_GATE]: "cyan",
};

function findingTypeLabel(finding: { rule: { type: RuleType } | null; systemCheck: SystemCheckType | null }) {
  if (finding.rule) return RULE_TYPE_LABELS[finding.rule.type];
  if (finding.systemCheck) return SYSTEM_CHECK_LABELS[finding.systemCheck] ?? "Systémová kontrola";
  return "Systémová kontrola";
}

function findingTypeTone(finding: { rule: { type: RuleType } | null; systemCheck: SystemCheckType | null }): BadgeTone {
  if (finding.rule) return RULE_TYPE_TONE[finding.rule.type];
  if (finding.systemCheck) return SYSTEM_CHECK_TONE[finding.systemCheck] ?? "neutral";
  return "neutral";
}

interface GrammarDetails {
  field?: string;
  context?: string;
  errorWord?: string;
  reason?: string;
}

/** Vykreslí kontext chyby s konkrétní chybnou částí červeně zvýrazněnou. */
function GrammarContext({ context, errorWord }: { context: string; errorWord: string }) {
  // Vícenásobné mezery: červeně všechna slova kolem nich a mezery podbarvené,
  // jinak by v HTML splynuly do jedné a nebylo by vidět, kde jsou.
  const spaceSpots = findMultipleSpaceSpots(context);
  if (spaceSpots.length > 0) {
    const parts: ReactNode[] = [];
    let cursor = 0;
    spaceSpots.forEach((spot, i) => {
      const from = Math.max(spot.start, cursor);
      if (from > cursor) parts.push(context.slice(cursor, from));
      parts.push(
        <span key={i} className="font-semibold text-red-600">
          {context.slice(from, spot.spacesStart)}
          <span className="whitespace-pre rounded-sm bg-red-200" title={`${spot.spacesEnd - spot.spacesStart} mezery`}>
            {context.slice(spot.spacesStart, spot.spacesEnd)}
          </span>
          {context.slice(spot.spacesEnd, spot.end)}
        </span>
      );
      cursor = spot.end;
    });
    parts.push(context.slice(cursor));
    return <>{parts}</>;
  }
  // Mezera před interpunkcí ("slovo ,"): samotná mezera + čárka by v textu
  // zanikla — červeně slovo a interpunkce, mezera podbarvená, všechna místa.
  if (/^\s+[,.!?;:]$/u.test(errorWord)) {
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const m of Array.from(context.matchAll(/(\S*)(\s+)([,.!?;:])/gu))) {
      const at = m.index ?? 0;
      if (at > cursor) parts.push(context.slice(cursor, at));
      parts.push(
        <span key={at} className="font-semibold text-red-600">
          {m[1]}
          <span className="whitespace-pre rounded-sm bg-red-200" title="mezera před interpunkcí">
            {m[2]}
          </span>
          {m[3]}
        </span>
      );
      cursor = at + m[0].length;
    }
    parts.push(context.slice(cursor));
    return <>{parts}</>;
  }
  if (!errorWord) return <>{context}</>;
  const index = context.indexOf(errorWord);
  if (index === -1) return <>{context}</>;
  return (
    <>
      {context.slice(0, index)}
      <span className="font-semibold text-red-600">{context.slice(index, index + errorWord.length)}</span>
      {context.slice(index + errorWord.length)}
    </>
  );
}

const QUESTION_CODE_SRC = "[A-Za-z]{1,3}\\d{1,4}[A-Za-z]{0,2}";

/**
 * Otázky, ve kterých podmínková kontrola chybu v textu skutečně našla —
 * zpráva je skládá ve tvaru „v textu: B360t „…“; A70 „…““ (pravidla přes
 * všechny texty, např. RB J02) nebo „zjištěno: A80 obsahuje …“. U takových
 * nálezů je správná otázka ta nalezená, ne obecná otázka z nastavení pravidla.
 */
function foundInQuestionCodes(message: string): string[] {
  const codes: string[] = [];
  const textPart = message.match(/(?:v textu|zmínka v textu): ([\s\S]*)$/)?.[1];
  if (textPart) {
    for (const m of Array.from(textPart.matchAll(new RegExp(`(?:^|; )(${QUESTION_CODE_SRC}) „`, "g")))) codes.push(m[1]);
  }
  for (const m of Array.from(message.matchAll(new RegExp(`zjištěno: (${QUESTION_CODE_SRC}) obsahuje`, "g")))) codes.push(m[1]);
  return Array.from(new Set(codes));
}

/** Kód otázky, ke které nález patří (pro proklik do Navigátoru rovnou na správné místo) — kontrola data terénu se žádné konkrétní otázky netýká. */
function findingQuestionCode(finding: {
  rule: { config: unknown } | null;
  systemCheck: SystemCheckType | null;
  details: unknown;
  message: string;
}): string | null {
  if (finding.rule) {
    const found = foundInQuestionCodes(finding.message);
    if (found.length > 0) return found[0];
    const config = finding.rule.config as { questionCode?: string } | null;
    return config?.questionCode?.trim() || null;
  }
  if (finding.systemCheck === SystemCheckType.GRAMMAR) {
    const details = finding.details as { field?: string } | null;
    return details?.field?.split(":")[0]?.trim() || null;
  }
  return null;
}

/** Řádky "KÓD – znění otázky" pod textem nálezu (hlavní otázka pravidla/překlepu + případná navazující). */
function findingQuestionLines(
  finding: {
    rule: { config: unknown } | null;
    systemCheck: SystemCheckType | null;
    details: unknown;
    message: string;
  },
  labels: Map<string, string>
): string[] {
  // chyba nalezená v konkrétních textech → znění právě těch otázek
  const found = finding.rule ? foundInQuestionCodes(finding.message) : [];
  if (found.length > 0) return found.map((code) => formatQuestionLine(labels, code));
  const lines: string[] = [];
  const main = findingQuestionCode(finding);
  if (main) lines.push(formatQuestionLine(labels, main));
  const secondary = finding.rule ? secondaryQuestionCode(finding.rule.config) : null;
  if (secondary && secondary.toLowerCase() !== main?.toLowerCase()) {
    lines.push(formatQuestionLine(labels, secondary));
  }
  return lines;
}

/** Iniciály kontrolora (jméno + příjmení -> 2 písmena pod sebou), kdo nález naposledy ručně vyhodnotil. */
function reviewerInitials(user: { name: string | null; email: string | null } | null | undefined): string[] | null {
  if (!user) return null;
  const nameParts = user.name?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (nameParts.length >= 2) {
    return [nameParts[0][0].toUpperCase(), nameParts[nameParts.length - 1][0].toUpperCase()];
  }
  if (nameParts.length === 1) return [nameParts[0][0].toUpperCase()];
  if (user.email) return [user.email[0].toUpperCase()];
  return null;
}

export default async function WaveDetailPage({
  params,
  searchParams,
}: {
  params: { projectId: string; waveId: string };
  searchParams: {
    error?: string;
    imported?: string;
    pii?: string;
    piiBlocked?: string;
    scenario?: string;
    status?: string;
    q?: string;
    sort?: string;
    page?: string;
    pageSize?: string;
    findingType?: string;
  };
}) {
  await requireUser();

  const wave = await prisma.wave.findUnique({
    where: { id: params.waveId },
    include: {
      project: true,
      scenarios: { include: { scenarioTemplate: true }, orderBy: { createdAt: "asc" } },
      importBatches: {
        orderBy: { createdAt: "desc" },
        take: 8,
        include: { uploadedBy: true, scenario: { include: { scenarioTemplate: true } } },
      },
    },
  });

  if (!wave || wave.projectId !== params.projectId) notFound();

  const totalVisitCount = await prisma.visit.count({ where: { waveId: wave.id } });
  const totalOpenFindingsCount = await prisma.finding.count({
    where: { status: FindingStatus.OPEN, visit: { waveId: wave.id } },
  });

  const statusFilter = searchParams.status && searchParams.status !== "all" ? searchParams.status : "all";
  const visitWhere = buildVisitWhere(wave.id, {
    scenario: searchParams.scenario,
    q: searchParams.q,
    findingType: searchParams.findingType,
  });

  const filteredVisits = await prisma.visit.findMany({
    where: visitWhere,
    orderBy: { updatedAt: "desc" },
    include: {
      scenario: { include: { scenarioTemplate: true } },
      findings: { include: { rule: true, reviewedBy: true }, orderBy: { createdAt: "asc" } },
    },
  });

  const importedParts = searchParams.imported?.split("-") ?? null;
  const hasActiveFilters = Boolean(
    (searchParams.scenario && searchParams.scenario !== "all") ||
      (searchParams.status && searchParams.status !== "all") ||
      (searchParams.findingType && searchParams.findingType !== "all") ||
      (searchParams.q && searchParams.q.trim())
  );

  // Návštěvy (po filtrech výše): chybové nahoře (od nejvíc problémových),
  // čisté uprostřed, bez odpovědí (MS založené, terén zatím neproběhl) šedě
  // úplně dole.
  const emptyVisits: typeof filteredVisits = [];
  const errorVisits: typeof filteredVisits = [];
  const cleanVisits: typeof filteredVisits = [];

  for (const visit of filteredVisits) {
    if (isVisitDataEmpty(visit.data as Record<string, unknown>)) {
      emptyVisits.push(visit);
    } else if (visit.findings.some((f) => f.status === FindingStatus.OPEN)) {
      errorVisits.push(visit);
    } else {
      cleanVisits.push(visit);
    }
  }
  errorVisits.sort(
    (a, b) =>
      b.findings.filter((f) => f.status === FindingStatus.OPEN).length -
      a.findings.filter((f) => f.status === FindingStatus.OPEN).length
  );

  let statusFiltered: typeof filteredVisits;
  if (statusFilter === "error") {
    statusFiltered = errorVisits;
  } else if (statusFilter === "clean") {
    statusFiltered = cleanVisits;
  } else if (statusFilter === "empty") {
    statusFiltered = emptyVisits;
  } else {
    statusFiltered = [...errorVisits, ...cleanVisits, ...emptyVisits];
  }

  const sortMode = searchParams.sort && searchParams.sort !== "priority" ? searchParams.sort : "priority";
  let bucketed: typeof filteredVisits;
  if (sortMode === "priority") {
    bucketed = statusFiltered;
  } else {
    bucketed = [...statusFiltered].sort((a, b) => {
      if (sortMode === "newest") return b.updatedAt.getTime() - a.updatedAt.getTime();
      if (sortMode === "oldest") return a.updatedAt.getTime() - b.updatedAt.getTime();
      if (sortMode === "id") {
        // ID kontroly bývá číselné (např. "339285") — řadit podle hodnoty, ne
        // jako text (jinak by "100" bylo před "99").
        const na = Number(a.inspectionId);
        const nb = Number(b.inspectionId);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return a.inspectionId.localeCompare(b.inspectionId, "cs");
      }
      return 0;
    });
  }

  const pageSizeParam = searchParams.pageSize ?? String(DEFAULT_PAGE_SIZE);
  const parsedPageSize = parseInt(pageSizeParam, 10);
  const pageSize =
    pageSizeParam === "all"
      ? bucketed.length || 1
      : parsedPageSize > 0
        ? parsedPageSize
        : DEFAULT_PAGE_SIZE;
  const currentPage = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const totalPages = Math.max(1, Math.ceil(bucketed.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const orderedVisits =
    pageSizeParam === "all" ? bucketed : bucketed.slice((safePage - 1) * pageSize, safePage * pageSize);

  // Query string pro odkazy stránkování/exportu — zachová aktuální filtry.
  const filterQuery = new URLSearchParams();
  if (searchParams.scenario && searchParams.scenario !== "all") filterQuery.set("scenario", searchParams.scenario);
  if (searchParams.status && searchParams.status !== "all") filterQuery.set("status", searchParams.status);
  if (searchParams.findingType && searchParams.findingType !== "all")
    filterQuery.set("findingType", searchParams.findingType);
  if (searchParams.q && searchParams.q.trim()) filterQuery.set("q", searchParams.q.trim());
  if (searchParams.sort && searchParams.sort !== "priority") filterQuery.set("sort", searchParams.sort);
  if (pageSizeParam !== String(DEFAULT_PAGE_SIZE)) filterQuery.set("pageSize", pageSizeParam);
  const filterQueryString = filterQuery.toString();
  function pageHref(p: number): string {
    const qs = new URLSearchParams(filterQuery);
    qs.set("page", String(p));
    return "?" + qs.toString();
  }

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-blue-600">
            <Link href={`/projects/${wave.projectId}`}>← {wave.project.name}</Link>
          </p>
          <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Kontroly</p>
          <h1 className="text-2xl font-semibold text-slate-900">{wave.name}</h1>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge tone="neutral">{count(totalVisitCount, "návštěva", "návštěvy", "návštěv")}</Badge>
            <Badge tone="red">{count(totalOpenFindingsCount, "otevřený nález", "otevřené nálezy", "otevřených nálezů")}</Badge>
          </div>
        </div>
        <Link
          href={`/projects/${wave.projectId}/waves/${wave.id}/settings`}
          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <Settings className="h-4 w-4" />
          Nastavení vlny
        </Link>
      </div>

      {wave.scenarios.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-10 text-center">
          <AlertTriangle className="h-6 w-6 text-amber-500" />
          <p className="max-w-sm text-sm text-slate-600">
            Tahle vlna zatím nemá nastavený žádný scénář — bez něj se sem nedá nic naimportovat ani zkontrolovat.
          </p>
          <Link href={`/projects/${wave.projectId}/waves/${wave.id}/settings`}>
            <Button>Nastavit scénář vlny</Button>
          </Link>
        </Card>
      ) : (
        <>
          {searchParams.error && (
            <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{searchParams.error}</p>
          )}
          {importedParts && (
            <p className="rounded-lg bg-brand-green-50 px-4 py-3 text-sm text-brand-green-700">
              Import hotový — {importedParts[0]} {plural(Number(importedParts[0]), "nová", "nové", "nových")}, {importedParts[1]} přeskočeno, {importedParts[2]}{" "}
              překontrolováno.
            </p>
          )}
          {searchParams.piiBlocked && (
            <div role="alert" className="rounded-xl border-2 border-red-600 bg-red-50 px-4 py-3 text-sm text-red-800">
              <p className="text-base font-bold text-red-700">Import odmítnut — soubor obsahuje osobní údaje!</p>
              <p className="mt-1">
                Vyplněné sloupce: <strong>{searchParams.piiBlocked}</strong>. Nic se neuložilo.
              </p>
              <p className="mt-1 font-semibold">
                Nejdřív ze souboru smaž všechny osobní údaje (vyprázdni nebo odstraň tyto sloupce) a teprve potom ho
                nahraj znovu.
              </p>
            </div>
          )}
          {searchParams.pii && (
            <div className="rounded-xl border-2 border-red-600 bg-red-50 px-4 py-3 text-sm text-red-800">
              <p className="font-bold">Nahraný soubor obsahoval osobní údaje!</p>
              <p className="mt-1">
                Appka je do databáze neuložila — zahodila sloupce: <strong>{searchParams.pii}</strong>. Příště je prosím
                ze souboru odstraň ještě před nahráním.
              </p>
            </div>
          )}

          {/* Import dat */}
          <Card className="border-l-4 border-l-brand-blue-400">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-blue-50 text-brand-blue-600">
                  <Upload className="h-4 w-4" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">Import dat</h2>
              </div>
              <form action={rerunWave.bind(null, wave.projectId, wave.id)}>
                <LoadingSubmitButton variant="secondary" size="sm" pendingText="Kontroluji…">
                  <RefreshCw className="h-4 w-4" />
                  Spustit kontrolu znovu (celá vlna)
                </LoadingSubmitButton>
              </form>
            </div>
            <PersonalDataWarning className="mb-4" />
            <form
              action={importWaveFile.bind(null, wave.projectId, wave.id)}
              className="flex flex-wrap items-end gap-4"
            >
              <div className="w-56">
                <Label htmlFor="scenarioId">Scénář</Label>
                <select
                  id="scenarioId"
                  name="scenarioId"
                  required
                  defaultValue=""
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100"
                >
                  <option value="" disabled>
                    -- Vyberte scénář --
                  </option>
                  {wave.scenarios.map((scenario) => (
                    <option key={scenario.id} value={scenario.id}>
                      {scenario.scenarioTemplate.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-[240px] flex-1">
                <Label htmlFor="file">Soubor (.xlsx, .csv)</Label>
                <input
                  id="file"
                  name="file"
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  required
                  className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-xl file:border-0 file:bg-brand-blue-50 file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-brand-blue-700 hover:file:bg-brand-blue-100"
                />
              </div>
              <LoadingSubmitButton pendingText="Chvilku strpění…">Nahrát a zkontrolovat</LoadingSubmitButton>
              <div className="basis-full">
                <PersonalDataConfirm />
              </div>
            </form>

            {wave.importBatches.length > 0 && (
              <div className="mt-6 divide-y divide-slate-100 border-t border-slate-100">
                {wave.importBatches.map((batch) => {
                  // stare zaznamy mohly mit jmeno souboru ulozene rozsypane (spatne dekodovane
                  // diakritiky) - oprava je bezpecne idempotentni, takze uz spravna jmena nechá být
                  const fileName = fixMojibakeFileName(batch.fileName);
                  return (
                  <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-700">{fileName}</span>
                      <Badge tone="blue">{batch.scenario.scenarioTemplate.name}</Badge>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500">
                        {formatDateTime(batch.createdAt)} · +{batch.rowsNew} {plural(batch.rowsNew, "nová", "nové", "nových")} ·{" "}
                        {batch.rowsSkipped} přeskočeno · {batch.rowsRechecked} překontrolováno
                      </span>
                      <form action={deleteImportBatch.bind(null, wave.projectId, wave.id, batch.id)}>
                        <ConfirmSubmitButton
                          type="submit"
                          confirmMessage={`Opravdu smazat import "${fileName}"? Smažou se i všechny návštěvy, které naposledy přinesl.`}
                          title="Smazat tenhle import (a návštěvy, které naposledy přinesl)"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </ConfirmSubmitButton>
                      </form>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Nálezy — po návštěvách, chybové nahoře, bez odpovědí šedě dole */}
          <Card className="border-l-4 border-l-brand-green-400 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-green-50 text-brand-green-600">
                  <ClipboardCheck className="h-4 w-4" />
                </div>
                <h2 className="text-base font-semibold text-slate-900">Nálezy</h2>
              </div>
              {filteredVisits.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Badge tone="neutral">{filteredVisits.length} MS celkem</Badge>
                  <Badge tone="red">{errorVisits.length} MS s chybou</Badge>
                  <Badge tone="green">{cleanVisits.length} MS bez chyby</Badge>
                  {emptyVisits.length > 0 && (
                    <Badge tone="neutral">{emptyVisits.length} MS bez odpovědí</Badge>
                  )}
                </div>
              )}
            </div>

            {/* Filtrování + export */}
            <div className="border-b border-slate-100 bg-slate-50/60 px-6 py-4">
              <form className="flex flex-wrap items-end gap-3" method="GET">
                <div className="w-40">
                  <Label htmlFor="scenario">Scénář</Label>
                  <AutoSubmitSelect
                    id="scenario"
                    name="scenario"
                    defaultValue={searchParams.scenario ?? "all"}
                    options={[
                      { value: "all", label: "Všechny" },
                      ...wave.scenarios.map((s) => ({ value: s.id, label: s.scenarioTemplate.name })),
                    ]}
                  />
                </div>
                <div className="w-36">
                  <Label htmlFor="status">Stav</Label>
                  <AutoSubmitSelect id="status" name="status" defaultValue={statusFilter} options={STATUS_OPTIONS} />
                </div>
                <div className="w-48">
                  <Label htmlFor="sort">Řadit</Label>
                  <AutoSubmitSelect id="sort" name="sort" defaultValue={sortMode} options={SORT_OPTIONS} />
                </div>
                <div className="w-28">
                  <Label htmlFor="pageSize">Na stránku</Label>
                  <AutoSubmitSelect
                    id="pageSize"
                    name="pageSize"
                    defaultValue={pageSizeParam}
                    options={PAGE_SIZE_OPTIONS}
                  />
                </div>
                <div className="w-48">
                  <Label htmlFor="findingType">Typ chyby</Label>
                  <AutoSubmitSelect
                    id="findingType"
                    name="findingType"
                    defaultValue={searchParams.findingType ?? "all"}
                    options={FINDING_TYPE_OPTIONS}
                  />
                </div>
                <div className="min-w-[160px] flex-1">
                  <Label htmlFor="q">Hledat ID kontroly</Label>
                  <input
                    id="q"
                    name="q"
                    type="text"
                    defaultValue={searchParams.q ?? ""}
                    placeholder="např. 339285"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100"
                  />
                </div>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-xl bg-brand-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-blue-700"
                >
                  <Filter className="h-4 w-4" />
                  Filtrovat
                </button>
                {hasActiveFilters && (
                  <Link
                    href={`/projects/${wave.projectId}/waves/${wave.id}`}
                    className="text-sm font-medium text-slate-500 hover:underline"
                  >
                    Zrušit filtry
                  </Link>
                )}
                <a
                  href={
                    `/projects/${wave.projectId}/waves/${wave.id}/export` +
                    (filterQueryString ? `?${filterQueryString}` : "")
                  }
                  className="ml-auto flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  <Download className="h-4 w-4" />
                  Exportovat do Excelu
                </a>
              </form>
            </div>

            {orderedVisits.length === 0 ? (
              <p className="px-6 py-6 text-sm text-slate-500">
                {hasActiveFilters ? "Filtrům neodpovídá žádná návštěva." : "Zatím žádné návštěvy."}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {orderedVisits.map((visit) => {
                  const visitData = visit.data as Record<string, unknown>;
                  const isEmpty = isVisitDataEmpty(visitData);
                  const branch = branchName(visitData);
                  const visitTitle = branch ? `${visit.inspectionId} - ${branch}` : visit.inspectionId;
                  const questionLabels = buildQuestionLabels(visitData);

                  if (isEmpty) {
                    return (
                      <div
                        key={visit.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-slate-400"
                      >
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-medium">{visitTitle}</span>
                          <span className="text-xs">
                            · {visit.scenario.scenarioTemplate.name} · zatím bez odpovědí
                          </span>
                        </div>
                      </div>
                    );
                  }

                  const openFindings = visit.findings.filter((f) => f.status === FindingStatus.OPEN);

                  return (
                    <div key={visit.id} className="px-6 py-4">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{visitTitle}</span>
                          <span className="text-xs text-slate-400">· {visit.scenario.scenarioTemplate.name}</span>
                          {openFindings.length > 0 && (
                            <Badge tone="red">
                              {count(openFindings.length, "nález", "nálezy", "nálezů")}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {visit.findings.length === 0 ? (
                        <div className="flex items-center gap-1.5 rounded-xl bg-brand-green-50 px-3 py-2 text-sm font-medium text-brand-green-700">
                          <CheckCircle2 className="h-4 w-4" />
                          Bez nálezů
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {visit.findings.map((finding) => {
                            const grammarDetails =
                              finding.systemCheck === SystemCheckType.GRAMMAR
                                ? (finding.details as GrammarDetails | null)
                                : null;
                            // U překlepů je celé znění otázky už vidět výš (název sloupce), tam se neopakuje
                            const questionLines: string[] = grammarDetails?.context
                              ? []
                              : findingQuestionLines(finding, questionLabels);
                            const navigatorHref = wave.project.navigatorCode
                              ? buildNavigatorUrl(
                                  visit.inspectionId,
                                  wave.project.navigatorCode,
                                  findingQuestionCode(finding)
                                )
                              : null;

                            return (
                              <FindingRow
                                key={finding.id}
                                findingId={finding.id}
                                projectId={wave.projectId}
                                waveId={wave.id}
                                initialStatus={finding.status}
                                navigatorHref={navigatorHref}
                                reviewerInitials={reviewerInitials(finding.reviewedBy)}
                                reviewedByLabel={finding.reviewedBy?.name ?? finding.reviewedBy?.email ?? ""}
                              >
                                {grammarDetails?.context ? (
                                  <p className="text-sm text-slate-700">
                                    {grammarDetails.field && (
                                      <span className="font-medium">{grammarDetails.field}: </span>
                                    )}
                                    <GrammarContext
                                      context={grammarDetails.context}
                                      errorWord={grammarDetails.errorWord ?? ""}
                                    />
                                    {grammarDetails.reason && (
                                      <span className="ml-1 text-xs text-slate-400">({grammarDetails.reason})</span>
                                    )}
                                  </p>
                                ) : (
                                  <p className="text-sm text-slate-700">{finding.message}</p>
                                )}
                                {questionLines.map((line) => (
                                  <p key={line} className="mt-0.5 text-xs text-slate-400">
                                    {line}
                                  </p>
                                ))}
                                <div className="mt-1.5">
                                  <Badge tone={findingTypeTone(finding)} className="font-semibold">
                                    {findingTypeLabel(finding)}
                                  </Badge>
                                </div>
                              </FindingRow>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-6 py-4 text-sm">
                <span className="text-slate-500">
                  Stránka {safePage} z {totalPages} ({bucketed.length} MS)
                </span>
                <div className="flex gap-2">
                  {safePage > 1 && (
                    <Link
                      href={pageHref(safePage - 1)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-50"
                    >
                      ← Předchozí
                    </Link>
                  )}
                  {safePage < totalPages && (
                    <Link
                      href={pageHref(safePage + 1)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Další →
                    </Link>
                  )}
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
