import { prisma } from "@/lib/prisma";
import { checkRequired } from "./required";
import { checkAllowedValues } from "./allowedValues";
import { checkNumericRange } from "./numericRange";
import { checkConditionalRequired } from "./conditionalRequired";
import { checkProductAllowlist } from "./productAllowlist";
import { checkNumericThresholdConsistency } from "./numericThresholdConsistency";
import { checkCondition } from "./conditionCheck";
import { checkRealDateWindow, buildRealDateMessage } from "./realDateWindow";
import { checkTextForIssues } from "./grammarCheck";
import { isQuestionColumn } from "./matchQuestion";
import type { RuleChecker, ScenarioData } from "./types";
import { RuleType, FindingSeverity, FindingStatus, SystemCheckType, type Prisma, type Rule } from "@prisma/client";

import { buildBranchGateCheck, buildBranchGateMessage, checkBranchGate, type BranchGateCheck } from "./branchGate";

/** Seznam poboček bez gate z projektu, kam vlna patří (null = kontrola se nespouští). */
export async function loadBranchGateForWave(waveId: string): Promise<BranchGateCheck | null> {
  const wave = await prisma.wave.findUnique({
    where: { id: waveId },
    select: { project: { select: { noGateBranches: true, gateQuestionCode: true } } },
  });
  return buildBranchGateCheck(wave?.project);
}

const CHECKERS: Record<RuleType, RuleChecker> = {
  [RuleType.REQUIRED]: checkRequired,
  [RuleType.ALLOWED_VALUES]: checkAllowedValues,
  [RuleType.NUMERIC_RANGE]: checkNumericRange,
  [RuleType.CONDITIONAL_REQUIRED]: checkConditionalRequired,
  [RuleType.PRODUCT_ALLOWLIST]: checkProductAllowlist,
  [RuleType.NUMERIC_THRESHOLD_CONSISTENCY]: checkNumericThresholdConsistency,
  [RuleType.CONDITION]: checkCondition,
};

/** Jedna "zamýšlená" řádka do tabulky Finding — ještě neuložená (viz computeFindingsForVisit). */
export interface FindingDraft {
  visitId: string;
  ruleId?: string;
  systemCheck?: SystemCheckType;
  severity: FindingSeverity;
  message: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  details: any;
}

export type VisitForRules = {
  id: string;
  data: unknown;
  scenario: { data: unknown; rules: Rule[] };
};

/**
 * Spočítá VŠECHNY nálezy jedné návštěvy (ručně nastavená pravidla scénáře +
 * dvě automatické kontroly, co běží vždy) — čistá funkce beze čtení/zápisu
 * do databáze, aby šla použít jak pro kontrolu jedné návštěvy, tak hromadně
 * nad celou vlnou/scénářem beze zbytečných dotazů navíc (viz
 * runRulesForVisit/rerunRulesForWave/rerunRulesForScenario níže).
 */
