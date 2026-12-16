import { createHmac } from "crypto";
import { FIRST_NAMES, TITLES, fold } from "@/lib/rules/conditionCheck";
import { isQuestionColumn } from "@/lib/rules/matchQuestion";

/**
 * Ochrana osobních údajů v importovaných datech.
 *
 * Interní pravidlo NMS (12/2026): do appky nesmí přijít ŽÁDNÝ osobní údaj
 * shoppera (jména, telefony, e-maily) — ani externí kontrolorky. Uživatel je
 * má z exportu odstranit před nahráním (upozornění u každého uploadu, viz
 * src/components/import/PersonalDataWarning.tsx); appka to navíc hlídá sama:
 *
 * - Sloupce s identitou shoppera / kontrolorky (MS: Firstname/Surname/Email/
 *   Phone, Control: Firstname/Surname/Email, PhoneNumber, Email …) se
 *   z řádku ÚPLNĚ ZAHODÍ — do databáze se nedostanou ani jako pseudonym.
 * - Jména v odpovědích (otázky, jejichž textace obsahuje „jméno“ — Tesco X6,
 *   Kooperativa X40; jde o pracovníka pobočky, ne o shoppera) → smyšlené
 *   jméno se STEJNOU FORMOU: titul, velká/malá písmena, počet slov i pořadí
 *   jméno/příjmení zůstanou, takže kontrola formátu (pravidlo personName)
 *   dá stejný výsledek jako na originálu.
 * - Ve všech ostatních textech se e-maily a telefonní čísla nahradí
 *   značkou [e-mail] / [telefon]. Jména uvnitř vět spolehlivě poznat nejde.
 *
 * Běží vždy, nejde vypnout. Smyšlená jména jsou deterministická (HMAC
 * s klíčem ANONYMIZATION_KEY, jinak NEXTAUTH_SECRET).
 */

function secret(): string {
  const key = process.env.ANONYMIZATION_KEY || process.env.NEXTAUTH_SECRET;
  if (!key) throw new Error("Chybí ANONYMIZATION_KEY / NEXTAUTH_SECRET — bez klíče nejde anonymizovat.");
  return key;
}

function digest(kind: string, value: string): Buffer {
  return createHmac("sha256", secret()).update(`${kind}:${fold(value.trim())}`).digest();
}

// ---------- jména se zachovanou formou ----------

// Smyšlená jména: křestní jsou v seznamu FIRST_NAMES (odhad pořadí je pozná
// jako jméno), příjmení v něm nejsou a mužská nekončí na -ová.
const FAKE_FIRST_NAMES = [
  "Adam", "Adéla", "Aleš", "Alena", "Daniel", "Dana", "Emil", "Eva", "Filip", "Hana", "Igor", "Irena",
  "Kamil", "Klára", "Libor", "Lenka", "Marek", "Monika", "Oskar", "Olga", "Radim", "Romana", "Viktor", "Vanda",
];
const FAKE_SURNAMES = [
  "Bartoš", "Beneš", "Cibulka", "Doležal", "Fiala", "Hájek", "Kolář", "Kučera", "Malý", "Navrátil",
  "Pokorný", "Říha", "Sedlák", "Šimek", "Toman", "Vacek", "Zeman", "Jelínek",
];
const FAKE_SURNAMES_FEMALE = [
  "Bartošová", "Benešová", "Doležalová", "Fialová", "Hájková", "Kolářová", "Kučerová", "Navrátilová",
  "Sedláková", "Šimková", "Tomanová", "Vacková", "Zemanová", "Jelínková",
];

/** Přenese velikost písmen z originálu: "novák" → "fiala", "NOVÁK" → "FIALA", "NoVák" → zůstane chybné. */
function withCaseOf(original: string, fake: string): string {
  if (original === original.toUpperCase()) return fake.toUpperCase();
  if (original === original.toLowerCase()) return fake.toLowerCase();
  if (/^\p{Lu}\p{Ll}*$/u.test(original)) return fake;
  // smíšená velikost (chyba) — ať zůstane chybná i v pseudonymu
  return fake.charAt(0).toLowerCase() + fake.slice(1, 2).toUpperCase() + fake.slice(2);
}

