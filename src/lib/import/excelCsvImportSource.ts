import * as XLSX from "xlsx";
import iconv from "iconv-lite";
import type { ImportRow, ImportSource } from "./types";

const INSPECTION_ID_KEYS = ["inspectionid", "inspection_id", "inspection id", "id"];

/**
 * Parsuje Excel (.xlsx/.xls) i CSV soubory (xlsx knihovna umí obojí).
 * Očekává hlavičkový řádek se sloupcem InspectionId (nebo variantou názvu).
 */
export class ExcelCsvImportSource implements ImportSource {
  async parse(buffer: Buffer, fileName: string): Promise<ImportRow[]> {
    // .xlsx/.xls jsou binární (ZIP/OLE) formáty s kódováním řešeným uvnitř
    // souboru samotného (XML = vždy UTF-8) — bufferu se nemá sahat na kódování.
    // U .csv je to prostý text a "Excel" na Windows ho bez vyzvání uloží v
    // systémové kódové stránce (u nás Windows-1250), ne v UTF-8 — proto se
    // musí kódování nejdřív rozpoznat/přepočítat, jinak se diakritika rozsype.
    const isCsv = fileName.toLowerCase().endsWith(".csv");
    const workbook = isCsv
      ? XLSX.read(fixDecimalCommas(decodeCsvBuffer(buffer)), { type: "string", cellDates: true })
      : XLSX.read(buffer, { type: "buffer", cellNF: true });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) return [];

    const sheet = workbook.Sheets[sheetName];
    if (!isCsv) convertExcelDateCells(sheet);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null });

    const result: ImportRow[] = [];
    for (const row of rows) {
      const inspectionId = findInspectionId(row);
      if (!inspectionId) continue;
      result.push({ inspectionId: String(inspectionId).trim(), data: row });
    }
    return result;
  }
}

/**
 * Rozpozná kódování CSV bufferu a vrátí ho jako pořádný unicode text:
 * - UTF-8 BOM na začátku -> jednoznačně UTF-8, BOM se odstraní.
 * - Jinak zkusí, jestli bajty tvoří platné UTF-8 (bez BOM ho tak občas
 *   uloží i Excel) — pokud ne, předpokládá Windows-1250 (výchozí kódová
 *   stránka českého Windows, tou Excel bez vyzvání CSV ukládá).
 */
function decodeCsvBuffer(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString("utf8");
  }
  if (isValidUtf8(buffer)) {
    return buffer.toString("utf8");
  }
  return iconv.decode(buffer, "windows-1250");
}

/** Node u neplatných UTF-8 sekvencí vloží U+FFFD — jejich přítomnost = vstup nebyl platné UTF-8. */
function isValidUtf8(buffer: Buffer): boolean {
  return !buffer.toString("utf8").includes("�");
}

// Číslo se dvěma číslicemi kolem čárky (typicky desetinné číslo v české
// notaci, např. "2,5"), ne delší číselný řetězec s víc čárkami (aby se
// nešahalo na případné tisícové oddělovače) — vždy s nečíselným znakem
// (nebo začátkem/koncem pole) na obou stranách.
const DECIMAL_COMMA_RE = /(?<![\d,])(\d+),(\d+)(?![\d,])/g;

/**
 * CSV export z Excelu v české lokalizaci píše desetinná čísla s čárkou
 * (např. "2,5"), ale knihovna xlsx při čtení CSV čárku uvnitř číselně
 * vyhlížejícího řetězce interpretuje jako oddělovač tisíců (anglosaská
 * konvence) — "2,5" by se tak nesprávně načetlo jako číslo 25. Opravíme to
 * ještě před parsováním: čárku mezi dvěma číslicemi nahradíme tečkou.
 * Cílí jen na "číslice,číslice" bez číslic/čárek kolem — textové odpovědi
 * s čárkou (např. "Kaiserka len, sezam", výčet víc artiklů) mají kolem
 * čárky mezeru nebo písmena, takže je tahle náhrada nezasáhne.
 */
function fixDecimalCommas(csvText: string): string {
  return csvText.replace(DECIMAL_COMMA_RE, "$1.$2");
}

/**
 * Excel ukládá datum i čas jako číslo (dny od 30. 12. 1899, čas = zlomek
 * dne) a co to je, říká až formát buňky. Převedeme podle formátu:
 * - jen čas / délka ("h:mm:ss", "[h]:mm", "mm:ss") -> text "H:MM:SS",
 *   např. X5 Doba trvání rozhovoru 0,00694 -> "0:10:00" (dřív z toho bylo
 *   datum 30. 12. 1899 00:10, které pravidla nepřečetla),
 * - datum (s časem i bez) -> Date s "nástěnným" časem z buňky v UTC
 *   složkách — stejná konvence jako realDateWindow, a nezávisle na časové
 *   zóně stroje (cellDates knihovny xlsx počítá s místní zónou, takže
 *   lokálně posouvalo časy o hodinu a dělalo z 11:52 "11:51:59.999").
 */
function convertExcelDateCells(sheet: XLSX.WorkSheet): void {
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith("!")) continue;
    const c = cell as XLSX.CellObject;
    if (c.t !== "n" || typeof c.v !== "number" || !c.z || !XLSX.SSF.is_date(c.z)) continue;
    const format = dateFormatShape(String(c.z));
    if (format.timeOnly) {
      c.t = "s";
      c.v = formatExcelTime(c.v, format.elapsed);
    } else {
      c.t = "d";
      c.v = new Date(Math.round((c.v - 25569) * 86400) * 1000);
    }
  }
}

/** Formát bez dne a roku (jen h/m/s) = čas nebo délka; "[h]" = uplynulý čas přes 24 h. */
function dateFormatShape(numFmt: string): { timeOnly: boolean; elapsed: boolean } {
  const section = numFmt
    .split(";")[0]
    .replace(/"[^"]*"/g, "") // text v uvozovkách
    .replace(/\\./g, "") // escapované znaky
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, ""); // [$-405], [Red]… — ale ne [h] / [mm] / [ss]
  return { timeOnly: !/[yd]/i.test(section), elapsed: /\[[hms]+\]/i.test(section) };
}

/** Zlomek dne -> "H:MM:SS" (u uplynulého času hodiny i přes 24, jinak jen čas dne). */
function formatExcelTime(serial: number, elapsed: boolean): string {
  let seconds = Math.round(serial * 86400);
  if (!elapsed) seconds = ((seconds % 86400) + 86400) % 86400;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

function findInspectionId(row: Record<string, unknown>): unknown {
  for (const key of Object.keys(row)) {
    if (INSPECTION_ID_KEYS.includes(key.toLowerCase().trim())) {
      return row[key];
    }
  }
  return null;
}