export function computeFindingsForVisit(
  visit: VisitForRules,
  branchGate: BranchGateCheck | null = null,
): FindingDraft[] {
  const scenarioData = (visit.scenario.data as ScenarioData | null) ?? null;
  const visitData = visit.data as Record<string, unknown>;
  const drafts: FindingDraft[] = [];

  // Neúspěšná návštěva (chybí RealDate) — podle nastavení scénáře se vůbec
  // nekontroluje, žádná pravidla ani systémové kontroly (viz ScenarioData.skipIfNoRealDate).
  if (scenarioData?.skipIfNoRealDate) {
    const realDateRaw = visitData["RealDate"];
    const realDateMissing = realDateRaw === undefined || realDateRaw === null || String(realDateRaw).trim() === "";
    if (realDateMissing) return drafts;
  }

  // 1) ručně nastavená pravidla scénáře
  for (const rule of visit.scenario.rules) {
    const checker = CHECKERS[rule.type];
    const config = (rule.config as Record<string, unknown>) ?? {};
    // Jedno chybně nastavené pravidlo (neplatný regex, rozbitá podmínka…)
    // nesmí shodit kontrolu celé vlny ani import — přeskočí se a zaloguje.
    let results: ReturnType<RuleChecker>;
    try {
      results = checker({ visitData, ruleConfig: config });
    } catch (error) {
      console.error(`Pravidlo "${rule.name}" (${rule.id}) selhalo, přeskakuji ho:`, error);
      continue;
    }

    for (const result of results) {
      drafts.push({
        visitId: visit.id,
        ruleId: rule.id,
        severity: result.severity,
        message: result.message,
        details: result.details ?? {},
      });
    }
  }

  // 2) automatická kontrola data návštěvy (RealDate vs. Start/Konec terénu)
  const dateIssue = checkRealDateWindow(visitData, scenarioData);
  if (dateIssue) {
    drafts.push({
      visitId: visit.id,
      systemCheck: SystemCheckType.REAL_DATE_WINDOW,
      severity: FindingSeverity.MEDIUM,
      message: buildRealDateMessage(dateIssue, scenarioData),
      details: dateIssue,
    });
  }

  // 2b) pobočka bez vstupního gate, ale shopper gate hodnotí (seznam v nastavení projektu)
  const gateIssue = checkBranchGate(visitData, branchGate);
  if (gateIssue) {
    drafts.push({
      visitId: visit.id,
      systemCheck: SystemCheckType.BRANCH_GATE,
      severity: FindingSeverity.LOW,
      message: buildBranchGateMessage(gateIssue),
      details: gateIssue,
    });
  }

  // 3) automatická kontrola překlepů — jen ve skutečných odpovědích na otázky
  // (sloupce ve tvaru "KÓD: textace", např. "X20: ..."), ne v pomocných
  // sloupcích jako "Control:", "Email:", "Note_2:" nebo "RealDate".
  for (const [field, value] of Object.entries(visitData)) {
    if (typeof value !== "string") continue;
    if (!isQuestionColumn(field)) continue;
    const issue = checkTextForIssues(value);
    if (!issue) continue;

    drafts.push({
      visitId: visit.id,
      systemCheck: SystemCheckType.GRAMMAR,
      severity: FindingSeverity.MEDIUM,
      message: `Možný překlep v odpovědi "${field}" — ${issue.reason}`,
      details: { field, ...issue },
    });
  }

  return drafts;
}

/** Uloží nálezy najednou (`createMany`) — po dávkách, ať jedno hromadné
 * spuštění nad velkou vlnou neposílá do databáze jeden obří dotaz. */
export async function saveFindings(drafts: FindingDraft[]): Promise<void> {
  const CHUNK_SIZE = 500;
  for (let i = 0; i < drafts.length; i += CHUNK_SIZE) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await prisma.finding.createMany({ data: drafts.slice(i, i + CHUNK_SIZE) as any });
  }
}

/**
 * Spustí kontrolu jedné návštěvy: (1) ručně nastavená pravidla scénáře,
 * ke kterému návštěva patří (viz Visit.scenarioId — nastavuje se při
 * importu), a (2) dvě automatické kontroly, které běží VŽDY A VŠUDE
 * napříč celou appkou bez ohledu na nastavená pravidla — datum návštěvy
 * (RealDate vs. okno terénu scénáře) a možné překlepy v odpovědích.
 */
export async function runRulesForVisit(visitId: string) {
  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: { scenario: { include: { rules: { where: { isActive: true } } } } },
  });
  if (!visit) return;

  const drafts = computeFindingsForVisit(visit, await loadBranchGateForWave(visit.waveId));
  await saveFindings(drafts);
}

/** Stejný nález před a po přepočtu = stejná návštěva, pravidlo/systémová kontrola a text. */
function findingKey(f: {
  visitId: string;
  ruleId?: string | null;
  systemCheck?: SystemCheckType | null;
  message: string;
}) {
  return `${f.visitId}|${f.ruleId ?? `sys:${f.systemCheck ?? ""}`}|${f.message}`;
}

/**
 * Volnější klíč pro nálezy označené jako nerelevantní (IGNORED): stejná
 * návštěva a stejné pravidlo/systémová kontrola (u překlepů i stejné pole),
 * bez ohledu na text — po novém importu se v textu nálezu můžou změnit
 * vypsané hodnoty, ale nerelevantní nález má zůstat nerelevantní.
 */
function looseFindingKey(f: {
  visitId: string;
  ruleId?: string | null;
  systemCheck?: SystemCheckType | null;
  details?: unknown;
}) {
  const field = (f.details as { field?: unknown } | null | undefined)?.field;
  return `${f.visitId}|${f.ruleId ?? `sys:${f.systemCheck ?? ""}`}|${typeof field === "string" ? field : ""}`;
}

