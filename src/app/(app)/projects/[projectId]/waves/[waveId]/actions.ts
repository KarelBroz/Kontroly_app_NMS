"use server";

import { requireUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { Prisma, RuleType, FindingStatus } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { importVisitsFromFile } from "@/lib/import/importVisits";
import { PersonalDataInFileError } from "@/lib/anonymize/anonymize";
import { rerunRulesForWave, rerunRulesForScenario } from "@/lib/rules/runRules";
import { RULE_TYPE_LABELS } from "@/lib/rules/labels";
import { fixMojibakeFileName } from "@/lib/fixMojibakeFileName";
import { plural } from "@/lib/plural";

function wavePath(projectId: string, waveId: string) {
  return `/projects/${projectId}/waves/${waveId}`;
}

function settingsPath(projectId: string, waveId: string) {
  return `/projects/${projectId}/waves/${waveId}/settings`;
}

function errorRedirect(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

/**
 * ID z URL/formuláře (.bind na klientovi) jde podvrhnout nebo může být
 * z neaktuální záložky — každá akce si proto ověří, že vlna patří
 * projektu a scénář/pravidlo vlně, než na ně sáhne.
 */
async function requireWaveInProject(projectId: string, waveId: string) {
  const wave = await prisma.wave.findFirst({ where: { id: waveId, projectId }, select: { id: true } });
  if (!wave) errorRedirect(`/projects/${projectId}`, "Vlna nenalezena — možná ji mezitím někdo smazal.");
}

async function requireScenarioInWave(projectId: string, waveId: string, scenarioId: string) {
  const scenario = await prisma.scenario.findFirst({
    where: { id: scenarioId, waveId, wave: { projectId } },
    select: { id: true },
  });
  if (!scenario) errorRedirect(settingsPath(projectId, waveId), "Scénář nenalezen — obnov prosím stránku.");
}

// ---------- Hlavní stránka vlny: import dat a nálezy ----------

export async function importWaveFile(projectId: string, waveId: string, formData: FormData) {
  const user = await requireUser();
  const scenarioId = String(formData.get("scenarioId") || "").trim();
  const file = formData.get("file");

  if (!scenarioId) {
    redirect(
      `${wavePath(projectId, waveId)}?error=${encodeURIComponent("Vyber scénář, ke kterému import patří.")}`
    );
  }

  if (!(file instanceof File) || file.size === 0) {
    redirect(`${wavePath(projectId, waveId)}?error=${encodeURIComponent("Vyber soubor (.xlsx nebo .csv).")}`);
  }

  // Interní pravidlo NMS: do appky nesmí přijít žádný osobní údaj shoppera —
  // nahrávající to musí výslovně potvrdit (zaškrtávátko u formuláře).
  if (formData.get("noPersonalData") !== "yes") {
    redirect(
      `${wavePath(projectId, waveId)}?error=${encodeURIComponent(
        "Potvrď prosím, že soubor neobsahuje žádné osobní údaje shopperů ani kontrolorek."
      )}`
    );
  }

  // Scénář musí patřit téhle vlně (zastaralý formulář v jiné záložce apod.).
  const scenario = await prisma.scenario.findFirst({
    where: { id: scenarioId, waveId, wave: { projectId } },
    select: { id: true },
  });
  if (!scenario) {
    redirect(
      `${wavePath(projectId, waveId)}?error=${encodeURIComponent("Vybraný scénář v téhle vlně neexistuje, obnov stránku.")}`
    );
  }

  const arrayBuffer = await (file as File).arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  let result;
  try {
    result = await importVisitsFromFile({
      waveId,
      scenarioId,
      fileName: fixMojibakeFileName((file as File).name),
      buffer,
      uploadedById: user.id,
    });
  } catch (err) {
    if (err instanceof PersonalDataInFileError) {
      // soubor s osobními údaji — odmítnuto, nic se neuložilo
      const blocked = err.filled.map((f) => `${f.column} (${f.rows} ř.)`).join(", ");
      redirect(`${wavePath(projectId, waveId)}?piiBlocked=${encodeURIComponent(blocked)}`);
    }
    console.error("importWaveFile failed", err);
    const message = err instanceof Error && err.message ? err.message : "neznámá chyba";
    redirect(
      `${wavePath(projectId, waveId)}?error=${encodeURIComponent(`Import se nepodařil: ${message}`)}`
    );
  }

  revalidatePath(wavePath(projectId, waveId));
  const piiParam =
    result.removedPersonalColumns.length > 0
      ? `&pii=${encodeURIComponent(result.removedPersonalColumns.join(", "))}`
      : "";
  redirect(
    `${wavePath(projectId, waveId)}?imported=${result.rowsNew}-${result.rowsSkipped}-${result.rowsRechecked}${piiParam}`
  );
}

/**
 * Smaže celý import (a s ním i všechny návštěvy, které tenhle konkrétní
 * soubor naposledy přinesl/změnil — Visit.lastImportBatchId) — ochrana
 * proti omylem nahranému špatnému souboru. Návštěvy, které mezitím
 * přepsal NOVĚJŠÍ import, zůstanou beze změny (nejsou to už "data téhle
 * dávky").
 */
export async function deleteImportBatch(projectId: string, waveId: string, batchId: string, _formData: FormData) {
  await requireUser();
  await requireWaveInProject(projectId, waveId);
  // deleteMany (ne delete) — dvojklik nebo už smazaný import nesmí skončit chybovou stránkou;
  // obojí v jedné transakci, ať nezůstanou smazané návštěvy u nesmazaného importu.
  await prisma.$transaction([
    prisma.visit.deleteMany({ where: { lastImportBatchId: batchId, waveId } }),
    prisma.importBatch.deleteMany({ where: { id: batchId, waveId } }),
  ]);
  revalidatePath(wavePath(projectId, waveId));
  redirect(`${wavePath(projectId, waveId)}?saved=${encodeURIComponent("Import smazán")}`);
}

export async function rerunWave(projectId: string, waveId: string) {
  await requireUser();
  await requireWaveInProject(projectId, waveId);
  await rerunRulesForWave(waveId);
  revalidatePath(wavePath(projectId, waveId));
  redirect(`${wavePath(projectId, waveId)}?saved=${encodeURIComponent("Zkontrolováno")}`);
}

/**
 * Volá se přímo z klienta (FindingRow.tsx), NE přes <form> — proto tu
 * záměrně není redirect() (ten by i tak vynutil navigaci). Stránka vlny se
 * po kliknutí NEPŘEKRESLÍ hned (viz FindingRow — optimistické UI) —
 * záměrně tu proto NENÍ ani revalidatePath(): u Next.js Server Actions
 * volaných přímo (ne přes <form action>) totiž i tak spustí automatický
 * refresh AKTUÁLNÍ stránky hned po dokončení, což by seznam přeskládalo
 * okamžitě (přesně to, co optimistické UI má obejít). Stránka vlny čte
 * data vždy živě z databáze (žádný fetch()/unstable_cache), takže se
 * správně přeskládá samo při dalším skutečném načtení (F5, návrat na
 * stránku přes odkaz) — bez nutnosti tady cache ručně invalidovat.
 */
export async function updateFindingStatus(
  projectId: string,
  waveId: string,
  findingId: string,
  status: FindingStatus
): Promise<{ ok: boolean }> {
  const user = await requireUser();
  if (!Object.values(FindingStatus).includes(status)) return { ok: false };
  // updateMany s podmínkou na vlnu: nález z jiné vlny nejde přepnout a nález,
  // který mezitím zmizel (nový import / "Zkontrolovat znovu" nálezy přepočítá
  // a mění jejich ID), vrátí ok: false místo pádu — FindingRow pak řekne,
  // ať uživatel obnoví stránku.
  const result = await prisma.finding.updateMany({
    where: { id: findingId, visit: { waveId, wave: { projectId } } },
    data: {
      status,
      resolvedAt: status === FindingStatus.OPEN ? null : new Date(),
      reviewedById: user.id,
    },
  });
  return { ok: result.count > 0 };
}

// ---------- Nastavení vlny: základní údaje ----------

export async function updateWaveInfo(projectId: string, waveId: string, formData: FormData) {
  await requireUser();
  const name = String(formData.get("name") || "").trim();
  const yearRaw = String(formData.get("year") || "").trim();
  const months = formData
    .getAll("months")
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= 12)
    .sort((a, b) => a - b);

  if (!name) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Vyplňte název vlny.")}`);
  }

  const year = yearRaw ? Number(yearRaw) : null;
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Rok vlny není platný.")}`);
  }
  await requireWaveInProject(projectId, waveId);

  await prisma.wave.update({ where: { id: waveId }, data: { name, year, months } });

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(wavePath(projectId, waveId));
  revalidatePath(`/projects/${projectId}`);
  redirect(`${settingsPath(projectId, waveId)}?saved=1`);
}

