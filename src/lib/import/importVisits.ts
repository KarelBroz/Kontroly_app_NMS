import { prisma } from "@/lib/prisma";
import { ExcelCsvImportSource } from "./excelCsvImportSource";
import { hashRowData, legacyHashRowData, stableStringify } from "./hash";
import {
  anonymizeVisitData,
  findFilledPersonalColumns,
  isFilled,
  isIdentityColumn,
  PersonalDataInFileError,
} from "@/lib/anonymize/anonymize";
import { computeFindingsForVisit, loadBranchGateForWave, replaceFindings } from "@/lib/rules/runRules";

export interface ImportResult {
  batchId: string;
  rowsTotal: number;
  rowsNew: number;
  rowsSkipped: number;
  rowsRechecked: number;
  /** Sloupce s osobními údaji shoppera/kontrolorky, které soubor obsahoval a appka je zahodila. */
  removedPersonalColumns: string[];
}

/**
 * Naimportuje soubor do vlny pod ZVOLENÝ SCÉNÁŘ (celý soubor patří jednomu
 * scénáři — vybírá se ručně při potvrzení importu). Pro každý řádek podle
 * InspectionId buď založí novou návštěvu (+ rovnou zkontroluje pravidly
 * daného scénáře), přeskočí ji (beze změny obsahu), nebo aktualizuje a
 * zkontroluje znovu (obsah, případně i scénář, se změnil).
 *
 * Výkonově dávkově: existující návštěvy se načtou NAJEDNOU (ne dotaz na každý řádek zvlášť) a nálezy se počítají v paměti a
 * ukládají přes createMany (ne jeden INSERT na každý nález) — u vlny s
 * stovkami návštěv jde o řádově méně dotazů do databáze.
 *
 * Pozn.: pokud by stejný InspectionId byl ve stejném souboru víckrát (v praxi
 * by nemělo nastat — InspectionId generuje mystery-shoppingová platforma a
 * je to stabilní klíč jedné návštěvy), použije se poslední výskyt; součty
 * rowsNew/rowsSkipped/rowsRechecked pak počítají tenhle poslední výskyt
 * jedním záznamem (ne každý duplicitní řádek zvlášť).
 */
