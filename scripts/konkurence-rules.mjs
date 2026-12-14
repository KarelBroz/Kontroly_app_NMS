// Pravidla kontroly dat — MS Konkurence (12/2026), dotazník „Scenario
// definition 8248.xlsx“: akviziční návštěva pobočky konkurenční banky
// (zájem o nový běžný účet).
//
// Základ převzatý z MS Raiffeisenbank, šablona RB Akvizice
// (scripts/rb-rules.mjs) — dotazník má stejnou kostru (X03, X04/X05, A30,
// A70/A80, B130/B130a, B200, B220/B230, C40, C60/C70, D10/D20, D30, D60/D70).
// Vedle těchto pravidel v appce vždy běží vestavěná kontrola pravopisu
// a data návštěvy vs. okno terénu.
//
// Skupiny:
//   D — délka návštěvy (X03 proti A30)
//   R — filtrování otázek podle definice (enable/disable u odpovědí)
//   L — jasné rozpory mezi odpověďmi
//   T — nesmyslné texty (výplň, zkopírovaný text)
//   J — jazyk a typografie nad rámec vestavěné kontroly pravopisu
//   A — anonymizace (datum, čas, čísla účtů a karet, kontakty v textech)
// HIGH = jasná chyba, MEDIUM = podezřelé, ručně ověřit.
//
// Z RB Akvizice NEpřevzato, protože tu chybí otázky nebo se nehodí:
//   D04–D07 (X11 hodnocení délky), R01/R08 (X12 scénář, X12t záminka),
//   označení „bankéř/bankéřka“ a jméno pracovníka (B01–B05; dotazník
//   mluví o „poradci“ a nemá X06), J04/J05 (název Raiffeisenbank a jejích
//   kont), pravidla k D100/D110, A300/A301, A42, B402, B360, C80, B504.

const H = "HIGH";
const M = "MEDIUM";

// --- stavebnice podmínek (viz src/lib/rules/conditionCheck.ts) ---
const filled = (q) => ({ q, is: "filled" });
const code = (q, ...codes) => ({ q, codeIn: codes });
const includes = (q, ...codes) => ({ q, codesInclude: codes });
const all = (...c) => ({ all: c });
const not = (c) => ({ not: c });
const iff = (a, b) => ({ iff: [a, b] });
const num = (q, min, max) => ({ q, number: { min, max } });
const matches = (q, re, label, flags) => ({ q, matches: re, label, flags });
// některá textová odpověď (kromě `except`) odpovídá výrazu; výchozí příznaky "iu"
const texts = (re, label, except, flags) => ({ textsMatch: re, label, except, flags });

const rule = (code, description, severity, questionCode, when, require) => ({
  code, description, severity, questionCode, when, require,
});

const MIN_MINUTES = 5;
const MAX_MINUTES = 120;

// \p{L} = libovolné písmeno; (?<!\p{L}) / (?!\p{L}) = hranice slova i s diakritikou
const W0 = "(?<!\\p{L})";
const W1 = "(?!\\p{L})";
// shopper o sobě v 1. osobě: muž / žena
const SHOPPER_M = `${W0}((jsem|bych)\\s+(se\\s+)?(byl|cítil|odcházel|chtěl|přišel|odešel|dostal|musel|měl|čekal)|(byl|cítil|odcházel|odešel|čekal)\\s+jsem)${W1}`;
const SHOPPER_F = `${W0}((jsem|bych)\\s+(se\\s+)?(byla|cítila|odcházela|chtěla|přišla|odešla|dostala|musela|měla|čekala)|(byla|cítila|odcházela|odešla|čekala)\\s+jsem)${W1}`;
const NOTHING_WRONG = "nenastala situace";
const DISSATISFIED = ["A80", "B230", "C70"];
const SATISFIED = ["A70", "B220", "C60"];