// ---------- Nastavení vlny: scénáře ----------

async function copyRulesToScenario(sourceScenarioId: string, targetScenarioId: string) {
  const sourceRules = await prisma.rule.findMany({ where: { scenarioId: sourceScenarioId } });
  if (sourceRules.length === 0) return;

  await prisma.rule.createMany({
    data: sourceRules.map((rule) => ({
      scenarioId: targetScenarioId,
      type: rule.type,
      name: rule.name,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config: rule.config as any,
      isActive: rule.isActive,
    })),
  });
}

/** Scénář, ze kterého se kopírují pravidla, musí být ze stejného projektu. */
async function requireCopySourceInProject(projectId: string, waveId: string, copyFromScenarioId: string) {
  if (!copyFromScenarioId) return;
  const source = await prisma.scenario.findFirst({
    where: { id: copyFromScenarioId, wave: { projectId } },
    select: { id: true },
  });
  if (!source) errorRedirect(settingsPath(projectId, waveId), "Scénář ke zkopírování pravidel nenalezen, obnov stránku.");
}

export async function addScenario(projectId: string, waveId: string, formData: FormData) {
  await requireUser();
  const scenarioTemplateId = String(formData.get("scenarioTemplateId") || "").trim();
  const copyFromScenarioId = String(formData.get("copyFromScenarioId") || "").trim();

  if (!scenarioTemplateId) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Vyber šablonu scénáře.")}`);
  }
  await requireWaveInProject(projectId, waveId);
  const template = await prisma.scenarioTemplate.findFirst({
    where: { id: scenarioTemplateId, projectId },
    select: { id: true },
  });
  if (!template) errorRedirect(settingsPath(projectId, waveId), "Šablona v tomhle projektu neexistuje, obnov stránku.");
  await requireCopySourceInProject(projectId, waveId, copyFromScenarioId);

  let scenario;
  try {
    scenario = await prisma.scenario.create({ data: { waveId, scenarioTemplateId } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect(
        `${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Tenhle scénář už je ve vlně přidaný.")}`
      );
    }
    throw error;
  }

  if (copyFromScenarioId) {
    await copyRulesToScenario(copyFromScenarioId, scenario.id);
  }

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(`/projects/${projectId}`);
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent("Scénář přidán")}`);
}

export async function createTemplateAndAddScenario(projectId: string, waveId: string, formData: FormData) {
  await requireUser();
  const templateName = String(formData.get("templateName") || "").trim();
  const copyFromScenarioId = String(formData.get("copyFromScenarioId") || "").trim();

  if (!templateName) {
    redirect(
      `${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Vyplňte název nové šablony scénáře.")}`
    );
  }
  await requireWaveInProject(projectId, waveId);
  await requireCopySourceInProject(projectId, waveId, copyFromScenarioId);

  let template;
  try {
    template = await prisma.scenarioTemplate.create({ data: { projectId, name: templateName } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      redirect(
        `${settingsPath(projectId, waveId)}?error=${encodeURIComponent(
          "Šablona s tímto názvem už v projektu existuje."
        )}`
      );
    }
    throw error;
  }

  const scenario = await prisma.scenario.create({ data: { waveId, scenarioTemplateId: template.id } });

  if (copyFromScenarioId) {
    await copyRulesToScenario(copyFromScenarioId, scenario.id);
  }

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(`/projects/${projectId}`);
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent("Scénář přidán")}`);
}

/**
 * Uloží okno terénu SCÉNÁŘE a zároveň aktivitu všech jeho existujících
 * pravidel (checkboxy "Aktivní" v UI) v jednom submitu — ať se nemusí
 * ukládat každá drobná změna zvlášť. Přidání nového pravidla / smazání
 * existujícího jde přes formAction stejného formuláře na jiné akce
 * (createRule / deleteRule), viz WaveSettingsPage.
 */
export async function updateScenarioSettings(
  projectId: string,
  waveId: string,
  scenarioId: string,
  formData: FormData
) {
  await requireUser();
  await requireScenarioInWave(projectId, waveId, scenarioId);
  const settings = settingsPath(projectId, waveId);
  // Jen den ("YYYY-MM-DD") — čas se nezadává, den se bere jako celých 24 hodin.
  const windowStart = String(formData.get("windowStart") || "").trim().slice(0, 10);
  const windowEnd = String(formData.get("windowEnd") || "").trim().slice(0, 10);
  if (windowStart && windowEnd && windowStart > windowEnd) {
    errorRedirect(settings, "Start terénu je až po jeho konci — oprav prosím data.");
  }

  // Opakující se týdenní rozvrh (mimo špička / špička apod.) — den 1-7
  // (po-ne), zaškrtnutý přes weeklyDay_<den>, s hodinovým rozmezím
  // weeklyStart_<den>/weeklyEnd_<den>. Nezaškrtnuté dny (např. neděle)
  // se do rozvrhu vůbec nedostanou — návštěva v ten den tak vždy spadne
  // mimo okno, viz checkRealDateWindow.
  const weeklyWindows: { day: number; startHour: number; endHour: number }[] = [];
  const DAY_NAMES = ["", "pondělí", "úterý", "středu", "čtvrtek", "pátek", "sobotu", "neděli"];
  for (let day = 1; day <= 7; day++) {
    if (!formData.has(`weeklyDay_${day}`)) continue;
    const startRaw = String(formData.get(`weeklyStart_${day}`) ?? "").trim().replace(",", ".");
    const endRaw = String(formData.get(`weeklyEnd_${day}`) ?? "").trim().replace(",", ".");
    const startHour = Number(startRaw);
    const endHour = Number(endRaw);
    // Zaškrtnutý den bez hodin dřív potichu zmizel (Number("") = 0) a všechny
    // návštěvy z toho dne pak vyšly jako mimo okno — teď se to ohlásí.
    if (
      !startRaw ||
      !endRaw ||
      !Number.isFinite(startHour) ||
      !Number.isFinite(endHour) ||
      startHour < 0 ||
      endHour > 24 ||
      endHour <= startHour
    ) {
      errorRedirect(
        settings,
        `Týdenní rozvrh: u zaškrtnutého dne (${DAY_NAMES[day]}) vyplň hodiny od–do v rozmezí 0–24, „do“ musí být víc než „od“.`
      );
    }
    weeklyWindows.push({ day, startHour, endHour });
  }

  const skipIfNoRealDate = formData.has("skipIfNoRealDate");

  await prisma.scenario.update({
    where: { id: scenarioId },
    data: {
      data: {
        windowStart: windowStart || undefined,
        windowEnd: windowEnd || undefined,
        weeklyWindows: weeklyWindows.length > 0 ? weeklyWindows : undefined,
        skipIfNoRealDate: skipIfNoRealDate || undefined,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
    },
  });

  // Jen pravidla, která formulář opravdu zobrazil (skrytá pole ruleIds) —
  // pravidlo přidané mezitím v jiné záložce nebo skriptem se jinak tiše vypnulo.
  const shownRuleIds = formData.getAll("ruleIds").map(String);
  if (shownRuleIds.length > 0) {
    const activeIds = shownRuleIds.filter((id) => formData.has(`active_${id}`));
    await prisma.$transaction([
      prisma.rule.updateMany({ where: { scenarioId, id: { in: activeIds } }, data: { isActive: true } }),
      prisma.rule.updateMany({
        where: { scenarioId, id: { in: shownRuleIds.filter((id) => !activeIds.includes(id)) } },
        data: { isActive: false },
      }),
    ]);
  }

  // okno terénu i (de)aktivace pravidel ovlivňuje kontrolu už naimportovaných návštěv
  await rerunRulesForScenario(scenarioId);

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(wavePath(projectId, waveId));
  redirect(`${settingsPath(projectId, waveId)}?saved=1`);
}

export async function removeScenario(projectId: string, waveId: string, scenarioId: string) {
  await requireUser();
  await requireScenarioInWave(projectId, waveId, scenarioId);
  const [visitCount, batchCount] = await Promise.all([
    prisma.visit.count({ where: { scenarioId } }),
    prisma.importBatch.count({ where: { scenarioId } }),
  ]);
  if (visitCount > 0) {
    redirect(
      `${settingsPath(projectId, waveId)}?error=${encodeURIComponent(
        "Tenhle scénář nejde smazat, mají k němu naimportované návštěvy."
      )}`
    );
  }

  if (batchCount > 0) {
    // Import do scénáře proběhl (třeba se všemi řádky přeskočenými) — záznam
    // o importu na scénář odkazuje, takže by smazání skončilo chybou databáze.
    redirect(
      `${settingsPath(projectId, waveId)}?error=${encodeURIComponent(
        "Tenhle scénář nejde smazat, jsou k němu záznamy o importech."
      )}`
    );
  }

  await prisma.scenario.deleteMany({ where: { id: scenarioId, waveId } });
  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(`/projects/${projectId}`);
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent("Scénář smazán")}`);
}

