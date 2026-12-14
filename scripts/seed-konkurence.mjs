// Založí v projektu MS Konkurence šablonu „Konkurence Akvizice“, její scénář
// ve vlně a pravidla ze scripts/konkurence-rules.mjs.
//
//   node scripts/seed-konkurence.mjs <název vlny>          — jen vypíše, co by udělal
//   node scripts/seed-konkurence.mjs <název vlny> --apply  — zapíše do databáze
//
// Projekt se hledá podle názvu (obsahuje „Konkurence“). Vlnu, šablonu
// i scénář založí, když chybí. Pravidla typu CONDITION scénáře nahradí
// aktuální verzí ze souboru (i s jejich nálezy); jiná pravidla nechá být.
// DATABASE_URL se bere z .env.local.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { SCENARIOS } from "./konkurence-rules.mjs";

const PROJECT_NAME_PART = "Konkurence";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = fs.readFileSync(path.join(root, ".env.local"), "utf8");
process.env.DATABASE_URL = env.match(/^DATABASE_URL="?([^"\r\n]*)"?/m)?.[1];

const [waveName, flag] = process.argv.slice(2);
const apply = flag === "--apply";
if (!waveName) {
  console.error("Použití: node scripts/seed-konkurence.mjs <název vlny> [--apply]");
  process.exit(1);
}

const prisma = new PrismaClient();

try {
  const projects = await prisma.project.findMany({
    where: { name: { contains: PROJECT_NAME_PART, mode: "insensitive" } },
  });
  if (projects.length !== 1) {
    throw new Error(
      `Projekt s „${PROJECT_NAME_PART}“ v názvu: nalezeno ${projects.length}` +
        (projects.length ? ` (${projects.map((p) => p.name).join(", ")})` : "") +
        " – musí být právě jeden."
    );
  }
  const [project] = projects;
  let wave = await prisma.wave.findFirst({ where: { projectId: project.id, name: waveName } });
  console.log(`Projekt: ${project.name} · vlna "${waveName}": ${wave ? "existuje" : "založí se"}${apply ? "" : " · NANEČISTO"}`);
  if (apply && !wave) wave = await prisma.wave.create({ data: { projectId: project.id, name: waveName } });

  for (const sc of SCENARIOS) {
    const template = await prisma.scenarioTemplate.findUnique({
      where: { projectId_name: { projectId: project.id, name: sc.template } },
    });
    const scenario =
      wave && template
        ? await prisma.scenario.findUnique({
            where: { waveId_scenarioTemplateId: { waveId: wave.id, scenarioTemplateId: template.id } },
            include: { rules: { select: { type: true } } },
          })
        : null;
    const conditionCount = scenario?.rules.filter((r) => r.type === "CONDITION").length ?? 0;
    console.log(`■ ${sc.template}: šablona ${template ? "existuje" : "založí se"}, scénář ${scenario ? "existuje" : "založí se"}, pravidel: smaže se ${conditionCount}, založí ${sc.rules.length}`);
    if (!apply) continue;

    const tpl = template ?? (await prisma.scenarioTemplate.create({ data: { projectId: project.id, name: sc.template } }));
    const scn = scenario ?? (await prisma.scenario.create({ data: { waveId: wave.id, scenarioTemplateId: tpl.id } }));
    await prisma.$transaction([
      prisma.rule.deleteMany({ where: { scenarioId: scn.id, type: "CONDITION" } }),
      prisma.rule.createMany({
        data: sc.rules.map((r) => ({
          scenarioId: scn.id,
          type: "CONDITION",
          name: `${r.code} — ${r.description}`,
          config: JSON.parse(JSON.stringify(r)),
        })),
      }),
    ]);
    console.log("  ✓ zapsáno");
  }
  if (!apply) console.log("\nPro zápis spusť znovu s --apply.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
