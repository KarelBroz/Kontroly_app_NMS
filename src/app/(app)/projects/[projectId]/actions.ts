"use server";

import { requireUser } from "@/lib/auth/session";
import { parseExtraNavigatorCodes } from "@/lib/navigator";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isValidProjectCode } from "@/lib/projectCode";
import { isValidLogoFile, fileToLogoDataUrl } from "@/lib/logo";
import { leadingBranchNumber, parseBranchList } from "@/lib/rules/branchGate";
import { rerunRulesForWave } from "@/lib/rules/runRules";

export async function createWave(projectId: string, formData: FormData) {
  await requireUser();
  const name = String(formData.get("name") || "").trim();
  const yearRaw = String(formData.get("year") || "").trim();
  const months = formData
    .getAll("months")
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 12)
    .sort((a, b) => a - b);

  if (!name) {
    redirect(`/projects/${projectId}?error=${encodeURIComponent("Vyplňte název vlny.")}`);
  }

  const year = yearRaw ? Number(yearRaw) : null;
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) {
    redirect(`/projects/${projectId}?error=${encodeURIComponent("Rok vlny není platný.")}`);
  }

  const wave = await prisma.wave.create({ data: { projectId, name, year, months } });

  revalidatePath(`/projects/${projectId}`);
  // Po založení vlny je potřeba nejdřív nastavit scénář(e) - bez něj nejde nic importovat.
  redirect(`/projects/${projectId}/waves/${wave.id}/settings?saved=1`);
}

/**
 * Smaže vlnu i se vším, co pod ní je (scénáře a jejich pravidla, importy,
 * návštěvy a nálezy). Návštěvy a importy se mažou napřed výslovně — na
 * scénář odkazují bez kaskády, takže samotné smazání vlny by na nich
 * mohlo spadnout. Potvrzení dělá tlačítko na kartě vlny (window.confirm).
 */
export async function deleteWave(projectId: string, waveId: string, _formData: FormData) {
  await requireUser();
  const wave = await prisma.wave.findUnique({ where: { id: waveId }, select: { projectId: true, name: true } });
  if (!wave || wave.projectId !== projectId) {
    redirect(`/projects/${projectId}?error=${encodeURIComponent("Vlna nenalezena.")}`);
  }

  await prisma.$transaction([
    prisma.visit.deleteMany({ where: { waveId } }),
    prisma.importBatch.deleteMany({ where: { waveId } }),
    prisma.wave.delete({ where: { id: waveId } }),
  ]);

  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/");
  redirect(`/projects/${projectId}?saved=${encodeURIComponent(`Vlna „${wave.name}“ smazána`)}`);
}

export async function updateProject(projectId: string, formData: FormData) {
  await requireUser();
  const settingsPath = `/projects/${projectId}/settings`;

  const name = String(formData.get("name") || "").trim();
  const client = String(formData.get("client") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const code = String(formData.get("code") || "")
    .trim()
    .toUpperCase();
  const navigatorCode = String(formData.get("navigatorCode") || "").trim();
  const extraNavigator = parseExtraNavigatorCodes(String(formData.get("navigatorCodesExtra") || ""), navigatorCode);
  const projectManager = String(formData.get("projectManager") || "").trim();
  const accountManager = String(formData.get("accountManager") || "").trim();
  const logoFile = formData.get("logo");

  if (!name || !client || !code || !projectManager || !accountManager) {
    redirect(
      `${settingsPath}?error=${encodeURIComponent(
        "Vyplňte název projektu, klienta, kód projektu, projektového manažera a account manažera."
      )}`
    );
  }

  if (extraNavigator.error !== undefined) {
    redirect(`${settingsPath}?error=${encodeURIComponent(extraNavigator.error)}`);
  }

  if (!isValidProjectCode(code)) {
    redirect(
      `${settingsPath}?error=${encodeURIComponent("Kód projektu musí být ve formátu CZ26222 (písmena + rok + číslo).")}`
    );
  }

  // undefined = pole se v update datech vůbec nepošle -> stávající logo zůstane beze změny
  let logoUrl: string | undefined = undefined;
  if (logoFile instanceof File && logoFile.size > 0) {
    if (!isValidLogoFile(logoFile)) {
      redirect(`${settingsPath}?error=${encodeURIComponent("Logo musí být obrázek (max. 2 MB).")}`);
    }
    logoUrl = await fileToLogoDataUrl(logoFile);
  }

  try {
    await prisma.project.update({
      where: { id: projectId },
      data: {
        name,
        client,
        description: description || null,
        code,
        navigatorCode: navigatorCode || null,
        navigatorCodesExtra: extraNavigator.codes ?? [],
        projectManager,
        accountManager,
        ...(logoUrl !== undefined ? { logoUrl } : {}),
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect(`${settingsPath}?error=${encodeURIComponent("Tento kód projektu už existuje u jiného projektu.")}`);
    }
    throw error;
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(settingsPath);
  revalidatePath("/projects");
  revalidatePath("/");
  redirect(`${settingsPath}?saved=1`);
}

export async function createScenarioTemplate(projectId: string, formData: FormData) {
  await requireUser();
  const name = String(formData.get("templateName") || "").trim();

  if (!name) {
    redirect(`/projects/${projectId}?error=${encodeURIComponent("Vyplňte název šablony scénáře.")}`);
  }

  try {
    await prisma.scenarioTemplate.create({ data: { projectId, name } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect(
        `/projects/${projectId}?error=${encodeURIComponent("Šablona s tímto názvem už v projektu existuje.")}`
      );
    }
    throw error;
  }

  revalidatePath(`/projects/${projectId}`);
  redirect(`/projects/${projectId}?saved=${encodeURIComponent("Šablona přidána")}`);
}

/**
 * Seznam poboček bez vstupního gate + kód otázky na gate (MS Lidl). Po uložení
 * se přepočítají nálezy všech vln projektu, ať se změna seznamu projeví hned
 * (stav už vyřešených nálezů se zachová, viz replaceFindings).
 */
export async function updateBranchGate(projectId: string, formData: FormData) {
  await requireUser();
  const settingsPath = `/projects/${projectId}/settings`;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, waves: { select: { id: true } } },
  });
  if (!project) redirect("/projects");

  const { lines, invalid } = parseBranchList(String(formData.get("noGateBranches") || ""));
  const questionCode = String(formData.get("gateQuestionCode") || "")
    .trim()
    .replace(/:$/, "");

  if (invalid.length > 0) {
    redirect(
      `${settingsPath}?error=${encodeURIComponent(
        `Každý řádek seznamu musí začínat číslem pobočky. Nesedí: ${invalid.slice(0, 3).join(" | ")}`,
      )}#gate`,
    );
  }
  if (lines.length > 0 && !questionCode) {
    redirect(`${settingsPath}?error=${encodeURIComponent("Vyplň kód otázky na gate (např. O04).")}#gate`);
  }

  // stejné číslo pobočky dvakrát -> nechat jen první řádek
  const seen = new Set<string>();
  const unique = lines.filter((line) => {
    const n = leadingBranchNumber(line)!;
    if (seen.has(n)) return false;
    seen.add(n);
    return true;
  });

  await prisma.project.update({
    where: { id: projectId },
    data: { noGateBranches: unique, gateQuestionCode: questionCode || null },
  });
  for (const wave of project.waves) await rerunRulesForWave(wave.id);

  revalidatePath(`/projects/${projectId}`, "layout");
  redirect(
    `${settingsPath}?saved=${encodeURIComponent(`Pobočky bez gate uloženy (${unique.length}), kontrola vln přepočítána`)}`,
  );
}