export async function importVisitsFromFile(params: {
  waveId: string;
  scenarioId: string;
  fileName: string;
  buffer: Buffer;
  uploadedById?: string;
}): Promise<ImportResult> {
  const { waveId, scenarioId, fileName, buffer, uploadedById } = params;

  const source = new ExcelCsvImportSource();
  const parsedRows = await source.parse(buffer, fileName);

  // Pravidlo pro všechny projekty: když je v souboru vyplněný kterýkoli ze
  // sloupců MS:/Control: s osobními údaji, celý import se odmítne — nic se
  // neuloží. Chybějící sloupce nevadí.
  const filledPersonal = findFilledPersonalColumns(parsedRows);
  if (filledPersonal.length > 0) throw new PersonalDataInFileError(filledPersonal);

  // Osobní údaje (sloupce shoppera a kontrolorky se zahodí celé, jména
  // v odpovědích, e-maily a telefony v textech se nahradí) se odstraní hned
  // po načtení — do databáze ani do nálezů se vůbec nedostanou. Běží vždy,
  // viz src/lib/anonymize/anonymize.ts.
  // Do hlášky po importu jen sloupce, ve kterých opravdu byla data —
  // prázdné sloupce (jen hlavička) se zahodí potichu.
  const removedPersonalColumns = new Set<string>();
  for (const row of parsedRows) {
    for (const [key, value] of Object.entries(row.data)) {
      if (isIdentityColumn(key) && isFilled(value)) removedPersonalColumns.add(key);
    }
  }
  const rows = parsedRows.map((row) => ({ ...row, data: anonymizeVisitData(row.data) }));
  const anonymizedAt = new Date();

  const batch = await prisma.importBatch.create({
    data: { waveId, scenarioId, fileName, uploadedById, rowsTotal: rows.length },
  });

  // Poslední výskyt vyhrává, viz pozn. výše.
  const rowsByInspectionId = new Map<string, (typeof rows)[number]>();
  for (const row of rows) rowsByInspectionId.set(row.inspectionId, row);
  const dedupedRows = [...rowsByInspectionId.values()];

  // --- 1) existující návštěvy téhle vlny NAJEDNOU (místo dotazu na řádek) ---
  const inspectionIds = dedupedRows.map((r) => r.inspectionId);
  const existingVisits = await prisma.visit.findMany({ where: { waveId, inspectionId: { in: inspectionIds } } });
  const existingByInspectionId = new Map(existingVisits.map((v) => [v.inspectionId, v]));

  // --- 2) rozhodnout akci pro každý řádek (v paměti, beze čtení z DB) ---
  const toCreate: { inspectionId: string; contentHash: string; data: Record<string, unknown> }[] = [];
  const toRecheck: { id: string; contentHash: string; data: Record<string, unknown> }[] = [];
  const hashPatches: { id: string; contentHash: string }[] = [];
  let rowsSkipped = 0;

  for (const row of dedupedRows) {
    // Data přes JSON = přesně to, co se uloží do DB a co z ní při
    // "Zkontrolovat znovu" přijde (datumy jako ISO řetězce, ne Date) — kontroly
    // i hash tak vidí u nových, změněných i přepočítaných návštěv totéž.
    const data = JSON.parse(JSON.stringify(row.data)) as Record<string, unknown>;
    const contentHash = hashRowData(data);
    const existing = existingByInspectionId.get(row.inspectionId);

    if (!existing) {
      toCreate.push({ inspectionId: row.inspectionId, contentHash, data });
      continue;
    }

    // Návštěva naimportovaná se starým hashem (datumy se do něj nepočítaly):
    // když se obsah opravdu nezměnil, jen se jí přepíše hash na nový.
    const unchangedLegacy =
      existing.contentHash !== contentHash &&
      existing.contentHash === legacyHashRowData(row.data) &&
      stableStringify(existing.data) === stableStringify(data);

    if ((existing.contentHash === contentHash || unchangedLegacy) && existing.scenarioId === scenarioId) {
      // beze změny obsahu se přeskakuje (u starého hashe se jen přepíše na nový)
      if (unchangedLegacy) hashPatches.push({ id: existing.id, contentHash });
      rowsSkipped++;
      continue;
    }

    toRecheck.push({ id: existing.id, contentHash, data });
  }

  const rowsNew = toCreate.length;
  const rowsRechecked = toRecheck.length;

  // Pravidla scénáře se pro celý soubor načtou JEDNOU (celý soubor patří
  // jednomu scénáři) — ne pro každou návštěvu zvlášť. Jen když je vůbec co
  // (pře)kontrolovat (u čistě přeskočeného re-importu se to nepotřebuje).
  const scenario =
    toCreate.length > 0 || toRecheck.length > 0
      ? await prisma.scenario.findUnique({
          where: { id: scenarioId },
          include: { rules: { where: { isActive: true } } },
        })
      : null;
  const branchGate = scenario ? await loadBranchGateForWave(waveId) : null;

  try {
    // --- 3) nové návštěvy: hromadně vytvořit, spočítat nálezy, hromadně uložit ---
    if (toCreate.length > 0) {
      await prisma.visit.createMany({
        data: toCreate.map((r) => ({
          waveId,
          scenarioId,
          inspectionId: r.inspectionId,
          contentHash: r.contentHash,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          data: r.data as any,
          lastImportBatchId: batch.id,
          anonymizedAt,
        })),
      });

      const created = await prisma.visit.findMany({
        where: { waveId, inspectionId: { in: toCreate.map((r) => r.inspectionId) } },
        select: { id: true, data: true },
      });

      if (scenario) {
        const allDrafts = created.flatMap((v) =>
          computeFindingsForVisit(
            { id: v.id, data: v.data, scenario: { data: scenario.data, rules: scenario.rules } },
            branchGate,
          ),
        );
        // přes replaceFindings (ne prosté vložení) — drží zámek vlny jako souběžné přepočty
        await replaceFindings({ waveId, where: { visitId: { in: created.map((v) => v.id) } } }, allDrafts);
      }
    }

    // --- 4) změněné návštěvy: aktualizovat data (různá u každé, nejde dávkově),
    // pak hromadně smazat staré a spočítat/uložit nové nálezy ---
    if (toRecheck.length > 0) {
      await Promise.all(
        toRecheck.map((r) =>
          prisma.visit.update({
            where: { id: r.id },
            data: {
              scenarioId,
              contentHash: r.contentHash,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data: r.data as any,
              lastImportBatchId: batch.id,
              anonymizedAt,
            },
          }),
        ),
      );

      // Stav nálezů, které po změně vyjdou znovu stejně, se zachová (viz replaceFindings).
      const allDrafts = scenario
        ? toRecheck.flatMap((r) =>
            computeFindingsForVisit(
              {
                id: r.id,
                data: r.data,
                scenario: { data: scenario.data, rules: scenario.rules },
              },
              branchGate,
            ),
          )
        : [];
      await replaceFindings({ waveId, where: { visitId: { in: toRecheck.map((r) => r.id) } } }, allDrafts);
    }

    // --- 5) přeskočené návštěvy se starým hashem (viz krok 2) ---
    if (hashPatches.length > 0) {
      await Promise.all(
        hashPatches.map((p) => prisma.visit.update({ where: { id: p.id }, data: { contentHash: p.contentHash } })),
      );
    }
  } catch (error) {
    // Import spadl napůl (timeout, výpadek spojení…) — návštěvy už můžou mít
    // nový obsah, ale chybějící/staré nálezy. Smažeme jim hash, aby je další
    // nahrání stejného souboru nepřeskočilo jako "beze změny", ale znovu
    // zkontrolovalo.
    await prisma.visit
      .updateMany({ where: { lastImportBatchId: batch.id }, data: { contentHash: "" } })
      .catch((cleanupError) => console.error("Úklid po nepovedeném importu selhal:", cleanupError));
    throw error;
  }

  const updatedBatch = await prisma.importBatch.update({
    where: { id: batch.id },
    data: { rowsNew, rowsSkipped, rowsRechecked },
  });

  return {
    batchId: updatedBatch.id,
    rowsTotal: updatedBatch.rowsTotal,
    rowsNew,
    rowsSkipped,
    rowsRechecked,
    removedPersonalColumns: [...removedPersonalColumns],
  };
}