const TEXTS = ["X02", "X05", "X08", "X10", "A90", "A70", "A80", "B130a", "B135", "B141a", "B213", "B196a", "B194a",
  "B217a", "B198a", "B220", "B230", "C41a", "C60", "C70", "C100a", "D20", "D70", "D80", "D95", "D90", "D91", "D92"];

const AKVIZICE = [
  // D — délka návštěvy
  rule("D01", `Celkový čas na pobočce (X03) není číslo v minutách, je kratší než ${MIN_MINUTES} min nebo nesmyslně dlouhý (nad 240 min)`, H, "X03",
    undefined, num("X03", MIN_MINUTES, 240)),
  rule("D02", `Celkový čas na pobočce (X03) přes obvyklých ${MAX_MINUTES} min – ověřit`, M, "X03",
    num("X03", MIN_MINUTES, 240), num("X03", MIN_MINUTES, MAX_MINUTES)),
  rule("D03", "Poradce se ujal až po víc než 10 min (A30 = Nad 10 minut), ale celkový čas (X03) je do 10 min", H, "A30",
    all(code("A30", "o8"), num("X03", 0, 10000)), num("X03", 11)),
  rule("D08", "Poradce se ujal až za 5–10 min (A30 = Do 10 minut), ale celkový čas (X03) to nepokrývá", H, "A30",
    all(code("A30", "o6"), num("X03", MIN_MINUTES, 10000)), num("X03", 6)),

  // R — filtrování
  rule("R01", "Důvod opakování (X05) patří jen k druhé/třetí návštěvě (X04 = Druhá/Třetí)", H, "X05",
    undefined, iff(code("X04", "o2", "o4"), filled("X05"))),
  rule("R02", "X08 (kde se rozhovor odehrál) patří jen k X07 = Jinde (o4)", H, "X08",
    undefined, iff(code("X07", "o4"), filled("X08"))),
  rule("R03", "B115 = Na nic z uvedeného se neptal (o16) se nekombinuje s dalšími oblastmi", H, "B115",
    includes("B115", "o16"), { q: "B115", codeCount: { max: 1 } }),
  rule("R04", "B130 (pomůcka) se vyplňuje jen, když poradce pomůcku použil (B120 = Ano)", H, "B130",
    filled("B120"), iff(code("B120", "o0"), filled("B130"))),
  rule("R05", "B130a (jiné pomůcky) patří jen k B130 = Jiné (o12)", H, "B130a",
    undefined, iff(includes("B130", "o12"), filled("B130a"))),
  rule("R06", "B141a (název a cena konta) patří jen k pojmenovanému kontu (B141 ≠ o6)", H, "B141a",
    filled("B141"), iff(not(code("B141", "o6")), filled("B141a"))),
  rule("R07", "B171 (benefity kreditní karty) se hodnotí jen, když poradce kartu nabídl (B160 = Ano)", H, "B171",
    filled("B160"), iff(code("B160", "o0"), filled("B171"))),
  rule("R08", "B213 (jak prezentoval bankovnictví) patří jen k B193 = Ano", H, "B213",
    undefined, iff(code("B193", "o0"), filled("B213"))),
  rule("R09", "B196a (kampaň / bonus) patří jen k B196 = Ano", H, "B196a",
    undefined, iff(code("B196", "o0"), filled("B196a"))),
  rule("R10", "B194a (jak nabídl doporučení) patří jen k B194 = Ano", H, "B194a",
    undefined, iff(code("B194", "o0"), filled("B194a"))),
  rule("R11", "B198a (jak si řekl o uzavření) patří jen k B198 = Ano", H, "B198a",
    undefined, iff(code("B198", "o0"), filled("B198a"))),
  rule("R12", "C30a (jaký kontakt zjistil) patří jen k C30 = Ano", H, "C30a",
    undefined, iff(code("C30", "o0"), filled("C30a"))),
  rule("R13", "C41a (popis předání kontaktu) patří jen k předanému kontaktu (C41 ≠ Jiný kontakt nepředal)", H, "C41a",
    filled("C41"), iff(not(includes("C41", "o10")), filled("C41a"))),
  rule("R14", "C41 = Jiný kontakt na sebe nepředal (o10) se nekombinuje s jinými způsoby", H, "C41",
    includes("C41", "o10"), { q: "C41", codeCount: { max: 1 } }),
  rule("R15", "C100 a C100a (průběh telefonátu) patří jen k C90 = Ano (poradce se ozval)", H, "C90",
    filled("C90"), all(iff(code("C90", "o0"), filled("C100")), iff(code("C90", "o0"), filled("C100a")))),

  // L — rozpory
  rule("L01", "Nikdo shoppera při příchodu nezaregistroval (A10 = Ne), ale poradce se ho ujal ihned (A30 = Ihned) – ověřit", M, "A30",
    undefined, not(all(code("A10", "o2"), code("A30", "o0")))),
  rule("L02", "Rozhovor veden s pracovníkem recepce (X09 = o6) – návštěva platná?", M, "X09",
    undefined, not(code("X09", "o6"))),
  rule("L03", "Poradce předal vizitku (C40 = Ano), ale pozici (X09) „nebylo možné zjistit“ – pozice je na vizitce", M, "X09",
    code("C40", "o0"), not(code("X09", "o8"))),
  rule("L04", "B1972 = „poradce od začátku nabízel účet zdarma“, ale podle B141 nabízel převážně prémiový placený účet – ověřit", M, "B1972",
    code("B1972", "o6"), not(code("B141", "o2"))),
  rule("L05", "Žádný prodejní tlak (B200 = o4), ale poradce si řekl o uzavření obchodu (B198 = Ano) – ověřit", M, "B200",
    undefined, not(all(code("B200", "o4"), code("B198", "o0")))),
  rule("L06", "Vysoký prodejní tlak (B200 = o0), ale poradce si o uzavření obchodu neřekl (B198 = Ne) – ověřit", M, "B200",
    undefined, not(all(code("B200", "o0"), code("B198", "o2")))),
  rule("L07", "Text popisuje tlačení do obchodu, ale B200 = Žádný prodejní tlak – ověřit", M, "B200",
    code("B200", "o4"), not(texts("tlačil|nátlak|vnucoval|dotlač|tlak na|naléhal", "prodejní tlak"))),
  rule("L08", "Poradce se po návštěvě ozval (C90 = Ano), ale kontakt na shoppera nezjišťoval (C30 = Ne) – ověřit", M, "C90",
    code("C90", "o0"), not(code("C30", "o2"))),
  rule("L09", "Shopper by obchod uzavřel (D10 = Ano), ale podle D30 o něj určitě nebylo dobře postaráno – ověřit", M, "D10",
    undefined, not(all(code("D10", "o0"), code("D30", "o6")))),
  rule("L10", "D10 a jeho zdůvodnění (D20) si odporují – ověřit", M, "D10",
    undefined, all(
      not(all(code("D10", "o0"), matches("D20", "^\\s*ne[\\s,.!]|neuzavřel|nezaložil|nešel bych|nechtěl", "„ne“ / „neuzavřel bych“"))),
      not(all(code("D10", "o2"), matches("D20", "^\\s*ano[\\s,.!]|určitě bych|rád bych|ráda bych", "„ano“ / „určitě bych“"))))),
  rule("L11", "D60 (úsilí) a jeho zdůvodnění (D70) si odporují – ověřit", M, "D60",
    undefined, all(
      not(all(code("D60", "o0", "o2"), matches("D70", "(?<!ne)složit|(?<!ne)komplikovan|(?<!ne)náročn|zdlouhav|byrokra", "složitý proces"))),
      not(all(code("D60", "o6", "o8"), matches("D70", "jednoduch|snadn|bez problém|nenáročn|nesložit|hladce", "jednoduchý proces"),
        not(matches("D70", "(?<!ne)složit|(?<!ne)náročn")))))),
  rule("L12", "Podle D30 o shoppera nebylo dobře postaráno, ale ve všech polích nespokojenosti (A80, B230, C70) je „Nenastala situace…“", M, "D30",
    code("D30", "o4", "o6"), not(all(...DISSATISFIED.map((q) => matches(q, NOTHING_WRONG))))),
  rule("L13", "Pole „s čím jste byl/a spokojený/á“ (A70, B220, C60) obsahuje větu pro nespokojenost „Nenastala situace…“ – ověřit", M, "A70",
    undefined, all(...SATISFIED.map((q) => not(matches(q, NOTHING_WRONG))))),
  rule("L14", "V nespokojenosti stojí, že poradce nenabídl žádný účet, ale podle B141 konto nabízel – ověřit", M, "B141",
    code("B141", "o0", "o2", "o4"),
    all(...DISSATISFIED.map((q) => not(matches(q, "nenabídl\\p{L}*\\s+(mi\\s+)?(žádn|vůbec|nic)", "„nenabídl žádný…“", "iu"))))),
  rule("L15", "Podle textu poradce nepředal kontakt ani vizitku, ale C40 = Ano – ověřit", M, "C40",
    code("C40", "o0"),
    all(...DISSATISFIED.map((q) => not(matches(q, "nepředal\\p{L}*[^.!?]{0,30}(kontakt|vizitk)|nedal\\p{L}*[^.!?]{0,20}(kontakt|vizitk)|žádn\\p{L}*\\s+(kontakt|vizitk)", "„nepředal kontakt“", "iu"))))),

  // J — jazyk
  rule("J01", "Rod shoppera se v textech střídá (byl/byla, cítil/cítila…) – sjednotit", M, "D80",
    texts(SHOPPER_F), not(texts(SHOPPER_M, "mužský rod shoppera"))),
  rule("J02", "„spořící účet“ → správně „spořicí účet“", M, "B220",
    undefined, not(texts("spořící", "„spořící“"))),
  rule("J03", "Mezi číslem a Kč / % patří mezera („4,9 %“, „1 000 Kč“)", M, "B220",
    undefined, not(texts("\\d(Kč|%)", "číslo bez mezery před Kč/%"))),

  // A — anonymizace
  rule("A01", "V textu je datum nebo čas – jde-li o datum/čas návštěvy, odstranit", M, "X02",
    undefined, not(texts(`${W0}(\\d{1,2}\\.\\s?\\d{1,2}\\.(\\s?\\d{2,4})?|\\d{1,2}:\\d{2})(?!\\d)`, "datum nebo čas"))),
  rule("A02", "V textu je číslo účtu nebo karty – odstranit", H, "X02",
    undefined, not(texts("(?<!\\d)(\\d{2,6}-)?\\d{2,10}/\\d{4}(?!\\d)|(?<!\\d)\\d{4}[ -]?\\d{4}[ -]?\\d{4}[ -]?\\d{4}(?!\\d)", "číslo účtu/karty"))),
  rule("A03", "Text obsahoval telefon nebo e-mail (v appce už zamaskováno) – odstranit i ve zdroji", M, "X02",
    undefined, not(texts("\\[(telefon|e-mail)\\]", "zamaskovaný kontakt"))),

  // T — texty
  rule("T01", "Výplňová odpověď místo textu („-“, „.“, „x“, „nevím“, „viz výše“, „ok“, jen číslo)", H, TEXTS[0],
    undefined, all(...TEXTS.map((q) => ({ q, notFiller: true })))),
  // pole nespokojenosti A80, B230, C70 smějí mít mezi sebou stejný text (jako u RB)
  rule("T02", "Stejný text zkopírovaný do více otázek (podobnost 95 % a víc)", H, TEXTS[0],
    undefined, { texts: TEXTS, maxPairSimilarity: 0.9499, mayRepeat: DISSATISFIED }),
];

export const SCENARIOS = [
  { template: "Konkurence Akvizice", rules: AKVIZICE },
];