// ---------- Nastavení vlny: pravidla (per scénář) ----------

/**
 * Sestaví config pro dané RuleType z jednoho textového pole "hodnota" —
 * formát pole se liší podle typu (viz dynamická nápověda v RuleTypeField):
 * - ALLOWED_VALUES / PRODUCT_ALLOWLIST: "hodnota1, hodnota2, ..."
 * - NUMERIC_RANGE: "min-max", např. "0-180"
 * - CONDITIONAL_REQUIRED: "hodnota -> KÓD_DOPLŇUJÍCÍ_OTÁZKY" (≠), "=hodnota -> KÓD" (=),
 *   nebo "~hodnota -> KÓD" (obsahuje) — např. "Ano -> SCO1t", "=Jiné_ -> SCO1j"
 * Sdílené mezi createRule (jedno pravidlo přes formulář) a bulkCreateRules
 * (víc pravidel najednou přes vložený seznam řádků).
 */
/**
 * Typy, které jde zadat ručně (formulář / hromadné přidání). CONDITION se
 * zakládá jen skriptem (potřebuje JSON s podmínkami) — ručně by vzniklo
 * pravidlo bez podmínky, které by nikdy nic nenašlo.
 */
function isManualRuleType(typeRaw: string): boolean {
  return Object.values(RuleType).includes(typeRaw as RuleType) && typeRaw !== RuleType.CONDITION;
}

