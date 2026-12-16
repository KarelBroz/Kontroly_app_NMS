import * as XLSX from "xlsx";
import iconv from "iconv-lite";
import type { ImportRow, ImportSource } from "./types";

// Pořadí = priorita: obecné "id" (může to být ID pobočky nebo shoppera) se
// bere jen tehdy, když soubor žádný sloupec InspectionId nemá.
const INSPECTION_ID_KEYS = ["inspectionid", "inspection_id", "inspection id", "id"];

/** Soubor, ze kterého nejde nic naimportovat (prázdný, bez sloupce InspectionId…). */
export class ImportFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportFileError";
  }
}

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
    let workbook: XLSX.WorkBook;
    if (isCsv) {
      const text = fixDecimalCommas(czechDatesToIso(decodeCsvBuffer(buffer)));
      const FS = detectCsvSeparator(text);
      workbook = XLSX.read(text, { type: "string", cellDates: true, ...(FS ? { FS } : {}) });
    } else {
      workbook = XLSX.read(buffer, { type: "buffer", cellNF: true });
    }
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new ImportFileError("Soubor neobsahuje žádný list s daty.");

    const sheet = workbook.Sheets[sheetName];
    if (!isCsv) convertExcelDateCells(sheet, Boolean(workbook.Workbook?.WBProps?.date1904));
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null });
    if (rows.length === 0) throw new ImportFileError("Soubor neobsahuje žádné řádky s daty.");

    const idKey = findInspectionIdKey(Object.keys(rows[0]));
    if (!idKey) {
      throw new ImportFileError(
        "V souboru chybí sloupec InspectionId (první řádek musí být hlavička se jmény sloupců)."
      );
    }

    const result: ImportRow[] = [];
    for (const row of rows) {
      const inspectionId = String(row[idKey] ?? "").trim();
      if (!inspectionId) continue; // prázdný řádek / řádek bez ID se přeskočí
      result.push({ inspectionId, data: row });
    }
    if (result.length === 0) throw new ImportFileError("Žádný řádek v souboru nemá vyplněné InspectionId.");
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

// Celá buňka s českým datem "1.2.2026" / "01.02.2026 9:05" / "01. 02. 2026 09:05:30".
const CZECH_DATE_CELL_RE =
  /(^|[;,\t"])[ ]*(\d{1,2})\.[ ]?(\d{1,2})\.[ ]?(\d{4})(?:[ ]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?[ ]*(?=$|[;,\t"\r\n])/gm;

/**
 * České datum v CSV ("01.02.2026 10:00") knihovna xlsx čte americky —
 * měsíc napřed (z 1. 2. udělá 2. 1.) a den nad 12 nechá jako text, který
 * kontrola RealDate nepřečte. Proto ho před parsováním přepíšeme na ISO
 * "2026-02-01T10:00:00.000Z" — přesně tvar, jaký se ukládá u .xlsx
 * (nástěnný čas v UTC složkách, viz convertExcelDateCells).
 */
function czechDatesToIso(csvText: string): string {
  return csvText.replace(CZECH_DATE_CELL_RE, (whole, lead, d, m, y, hh, mm, ss) => {
    const day = Number(d);
    const month = Number(m);
    if (day < 1 || day > 31 || month < 1 || month > 12) return whole;
    const pad = (v: string | number | undefined) => String(v ?? 0).padStart(2, "0");
    return `${lead}${y}-${pad(month)}-${pad(day)}T${pad(hh)}:${pad(mm)}:${pad(ss)}.000Z`;
  });
}

/**
 * Oddělovač CSV podle prvních řádků: vyhraje ten (v pořadí ; tab ,), který
 * má mimo uvozovky na každém řádku stejný nenulový počet výskytů. Knihovna
 * xlsx sama počítá jen četnost v prvním 1 kB a při čárkách v textu otázek
 * (českém CSV se středníky) by soubor rozsekala špatně. Když nic nesedí,
 * nechá se odhad na knihovně.
 */
function detectCsvSeparator(text: string): string | undefined {
  if (text.startsWith("sep=")) return undefined;
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 6);
  if (lines.length < 2) return undefined;
  const countOutsideQuotes = (line: string, sep: string) => {
    let inQuotes = false;
    let n = 0;
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === sep) n++;
    }
    return n;
  };
  for (const sep of [";", "\t", ","]) {
    const counts = lines.map((l) => countOutsideQuotes(l, sep));
    if (counts[0] > 0 && counts.every((c) => c === counts[0])) return sep;
  }
  return undefined;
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
function convertExcelDateCells(sheet: XLSX.WorkSheet, date1904: boolean): void {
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
      // systém dat 1904 (starší Excel pro Mac) začíná o 1462 dní později
      c.v = new Date(Math.round((c.v + (date1904 ? 1462 : 0) - 25569) * 86400) * 1000);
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

function findInspectionIdKey(keys: string[]): string | null {
  for (const wanted of INSPECTION_ID_KEYS) {
    const key = keys.find((k) => k.toLowerCase().trim() === wanted);
    if (key) return key;
  }
  return null;
}
