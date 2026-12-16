import { findAnswerByQuestionCode, stripAnswerOptionPrefix } from "./matchQuestion";
import { branchName } from "@/lib/visits/visitInfo";
import { fold } from "./conditionCheck";

/**
 * Pobočky bez vstupního gate (MS Lidl) — seznam je v nastavení projektu
 * (Project.noGateBranches, jeden řádek = jedna pobočka, začíná číslem,
 * např. "100 Lidl, Jindřichův Hradec"). Když shopper u takové pobočky
 * otázku na gate (Project.gateQuestionCode, u Lidlu "O04") přesto hodnotí,
 * vznikne nález — buď pobočka gate mezitím má (pak ji ze seznamu odebrat),
 * nebo je odpověď chybná.
 */
export interface BranchGateCheck {
  branches: Set<string>;
  questionCode: string;
}

/** Číslo pobočky na začátku řádku seznamu / sloupce "Name" ("342 - Lidl, …" -> "342"). */
export function leadingBranchNumber(text: string): string | null {
  const match = text.trim().match(/^(\d+)/);
  return match ? String(Number(match[1])) : null;
}

/** Rozdělí vložený seznam na řádky; řádky bez čísla pobočky na začátku vrátí zvlášť. */
export function parseBranchList(raw: string): { lines: string[]; invalid: string[] } {
  const lines: string[] = [];
  const invalid: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.replace(/\t+/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    if (leadingBranchNumber(clean) === null) invalid.push(clean);
    else lines.push(clean);
  }
  return { lines, invalid };
}

export function buildBranchGateCheck(
  project: { noGateBranches: string[]; gateQuestionCode: string | null } | null | undefined,
): BranchGateCheck | null {
  const questionCode = project?.gateQuestionCode?.trim();
  if (!project || !questionCode || project.noGateBranches.length === 0) return null;
  const branches = new Set(project.noGateBranches.map(leadingBranchNumber).filter((n): n is string => n !== null));
  return branches.size > 0 ? { branches, questionCode } : null;
}

export interface BranchGateIssue {
  branch: string;
  questionCode: string;
  value: string;
}

/** Hodnocení gate u pobočky, která ho podle seznamu nemá. "Nehodnoceno", "-" a prázdná odpověď jsou v pořádku. */
export function checkBranchGate(
  visitData: Record<string, unknown>,
  check: BranchGateCheck | null,
): BranchGateIssue | null {
  if (!check) return null;
  const branch = leadingBranchNumber(branchName(visitData));
  if (!branch || !check.branches.has(branch)) return null;

  const raw = findAnswerByQuestionCode(visitData, check.questionCode);
  if (raw === undefined || raw === null) return null;
  const value = stripAnswerOptionPrefix(String(raw).trim());
  const folded = fold(value);
  if (!value || /^[-–—]$/.test(value) || folded.startsWith("nehodnoceno") || folded === "n/a") return null;

  return { branch, questionCode: check.questionCode, value };
}

export function buildBranchGateMessage(issue: BranchGateIssue): string {
  return `Pobočka ${issue.branch} podle seznamu nemá vstupní gate, ale shopper ho v otázce ${issue.questionCode} hodnotí („${issue.value}“). Zkontroluj stav: buď pobočka gate má (pak ji odeber ze seznamu v nastavení projektu), nebo je odpověď chybná.`;
}