function buildRuleConfig(
  type: RuleType,
  questionCode: string,
  valueRaw: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): { config: Record<string, any>; error: string | null } {
  const config: Record<string, unknown> = { questionCode };

  if (type === RuleType.ALLOWED_VALUES || type === RuleType.PRODUCT_ALLOWLIST) {
    const values = valueRaw
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) {
      const label = type === RuleType.ALLOWED_VALUES ? "Povolené hodnoty" : "Povolený seznam artiklů";
      return { config, error: `U typu "${label}" zadej alespoň jednu hodnotu (odděl čárkou).` };
    }
    if (type === RuleType.ALLOWED_VALUES) config.allowedValues = values;
    else config.allowedProducts = values;
  }

  if (type === RuleType.NUMERIC_RANGE) {
    const match = valueRaw.match(/^(-?\d+(?:[.,]\d+)?)\s*-\s*(-?\d+(?:[.,]\d+)?)$/);
    if (!match) {
      return { config, error: 'U typu "Číselný rozsah" zadej rozsah ve formátu min-max, např. 0-180.' };
    }
    config.min = Number(match[1].replace(",", "."));
    config.max = Number(match[2].replace(",", "."));
    if ((config.min as number) > (config.max as number)) {
      return { config, error: `U typu "Číselný rozsah" musí být min menší nebo rovno max (zadáno ${valueRaw}).` };
    }
  }

  if (type === RuleType.CONDITIONAL_REQUIRED) {
    // "=hodnota -> KÓD" — vyžaduje KÓD, když se odpověď PŘESNĚ ROVNÁ hodnotě
    // (dvouúrovňové otázky typu "upřesněte" -> "jiné, vypište", např. "=Jiné_ -> SCO1j").
    const equalsMatch = valueRaw.match(/^=\s*(.+?)\s*->\s*(.+)$/);
    if (equalsMatch) {
      config.equalsValue = equalsMatch[1].trim();
      config.detailQuestionCode = equalsMatch[2].trim();
      return { config, error: null };
    }
    // "~hodnota -> KÓD" — vyžaduje KÓD, když odpověď hodnotu OBSAHUJE (pro
    // vícevýběrové otázky, kde odpověď je seznam kódů, např. "~o8 -> SCO4j").
    const containsMatch = valueRaw.match(/^~\s*(.+?)\s*->\s*(.+)$/);
    if (containsMatch) {
      config.containsValue = containsMatch[1].trim();
      config.detailQuestionCode = containsMatch[2].trim();
      return { config, error: null };
    }
    // "hodnota -> KÓD" — vyžaduje KÓD, když se odpověď NEROVNÁ hodnotě (typicky "Ano").
    const match = valueRaw.match(/^(.+?)\s*->\s*(.+)$/);
    if (!match) {
      return {
        config,
        error:
          'U typu "Podmíněně povinné" zadej ve formátu hodnota -> KÓD_OTÁZKY (vyžaduje se, když se NEROVNÁ, např. "Ano -> SCO1t"), "=hodnota -> KÓD_OTÁZKY" (vyžaduje se, když se PŘESNĚ ROVNÁ, např. "=Jiné_ -> SCO1j"), nebo "~hodnota -> KÓD_OTÁZKY" (vyžaduje se, když odpověď hodnotu OBSAHUJE, např. "~o8 -> SCO4j").',
      };
    }
    config.notEqualsValue = match[1].trim();
    config.detailQuestionCode = match[2].trim();
  }

  if (type === RuleType.NUMERIC_THRESHOLD_CONSISTENCY) {
    const match = valueRaw.match(/^(-?\d+(?:[.,]\d+)?)\s*->\s*([^:]+):\s*(.+?)\s*\/\s*(.+)$/);
    if (!match) {
      return {
        config,
        error:
          'U typu "Prahová shoda čísla a odpovědi" zadej ve formátu práh -> KÓD_OTÁZKY: hodnota_do_prahu / hodnota_nad_prahem, např. "3 -> I07: Ano / Ne".',
      };
    }
    config.threshold = Number(match[1].replace(",", "."));
    config.booleanQuestionCode = match[2].trim();
    config.valueAtOrBelow = match[3].trim();
    config.valueAbove = match[4].trim();
  }

  return { config, error: null };
}

