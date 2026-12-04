"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { anonymizeVisitData, stripIdentityColumns } from "@/lib/anonymize/anonymize";
import { hashRowData } from "@/lib/import/hash";
import { rerunRulesForWave } from "@/lib/rules/runRules";
import { findVisitsWithPersonalData } from "@/lib/personalData/legacyVisits";

// Jedno spuštění běží nejvýš ~20 s (limit funkce na Vercelu); zbytek
// dokončí další kliknutí. Převod je bezpečné spouštět opakovaně.
const TIME_BUDGET_MS = 20_000;
const BATCH_SIZE = 50;

/**
 * Jednorázové odstranění osobních údajů z už nahraných dat (nové importy je
 * odstraňují samy). Sloupce shoppera/kontrolorky se z návštěv zahodí celé;
 * návštěvy, které ještě nebyly anonymizované vůbec, projdou celou
 * anonymizací a přepočítají se jim nálezy, aby ani ve zprávách nálezů
 * nezůstaly původní hodnoty.
 */
export async function removePersonalDataFromExistingVisits() {
  await requireAdmin();
  const started = Date.now();
  const wavesToRerun = new Set<string>();
  // návštěvy, kterým se nic odstranit nepodařilo (jen pro jistotu, ať se cyklus nezasekne)
  const unchanged: string[] = [];

  while (Date.now() - started < TIME_BUDGET_MS) {
    const visits = await findVisitsWithPersonalData(BATCH_SIZE, unchanged);
    if (visits.length === 0) break;
    const now = new Date();
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    for (const v of visits) {
      const original = v.data as Record<string, unknown>;
      let data: Record<string, unknown>;
      if (v.anonymizedAt === null) {
        data = anonymizeVisitData(original);
        wavesToRerun.add(v.waveId);
      } else {
        const stripped = stripIdentityColumns(original);
        if (stripped.removed.length === 0) {
          unchanged.push(v.id);
          continue;
        }
        data = stripped.data;
      }
      updates.push(
        prisma.visit.update({
          where: { id: v.id },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          data: { data: data as any, contentHash: hashRowData(data), anonymizedAt: v.anonymizedAt ?? now },
        })
      );
    }
    if (updates.length > 0) await prisma.$transaction(updates);
  }

  // nálezy znovu z anonymních dat (stav nálezů se zachová, viz replaceFindings)
  for (const waveId of wavesToRerun) await rerunRulesForWave(waveId);

  const remaining = (await findVisitsWithPersonalData(1, unchanged)).length > 0;
  revalidatePath("/", "layout");
  redirect(
    `/settings?cleaned=${encodeURIComponent(
      remaining ? "Hotová část — klikni prosím znovu, ještě něco zbývá." : "Hotovo — v nahraných datech už nejsou osobní údaje shopperů ani kontrolorek."
    )}`
  );
}