function fakeWord(word: string): string {
  const folded = fold(word);
  const pick = (list: string[]) => list[digest("name", word).readUInt32BE(0) % list.length];
  const fake = FIRST_NAMES.has(folded)
    ? pick(FAKE_FIRST_NAMES)
    : /ova$/.test(folded)
      ? pick(FAKE_SURNAMES_FEMALE)
      : pick(FAKE_SURNAMES);
  return withCaseOf(word, fake);
}

/**
 * Jméno nahradí smyšleným se stejnou formou ("Ing. Novák Jan" → "Ing. Fiala
 * Marek"). Tituly, iniciály a interpunkce zůstanou. Delší text (popis
 * pracovníka) se nemění celý — nahradí se v něm jen známá křestní jména.
 */
export function pseudonymizePersonName(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean);
  const isShortName = words.length <= 4;
  return value.replace(/\p{L}+/gu, (word) => {
    if (word.length < 2 || TITLES.has(fold(word))) return word;
    if (!isShortName && !FIRST_NAMES.has(fold(word))) return word;
    return fakeWord(word);
  });
}

// ---------- e-maily a telefony v textech ----------

const EMAIL_RE = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu;
// česká/slovenská čísla: 777 123 456, 777123456, 777-123-456, 777 12 34 56,
// +420 777 123 456, 00420…
const PHONE_RE =
  /(?<![\d\w+-])(?:(?:\+|00)\s?42[01][\s-]?)?\d{3}[\s-]?(?:\d{3}[\s-]?\d{3}|\d{2}[\s-]?\d{2}[\s-]?\d{2})(?![\d\w-])/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T/;

export function maskContacts(text: string): string {
  return text.replace(EMAIL_RE, "[e-mail]").replace(PHONE_RE, "[telefon]");
}

// ---------- celý řádek importu ----------

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/\s*:\s*/g, ":").trim();
}

/** Odpověď na otázku, jejíž textace obsahuje „jméno“ (např. „X40: Jméno poradce“). */
export function isPersonNameColumn(header: string): boolean {
  if (!isQuestionColumn(header)) return false;
  const label = header.split(":").slice(1).join(":");
  return fold(label).includes("jmen");
}

// ---------- kontrola souboru před importem ----------

/**
 * Sloupce s osobními údaji shoppera a kontrolorky, které musí být v KAŽDÉM
 * nahraném souboru prázdné (pravidlo pro všechny projekty, napořád). Když
 * v souboru chybí úplně, nevadí to. Porovnává se tolerantně (velikost
 * písmen, mezery kolem dvojtečky).
 */
export const BLOCKED_PERSONAL_COLUMNS = [
  "MS: Firstname",
  "MS: Surname",
  "MS: Email",
  "MS: Phone",
  "Control: Firstname",
  "Control: Surname",
  "Control: Email",
] as const;

/**
 * Tolerantní tvar názvu sloupce pro porovnání s BLOCKED_PERSONAL_COLUMNS:
 * bez diakritiky, mezer, dvojteček, pomlček a podtržítek a bez přípony
 * "_1", kterou knihovna xlsx dává duplicitním hlavičkám — "MS: First name",
 * "MS - E-mail" i "MS: Email_1" tak padnou na stejný blokovaný sloupec.
 */
function blockedKey(key: string): string {
  return fold(key)
    .trim()
    .replace(/_\d+$/, "")
    .replace(/[\s:_.-]+/g, "");
}

const BLOCKED_KEYS = new Map(BLOCKED_PERSONAL_COLUMNS.map((c) => [blockedKey(c), c]));

// Hodnoty, které platforma píše místo prázdné buňky — nejsou to osobní údaje.
const EMPTY_PLACEHOLDERS = new Set(["", "-", "–", "—", "n/a", "na", "null"]);