export async function createRule(projectId: string, waveId: string, scenarioId: string, formData: FormData) {
  await requireUser();
  const questionCode = String(formData.get("questionCode") || "").trim();
  const typeRaw = String(formData.get("type") || "");
  const allowedValueRaw = String(formData.get("allowedValue") || "").trim();

  if (!questionCode || !typeRaw) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Vyplňte kód otázky a typ.")}`);
  }

  if (!isManualRuleType(typeRaw)) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Neplatný typ pravidla.")}`);
  }
  const type = typeRaw as RuleType;
  await requireScenarioInWave(projectId, waveId, scenarioId);

  const { config, error } = buildRuleConfig(type, questionCode, allowedValueRaw);
  if (error) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent(error)}`);
  }

  const name = `${questionCode} — ${RULE_TYPE_LABELS[type]}`;

  await prisma.rule.create({
    data: {
      scenarioId,
      type,
      name,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config: config as any,
    },
  });

  await rerunRulesForScenario(scenarioId);

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(wavePath(projectId, waveId));
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent("Pravidlo přidáno")}`);
}

/**
 * Hromadné přidání i mazání víc pravidel najednou — jeden řádek = jedna akce.
 * Přidání: formát "TYP|KÓD_OTÁZKY|hodnota" (hodnota podle typu, viz
 * buildRuleConfig). Typ je název RuleType (REQUIRED/ALLOWED_VALUES/
 * NUMERIC_RANGE/CONDITIONAL_REQUIRED/PRODUCT_ALLOWLIST/
 * NUMERIC_THRESHOLD_CONSISTENCY). Pro REQUIRED se třetí část ignoruje/vynechává.
 * Smazání: formát "DELETE|TYP|KÓD_OTÁZKY" — smaže všechna pravidla tohoto
 * scénáře daného typu s tímhle kódem otázky (typicky když se pravidlo
 * nahrazuje opraveným — nejdřív smazat staré, pak v dalším řádku přidat nové).
 * Mazání se provede před přidáváním, takže v jednom vložení jde pravidlo
 * rovnou nahradit.
 */
