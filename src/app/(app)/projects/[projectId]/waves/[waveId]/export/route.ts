import { findMultipleSpaceSpots } from "@/lib/rules/grammarCheck";
import { formatDateTime } from "@/lib/formatDate";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { RULE_TYPE_LABELS, SYSTEM_CHECK_LABELS } from "@/lib/rules/labels";
import { SystemCheckType } from "@prisma/client";
import { buildVisitWhere, findingMatchesType } from "../visitFilters";
import { isVisitDataEmpty } from "@/lib/visits/emptyVisit";
import { FindingStatus } from "@prisma/client";
import { branchName } from "@/lib/visits/visitInfo";
import { buildQuestionLabels, questionText } from "@/lib/rules/questionLabels";

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Otevřeno",
  RESOLVED: "Vyřešeno",
  IGNORED: "Nerelevantní",
};

/**
 * Export nálezů vlny do Excelu (.xlsx) — jeden řádek = jeden nález, jde
 * stáhnout se stejnými filtry (scénář/typ chyby/hledání), jaké má aktuálně
 * nastavené stránka vlny.
 */
export async function GET(request: NextRequest, context: { params: { projectId: string; waveId: string } }) {
  const user = await getCurrentUser();
  if (!user) {
    return new NextResponse("Nepřihlášeno", { status: 401 });
  }

  const projectId = context.params.projectId;
  const waveId = context.params.waveId;

  const wave = await prisma.wave.findUnique({
    where: { id: waveId },
    select: { id: true, name: true, projectId: true, project: { select: { name: true } } },
  });
  if (!wave || wave.projectId !== projectId) {
    return new NextResponse("Vlna nenalezena", { status: 404 });
  }

  const url = new URL(request.url);
  const findingTypeParam = url.searchParams.get("findingType") || undefined;
  const statusParam = url.searchParams.get("status") || "all";
  const visitWhere = buildVisitWhere(wave.id, {
    scenario: url.searchParams.get("scenario") || undefined,
    q: url.searchParams.get("q") || undefined,
    findingType: findingTypeParam,
  });

  const allVisits = await prisma.visit.findMany({
    where: visitWhere,
    orderBy: { inspectionId: "asc" },
    include: {
      scenario: { include: { scenarioTemplate: true } },
      findings: { include: { rule: true, reviewedBy: true }, orderBy: { createdAt: "asc" } },
    },
  });

  // Stejné rozdělení jako na stránce vlny (filtr "Stav"): s chybou / bez chyby / bez odpovědí.
  const visits = allVisits
    .filter((visit) => {
      if (statusParam === "all") return true;
      const empty = isVisitDataEmpty(visit.data as Record<string, unknown>);
      const hasOpen = visit.findings.some((f) => f.status === FindingStatus.OPEN);
      if (statusParam === "empty") return empty;
      if (statusParam === "error") return !empty && hasOpen;
      if (statusParam === "clean") return !empty && !hasOpen;
      return true;
    })
    // ID kontroly bývá číselné — řadit podle hodnoty ("99" před "100"), jinak jako text.
    .sort((a, b) => {
      const na = Number(a.inspectionId);
      const nb = Number(b.inspectionId);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return a.inspectionId.localeCompare(b.inspectionId, "cs");
    });

  const rows: Array<Record<string, string>> = [];

  for (const visit of visits) {
    const visitData = visit.data as Record<string, unknown>;
    const questionLabels = buildQuestionLabels(visitData);
    const branch = branchName(visitData);
    for (const finding of visit.findings) {
      if (!findingMatchesType(finding, findingTypeParam)) continue;
      let questionCode = "";
      let errorSpot = "";
      if (finding.rule) {
        const cfg = finding.rule.config as { questionCode?: string } | null;
        questionCode = (cfg && cfg.questionCode) || "";
      } else if (finding.systemCheck === SystemCheckType.GRAMMAR) {
        const det = finding.details as { field?: string; context?: string; errorWord?: string } | null;
        const field = (det && det.field) || "";
        questionCode = field.split(":")[0].trim();
        // kde v textu chyba je — u vícenásobných mezer všechna místa, mezery jako "·"
        const spots = findMultipleSpaceSpots((det && det.context) || "");
        errorSpot = spots.length > 0
          ? spots.map((s) => s.snippet.replace(/ /g, "·")).join(" | ")
          : ((det && det.errorWord) || "").trim();
      }

      let typeLabel = "Systémová kontrola";
      if (finding.rule) {
        typeLabel = RULE_TYPE_LABELS[finding.rule.type];
      } else if (finding.systemCheck) {
        typeLabel = SYSTEM_CHECK_LABELS[finding.systemCheck] || "Systémová kontrola";
      }

      const reviewedByName = finding.reviewedBy ? finding.reviewedBy.name || finding.reviewedBy.email || "" : "";

      const row: Record<string, string> = {};
      row["ID kontroly"] = visit.inspectionId;
      row["Pobocka"] = branch;
      row["Scenar"] = visit.scenario.scenarioTemplate.name;
      row["Kod otazky"] = questionCode;
      row["Nazev otazky"] = questionText(questionLabels, questionCode) ?? "";
      row["Typ nalezu"] = typeLabel;
      row["Zprava"] = finding.message;
      row["Misto chyby"] = errorSpot;
      row["Zavaznost"] = finding.severity;
      row["Stav"] = STATUS_LABELS[finding.status] || finding.status;
      row["Naposledy vyhodnotil"] = reviewedByName;
      row["Vytvoreno"] = formatDateTime(finding.createdAt);
      rows.push(row);
    }
  }

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Nalezy");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

  const fileNameAscii = (wave.project.name + " - " + wave.name + " - nalezy.xlsx")
    .normalize("NFD")
    .replace(new RegExp("[\\u0300-\\u036f]", "g"), "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=\"" + fileNameAscii + "\"",
    },
  });
}