export function isFilled(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  return !EMPTY_PLACEHOLDERS.has(String(value).trim().toLowerCase());
}

/**
 * Najde blokované sloupce, které mají v některém řádku vyplněnou hodnotu.
 * Vrací název sloupce a počet řádků s hodnotou (hodnoty samotné ne — ty se
 * nikam nevypisují).
 */
export function findFilledPersonalColumns(rows: { data: Record<string, unknown> }[]): { column: string; rows: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.data)) {
      const column = BLOCKED_KEYS.get(blockedKey(key));
      if (column && isFilled(value)) counts.set(column, (counts.get(column) ?? 0) + 1);
    }
  }
  return BLOCKED_PERSONAL_COLUMNS.filter((c) => counts.has(c)).map((c) => ({ column: c, rows: counts.get(c)! }));
}

/** Import odmítnutý kvůli osobním údajům v souboru (viz findFilledPersonalColumns). */
export class PersonalDataInFileError extends Error {
  constructor(public readonly filled: { column: string; rows: number }[]) {
    super(
      `Soubor obsahuje osobní údaje (${filled.map((f) => f.column).join(", ")}). ` +
        "Nejdřív ze souboru smaž všechny osobní údaje, teprve potom ho nahraj."
    );
    this.name = "PersonalDataInFileError";
  }
}

// Samostatné kontaktní sloupce (bez předpony MS:/Control:), porovnává se
// bez diakritiky, mezer, pomlček a podtržítek.
const CONTACT_COLUMNS = new Set(["email", "mail", "phone", "phonenumber", "telefon", "mobil", "mobile"]);

/**
 * Sloupec s identitou shoppera nebo externí kontrolorky — "MS: Firstname",
 * "MS: Surname", "MS: Email", "MS: Phone", "Control: Firstname/Surname/Email",
 * "PhoneNumber", "Email" … Takový sloupec se při importu celý zahodí.
 */
export function isIdentityColumn(header: string): boolean {
  // bez diakritiky — "MS: Jméno" -> "ms:jmeno" (dřív "jméno" neobsahovalo "jmen" a sloupec prošel)
  const k = fold(normalizeKey(header)).replace(/_\d+$/, "");
  if (CONTACT_COLUMNS.has(k.replace(/[\s_-]+/g, ""))) return true;
  // předpona oddělená dvojtečkou, pomlčkou, podtržítkem nebo mezerou: "MS: …", "MS - …", "MS_…"
  const m = /^(ms|shopper|control|kontrol\p{L}*)(?:\s*[:_-]\s*|\s+)(.+)$/u.exec(k);
  if (!m) return false;
  const rest = m[2].replace(/[\s_-]+/g, "");
  return /name|jmen|prijmen|mail|phone|tel|mobil|adres/.test(rest);
}

/** Kopie dat bez sloupců s identitou shoppera/kontrolorky + seznam zahozených sloupců. */
export function stripIdentityColumns<T extends Record<string, unknown>>(data: T): { data: T; removed: string[] } {
  const out: Record<string, unknown> = {};
  const removed: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (isIdentityColumn(key)) removed.push(key);
    else out[key] = value;
  }
  return { data: out as T, removed };
}

/**
 * Vrátí kopii dat návštěvy bez osobních údajů (viz popis nahoře). Jména
 * v odpovědích se při opakovaném spuštění nahradí znovu (jiným smyšleným
 * jménem) — u už anonymizovaných návštěv proto stačí stripIdentityColumns.
 */
export function anonymizeVisitData<T extends Record<string, unknown>>(data: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stripIdentityColumns(data).data)) {
    const isText = typeof value === "string" && value.trim() !== "";
    if (isText && isPersonNameColumn(key)) {
      out[key] = maskContacts(pseudonymizePersonName(value as string));
      continue;
    }
    if (isText && !ISO_DATE_RE.test(value as string)) {
      out[key] = maskContacts(value as string);
      continue;
    }
    out[key] = value;
  }
  return out as T;
}