/**
 * Nahradí nálezy v daném rozsahu nově spočítanými — ale ruční práci
 * kontrolorů NEZAHODÍ: nález, který po přepočtu vyjde znovu stejně (viz
 * findingKey), si ponechá stav (vyřešeno/nerelevantní), kdo ho nastavil, kdy
 * a datum vzniku. Nerelevantní nález si stav ponechá, i když se mu změnil
 * text (viz looseFindingKey). Nové nálezy začínají jako OPEN, zmizelé se smažou.
 *
 * Celé to běží v jedné transakci (když výpočet nebo zápis spadne, zůstanou
 * původní nálezy) a se zámkem na vlnu, aby dva souběžné přepočty (dva lidé
 * uloží nastavení zároveň) nálezy nezdvojily.
 */
export async function replaceFindings(
  scope: { waveId: string; where: Prisma.FindingWhereInput },
  drafts: FindingDraft[],
) {
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`findings:${scope.waveId}`}))::text`;

      const existing = await tx.finding.findMany({
        where: scope.where,
        select: {
          visitId: true,
          ruleId: true,
          systemCheck: true,
          message: true,
          details: true,
          status: true,
          reviewedById: true,
          resolvedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      });
      const previousByKey = new Map<string, typeof existing>();
      for (const f of existing) {
        const key = findingKey(f);
        const list = previousByKey.get(key);
        if (list) list.push(f);
        else previousByKey.set(key, [f]);
      }

      // 1) přesná shoda (stejný text nálezu) — platí pro všechny stavy
      const matched = drafts.map((d) => previousByKey.get(findingKey(d))?.shift());
      // 2) nerelevantní nálezy, které přesnou shodu nenašly, podle volnějšího klíče
      const ignoredByLooseKey = new Map<string, typeof existing>();
      for (const list of Array.from(previousByKey.values())) {
        for (const f of list) {
          if (f.status !== FindingStatus.IGNORED) continue;
          const key = looseFindingKey(f);
          const bucket = ignoredByLooseKey.get(key);
          if (bucket) bucket.push(f);
          else ignoredByLooseKey.set(key, [f]);
        }
      }

      const data = drafts.map((d, i) => {
        const previous = matched[i] ?? ignoredByLooseKey.get(looseFindingKey(d))?.shift();
        if (!previous) return d;
        return {
          ...d,
          status: previous.status,
          reviewedById: previous.reviewedById,
          resolvedAt: previous.resolvedAt,
          createdAt: previous.createdAt,
        };
      });

      await tx.finding.deleteMany({ where: scope.where });
      const CHUNK_SIZE = 500;
      for (let i = 0; i < data.length; i += CHUNK_SIZE) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.finding.createMany({ data: data.slice(i, i + CHUNK_SIZE) as any });
      }
    },
    { maxWait: 20_000, timeout: 60_000 },
  );
}

/** Ručně spustí kontrolu znovu nad všemi návštěvami celé vlny (stav nálezů se zachová, viz replaceFindings). */
export async function rerunRulesForWave(waveId: string) {
  const visits = await prisma.visit.findMany({
    where: { waveId },
    include: { scenario: { include: { rules: { where: { isActive: true } } } } },
  });
  const branchGate = await loadBranchGateForWave(waveId);
  const drafts = visits.flatMap((visit) => computeFindingsForVisit(visit, branchGate));
  // Jen nálezy návštěv, které se teď opravdu přepočítaly — návštěvy, které
  // mezitím přidal souběžný import, si své čerstvé nálezy ponechají.
  await replaceFindings({ waveId, where: { visitId: { in: visits.map((v) => v.id) } } }, drafts);
}

/** Ručně spustí kontrolu znovu jen nad návštěvami jednoho scénáře. */
export async function rerunRulesForScenario(scenarioId: string) {
  const scenario = await prisma.scenario.findUnique({ where: { id: scenarioId }, select: { waveId: true } });
  if (!scenario) return;
  const visits = await prisma.visit.findMany({
    where: { scenarioId },
    include: { scenario: { include: { rules: { where: { isActive: true } } } } },
  });
  const branchGate = await loadBranchGateForWave(scenario.waveId);
  const drafts = visits.flatMap((visit) => computeFindingsForVisit(visit, branchGate));
  await replaceFindings({ waveId: scenario.waveId, where: { visitId: { in: visits.map((v) => v.id) } } }, drafts);
}