export async function bulkCreateRules(projectId: string, waveId: string, scenarioId: string, formData: FormData) {
  await requireUser();
  await requireScenarioInWave(projectId, waveId, scenarioId);
  const raw = String(formData.get("bulkRules") || "").trim();
  if (!raw) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent("Vlož alespoň jeden řádek pravidla.")}`);
  }

  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toCreate: { scenarioId: string; type: RuleType; name: string; config: any }[] = [];
  const toDelete: { type: RuleType; questionCode: string }[] = [];
  const errors: string[] = [];

  lines.forEach((line, i) => {
    const parts = line.split("|").map((p) => p.trim());

    if (parts[0]?.toUpperCase() === "DELETE") {
      const [, typeRaw, questionCode] = parts;
      if (!typeRaw || !questionCode) {
        errors.push(`Řádek ${i + 1}: DELETE potřebuje typ i kód otázky (DELETE|TYP|KÓD).`);
        return;
      }
      if (!isManualRuleType(typeRaw)) {
        errors.push(`Řádek ${i + 1}: neplatný typ "${typeRaw}".`);
        return;
      }
      toDelete.push({ type: typeRaw as RuleType, questionCode });
      return;
    }

    const [typeRaw, questionCode, valueRaw = ""] = parts;
    if (!typeRaw || !questionCode) {
      errors.push(`Řádek ${i + 1}: chybí typ nebo kód otázky.`);
      return;
    }
    if (!isManualRuleType(typeRaw)) {
      errors.push(`Řádek ${i + 1}: neplatný typ "${typeRaw}".`);
      return;
    }
    const type = typeRaw as RuleType;
    const { config, error } = buildRuleConfig(type, questionCode, valueRaw);
    if (error) {
      errors.push(`Řádek ${i + 1} (${questionCode}): ${error}`);
      return;
    }
    toCreate.push({ scenarioId, type, name: `${questionCode} — ${RULE_TYPE_LABELS[type]}`, config });
  });

  if (errors.length > 0) {
    redirect(`${settingsPath(projectId, waveId)}?error=${encodeURIComponent(errors.join(" | "))}`);
  }

  let deletedCount = 0;
  if (toDelete.length > 0) {
    const existingRules = await prisma.rule.findMany({
      where: { scenarioId },
      select: { id: true, type: true, config: true },
    });
    const idsToDelete = existingRules
      .filter((r) =>
        toDelete.some(
          (m) =>
            m.type === r.type &&
            String((r.config as Record<string, unknown>)?.questionCode ?? "").toLowerCase() ===
              m.questionCode.toLowerCase()
        )
      )
      .map((r) => r.id);
    if (idsToDelete.length > 0) {
      const result = await prisma.rule.deleteMany({ where: { id: { in: idsToDelete } } });
      deletedCount = result.count;
    }
  }

  if (toCreate.length > 0) {
    await prisma.rule.createMany({ data: toCreate });
  }
  await rerunRulesForScenario(scenarioId);

  revalidatePath(settingsPath(projectId, waveId));
  revalidatePath(wavePath(projectId, waveId));
  const summaryParts: string[] = [];
  if (toCreate.length > 0) {
    summaryParts.push(
      `${toCreate.length} ${plural(toCreate.length, "pravidlo přidáno", "pravidla přidána", "pravidel přidáno")}`
    );
  }
  if (deletedCount > 0) summaryParts.push(`${deletedCount} ${plural(deletedCount, "smazáno", "smazána", "smazáno")}`);
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent(summaryParts.join(", ") || "Hotovo")}`);
}

// Explicitní `_formData` parametr (i když se nečte) — použité přes `formAction`
// na tlačítku uvnitř společného formuláře se scénářem; bez tohoto parametru
// (0 zbývajících argumentů po .bind) se v testu ukázalo, že se akce
// přes formAction nespustí správně.
export async function deleteRule(projectId: string, waveId: string, ruleId: string, _formData: FormData) {
  await requireUser();
  // deleteMany s podmínkou na vlnu — dvojklik / cizí ID nesmí skončit chybou
  await prisma.rule.deleteMany({ where: { id: ruleId, scenario: { waveId, wave: { projectId } } } });
  revalidatePath(settingsPath(projectId, waveId));
  redirect(`${settingsPath(projectId, waveId)}?saved=${encodeURIComponent("Smazáno")}`);
}
