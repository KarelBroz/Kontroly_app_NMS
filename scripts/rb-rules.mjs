// Pravidla kontroly dat — MS Raiffeisenbank (CZ26011), tři scénáře podle
// dotazníků rb_servis.xlsx, rb_akvizice.xlsx a rb_pokladny.xlsx.
//
// Vedle těchto pravidel v appce vždy běží vestavěná kontrola pravopisu
// a data návštěvy vs. okno terénu.
//
// Skupiny:
//   D — délka návštěvy (celkový čas, čekání, jestli shopperovi připadala dlouhá)
//   R — filtrování otázek podle definice (enable/disable u odpovědí)
//   L — jasné rozpory mezi odpověďmi
//   T — nesmyslné texty (výplň, zkopírovaný text)
//   B — označení pracovníka „bankéř/bankéřka“, jeho jméno a rod (Servis, Akvizice)
//   J — jazyk a typografie nad rámec vestavěné kontroly pravopisu
//   A — anonymizace (datum, čas, čísla účtů a karet, kontakty v textech)
// HIGH = jasná chyba, MEDIUM = podezřelé, ručně ověřit.
//
// 12/2026 doplněno podle instrukcí kolegy Šimona (RB_MS_kontrola_dat_
// instrukce.md). Kde se jeho instrukce kříží s naším nastavením projektu,
// platí naše: X09 = recepce zůstává MEDIUM (L02), B130a „-“ bez volby Jiné
// zůstává chyba (R11), kontrolují se všechny importované návštěvy
// (i nedokončené), pravidla Pokladen se nemění. Opravy textů (přepis
// odpovědí) appka nedělá — nálezy jen ukazují, kde opravit.

const H = "HIGH";
const M = "MEDIUM";

// --- stavebnice podmínek (viz src/lib/rules/conditionCheck.ts) ---
const filled = (q) => ({ q, is: "filled" });
const empty = (q) => ({ q, is: "empty" });
const code = (q, ...codes) => ({ q, codeIn: codes });
const includes = (q, ...codes) => ({ q, codesInclude: codes });
const all = (...c) => ({ all: c });
const any = (...c) => ({ any: c });
const not = (c) => ({ not: c });
const iff = (a, b) => ({ iff: [a, b] });
const num = (q, min, max) => ({ q, number: { min, max } });
const matches = (q, re, label, flags) => ({ q, matches: re, label, flags });
// některá textová odpověď (kromě `except`) odpovídá výrazu; výchozí příznaky "iu"
const texts = (re, label, except, flags) => ({ textsMatch: re, label, except, flags });

const rule = (code, description, severity, questionCode, when, require) => ({
  code, description, severity, questionCode, when, require,
});

// Hodnocení délky schůzky v X11 („Přišla Vám délka schůzky přiměřená? Proč?“).
// „přiměřená“ se počítá jen bez „ne“ na začátku (nepřiměřená = dlouhá/krátká).
const X11_TOO_LONG = "nepřiměřen|neprimeren|dlouh|zdlouhav|nekonečn|nekonecn|protahoval|natahoval";
const X11_FINE = "(^|[^a-zá-ž])(přiměřen|primeren|akorát|akorat|adekvátn|adekvatn|v pořádku|v poradku|odpovídal|odpovidal)";
const X11_TOO_SHORT = "krátk|kratk|rychle odbyt|odbyl|spěch|spech|uspěchan|uspechan";

// ---------- společné pro servis a akvizici (dotazníky mají stejný základ) ----------
// Minimální celkový čas na pobočce — platí pro všechny tři scénáře.
const MIN_MINUTES = 5;

function branchRules({ scenarioCode, scenarioLabel, maxMinutes }) {
  return [
    // D — délka návštěvy
    rule("D01", `Celkový čas na pobočce (X03) není číslo v minutách, je kratší než ${MIN_MINUTES} min nebo nesmyslně dlouhý (nad 240 min)`, H, "X03",
      undefined, num("X03", MIN_MINUTES, 240)),
    rule("D02", `Celkový čas na pobočce (X03) přes obvyklých ${maxMinutes} min – ověřit`, M, "X03",
      num("X03", MIN_MINUTES, 240), num("X03", MIN_MINUTES, maxMinutes)),
    rule("D03", "Bankéř se ujal až po víc než 10 min (A30 = o8), ale celkový čas (X03) je do 10 min", H, "A30",
      all(code("A30", "o8"), num("X03", 0, 10000)), num("X03", 11)),
    rule("D04", "X11 neříká, jestli byla délka schůzky přiměřená, ani proč", M, "X11",
      undefined, all(filled("X11"), matches("X11", `${X11_TOO_LONG}|${X11_FINE}|${X11_TOO_SHORT}|(^|[^a-zá-ž])(ano|ne)([^a-zá-ž]|$)`, "hodnocení délky"))),
    rule("D05", "Shopperovi schůzka připadala dlouhá (X11), ale celkový čas (X03) je do 15 min – ověřit", M, "X11",
      all(matches("X11", X11_TOO_LONG), not(matches("X11", X11_FINE)), num("X03", 0, 10000)), num("X03", 16)),
    rule("D06", "Shopperovi schůzka připadala krátká/uspěchaná (X11), ale celkový čas (X03) je přes 60 min – ověřit", M, "X11",
      all(matches("X11", X11_TOO_SHORT), num("X03", 0, 10000)), num("X03", 0, 60)),
    rule("D07", "Shopper píše, že délka byla přiměřená (X11), ale celkový čas (X03) je přes 120 min – ověřit", M, "X11",
      all(matches("X11", X11_FINE), not(matches("X11", X11_TOO_LONG)), num("X03", 0, 10000)), num("X03", 0, 120)),

    // R — filtrování
    rule("R01", `Scénář návštěvy (X12) má být ${scenarioLabel}`, H, "X12",
      undefined, code("X12", scenarioCode)),
    rule("R02", "Důvod opakování (X05) patří jen k druhé/třetí návštěvě (X04 = o2/o4)", H, "X05",
      undefined, iff(code("X04", "o2", "o4"), filled("X05"))),
    rule("R03", "A42t (co ovlivnilo dojem z oblečení) patří jen k A42 = Ne", H, "A42t",
      undefined, iff(code("A42", "o2"), filled("A42t"))),
    rule("R04", "B402t (jiný produkt) patří jen k B402 = Jiné (o18)", H, "B402t",
      undefined, iff(includes("B402", "o18"), filled("B402t"))),
    rule("R05", "B402 = Žádný produkt (o17) se nekombinuje s jinými produkty", H, "B402",
      includes("B402", "o17"), { q: "B402", codeCount: { max: 1 } }),
    rule("R06", "B408t (účel úvěru) patří jen k B408 = Ano", H, "B408t",
      undefined, iff(code("B408", "o0"), filled("B408t"))),
    rule("R07", "B111 a B112 se hodnotí jen, když bankéř odhalil potřebu financování (B110 = Ano)", H, "B110",
      filled("B110"), iff(code("B110", "o0"), all(filled("B111"), filled("B112")))),

    // L — rozpory
    rule("L01", "Nikdo shoppera nezaregistroval (A300 = Ne), ale bankéř se ho ujal ihned (A30 = Ihned)", H, "A30",
      undefined, not(all(code("A300", "o2"), code("A30", "o0")))),
    rule("L02", "Rozhovor veden s recepcí (X09 = o8) – podle zadání se s recepcí nejedná, návštěva platná?", M, "X09",
      undefined, not(code("X09", "o8"))),
    rule("L03", "Bankéř podle D30 „určitě dobře postaral“, ale shopper se necítil chtěný (D100 = Ne) – ověřit", M, "D30",
      undefined, not(all(code("D30", "o0"), code("D100", "o2")))),
    rule("L04", "Podle D30 „určitě ne dobře postaráno“, ale shopper se cítil chtěný (D100) a chce s bankéřem jednat znovu (D110) – ověřit", M, "D30",
      undefined, not(all(code("D30", "o6"), code("D100", "o0"), code("D110", "o0")))),
  ];
}

const TEXT_RULES = (texts) => [
  rule("T01", "Výplňová odpověď místo textu („-“, „.“, „x“, „nevím“, „viz výše“, „ok“, jen číslo)", H, texts[0],
    undefined, all(...texts.map((q) => ({ q, notFiller: true })))),
  // hlásí se podobnost 95 % a víc (engine hlásí, co je NAD hranicí)
  rule("T02", "Stejný text zkopírovaný do více otázek (podobnost 95 % a víc)", H, texts[0],
    undefined, { texts, maxPairSimilarity: 0.9499 }),
];

// ---------- Šimonovy instrukce (12/2026): bankéř, jazyk, anonymizace, obsah ----------

// \p{L} = libovolné písmeno; (?<!\p{L}) / (?!\p{L}) = hranice slova i s diakritikou
const W0 = "(?<!\\p{L})";
const W1 = "(?!\\p{L})";
// bankéř (muž): bankéř, bankéře, bankéřem, bankéřovi — „bankéři“ ne (bývá množné číslo)
const BANKER_M = `${W0}bank[eé][řr](e|em|ovi)?${W1}`;
const BANKER_F = `${W0}bank[eé][řr]k(a|y|u|ou|ce|o)${W1}`;
// pracovník, se kterým shopper jednal, má být jen „bankéř/bankéřka“ — ostatní
// pracovníky (recepce, pokladna, ředitel, ostraha) nechat, proto výjimka podle okolí;
// jen jednotné číslo („všichni poradci“, „zaměstnanci pobočky“ jsou obecně v pořádku)
const OTHER_STAFF = "(?![^.!?]{0,30}(recep|poklad|ředitel|reditel|ostrah|security|vrátn|uklíze))";
const WORKER_WORDS = `${W0}(poradc(e|em)|poradkyn(ě|i|í)|pracovník(a|ovi|em|u)?|pracovnic(e|i|í)|zaměstnan(ec|ce|cem|kyn\\p{L}*)|úředník(a|em)?|úřednic\\p{L}*|referent(a|em|ka|ku|kou)?|paní|pán|pana|panem|slečn\\p{L}*|mladík\\p{L}*|mladý muž|mladá žena|mladou ženou)${W1}${OTHER_STAFF}`;
// X06: ženské příjmení (-ová, -á) — přežije i pseudonymizaci jména
const X06_FEMALE = `\\p{L}(ová|á)${W1}`;
// shopper o sobě v 1. osobě: muž / žena
const SHOPPER_M = `${W0}((jsem|bych)\\s+(se\\s+)?(byl|cítil|odcházel|chtěl|přišel|odešel|dostal|musel|měl|čekal)|(byl|cítil|odcházel|odešel|čekal)\\s+jsem)${W1}`;
const SHOPPER_F = `${W0}((jsem|bych)\\s+(se\\s+)?(byla|cítila|odcházela|chtěla|přišla|odešla|dostala|musela|měla|čekala)|(byla|cítila|odcházela|odešla|čekala)\\s+jsem)${W1}`;
const NOTHING_WRONG = "nenastala situace";

function bankerRules() {
  return [
    rule("B01", "Pracovník, se kterým shopper jednal, má být v textech jen „bankéř“ / „bankéřka“ (ne poradce, pracovnice, paní…)", M, "X06",
      undefined, not(texts(WORKER_WORDS, "jiné označení než bankéř/bankéřka", ["X06", "X02"]))),
    rule("B02", "Jméno pracovníka smí být jen v X06 – v textu ho nahradit „bankéř/bankéřka“", M, "X06",
      undefined, not({ textsMentionName: true, except: ["X06"] })),
    rule("B03", "Podle X06 jde o ženu, ale v textech je jen „bankéř“ – má být „bankéřka“ (i slovesa a zájmena)", M, "X06",
      all(matches("X06", X06_FEMALE, "ženské příjmení", "iu"), not(texts(BANKER_F))), not(texts(BANKER_M))),
    // Mužský rod z X06 nepoznáme: pseudonymizace mění křestní jména bez ohledu
    // na pohlaví a příjmení typu „Černá“ dává mužské — spolehlivé je jen -ová/-á.
    rule("B04","Rod pracovníka se v textech střídá („bankéř“ i „bankéřka“) – sjednotit podle X06", M, "X06",
      texts(BANKER_F), not(texts(BANKER_M, "„bankéř“"))),
  ];
}

function languageRules() {
  return [
    rule("J01", "Rod shoppera se v textech střídá (byl/byla, cítil/cítila…) – sjednotit", M, "D80",
      texts(SHOPPER_F), not(texts(SHOPPER_M, "mužský rod shoppera"))),
    rule("J02", "„spořící účet“ → správně „spořicí účet“", M, "B220",
      undefined, not(texts("spořící", "„spořící“"))),
    rule("J03", "Mezi číslem a Kč / % patří mezera („4,9 %“, „1 000 Kč“)", M, "B220",
      undefined, not(texts("\\d(Kč|%)", "číslo bez mezery před Kč/%"))),
    rule("J04", "Název banky se píše „Raiffeisenbank“ (dohromady, velké R)", M, "B220",
      undefined, not(texts(`${W0}(?!Raiffeisenbank${W1}|Raiffeisen\\s+stavebn)[Rr](ai|ei|aj|ej|a)f{1,2}(ei|ai|aj|ej|e|a)[sz]{1,2}en\\p{L}*(\\s+[Bb]ank\\p{L}*)?`, "chybně psaný název banky", undefined, "u"))),
    rule("J05", "Název konta s velkým písmenem (Aktivní účet, Chytrý účet, Prémiový účet) – ověřit, jestli jde o název", M, "B220",
      undefined, not(texts(`${W0}(aktivn|chytr|prémiov)\\p{L}*\\s+(účet|účtu|účtem|kont\\p{L}*)`, "název konta malým písmenem", undefined, "u"))),
    rule("J06", "Uvozovky mají být české „…“, ne rovné \"…\"", M, "B220",
      undefined, not(texts('"', "rovné uvozovky"))),
    rule("J07", "Standardní věta v polích nespokojenosti má být „Nenastala situace, se kterou bych byl nespokojený.“ / „…byla nespokojená.“", M, "A80",
      undefined, all(...["A80", "B230", "C70"].map((q) =>
        not(matches(q, "nenastala situace(?!, se kterou bych byla? nespokojen(ý|á)\\.?\\s*$)", "jiné znění standardní věty"))))),
  ];
}

function anonymizationRules() {
  return [
    rule("A01", "V textu je datum nebo čas – jde-li o datum/čas návštěvy, odstranit", M, "X02",
      undefined, not(texts(`${W0}(\\d{1,2}\\.\\s?\\d{1,2}\\.(\\s?\\d{2,4})?|\\d{1,2}:\\d{2})(?!\\d)`, "datum nebo čas"))),
    rule("A02", "V textu je číslo účtu nebo karty – odstranit", H, "X02",
      undefined, not(texts("(?<!\\d)(\\d{2,6}-)?\\d{2,10}/\\d{4}(?!\\d)|(?<!\\d)\\d{4}[ -]?\\d{4}[ -]?\\d{4}[ -]?\\d{4}(?!\\d)", "číslo účtu/karty"))),
    rule("A03", "Text obsahoval telefon nebo e-mail (v appce už zamaskováno) – odstranit i ve zdroji", M, "X02",
      undefined, not(texts("\\[(telefon|e-mail)\\]", "zamaskovaný kontakt"))),
  ];
}

// společné obsahové rozpory pro servis i akvizici
function sharedLogicRules() {
  return [
    rule("D08", "Bankéř se ujal až za 5–10 min (A30 = Do 10 minut), ale celkový čas (X03) to nepokrývá", H, "A30",
      all(code("A30", "o6"), num("X03", MIN_MINUTES, 10000)), num("X03", 6)),
    rule("L09", "Nikdo shoppera nezaregistroval (A300 = Ne), ale cítil se vítán (A301 = Ano) a a301t popisuje přivítání – ověřit", M, "A300",
      all(code("A300", "o2"), code("A301", "o0")), not(matches("a301t", "přivít|uvít|vítal|pozdrav|úsměv", "přivítání"))),
    rule("L10", "A301 a jeho zdůvodnění (a301t) si odporují – ověřit", M, "A301",
      undefined, all(
        not(all(code("A301", "o0"), matches("a301t", "^\\s*ne[\\s,.!]|necítil|nikdo (si mě )?nevšim|ignorov", "negativní zdůvodnění"))),
        not(all(code("A301", "o2"), matches("a301t", "^\\s*ano[\\s,.!]", "„Ano“ na začátku"))))),
    rule("L11", "A42 = Ne, ale A42t nepopisuje oblečení ani úpravu – ověřit", M, "A42t",
      all(code("A42", "o2"), filled("A42t")),
      matches("A42t", "obleč|oblek|oděv|úprav|uprav|účes|vlas|tetov|piercing|džín|rifl|trič|mikin|bot|tenisk|košil|sak|kravat|neht|líčen|make|ležér|sportov|šaty|sukn|kalhot|vous|parfém|zápach|špinav|pomačkan|výstřih", "oblečení/úpravu")),
    rule("L12", "Shopper se cítil chtěný (D100 = Ano), ale podle D30 o něj spíše/určitě nebylo dobře postaráno – ověřit", M, "D100",
      all(code("D100", "o0"), code("D30", "o4", "o6"), not(all(code("D30", "o6"), code("D110", "o0")))), code("D30", "o0", "o2")),
    rule("L13", "Podle D30 o shoppera nebylo dobře postaráno, ale ve všech polích nespokojenosti (A80, B230, C70) je „Nenastala situace…“", M, "D30",
      code("D30", "o4", "o6"), not(all(matches("A80", NOTHING_WRONG), matches("B230", NOTHING_WRONG), matches("C70", NOTHING_WRONG)))),
    rule("L14", "D110 a jeho zdůvodnění (D120t) si odporují – ověřit", M, "D110",
      undefined, all(
        not(all(code("D110", "o0"), matches("D120t", "^\\s*ne[\\s,.!]|nechtěl|nechci", "„ne“ / „nechtěl“"))),
        not(all(code("D110", "o2"), matches("D120t", "^\\s*ano[\\s,.!]|určitě bych|rád bych|ráda bych|chtěl bych|chtěla bych", "„ano“ / „chtěl bych“"))))),
    rule("L15", "V nespokojenosti stojí, že bankéř nenabídl žádný produkt, ale v B402 jsou produkty – ověřit", M, "B402",
      all(filled("B402"), not(includes("B402", "o17"))),
      all(...["A80", "B230", "C70"].map((q) => not(matches(q, "nenabídl\\p{L}*\\s+(mi\\s+)?(žádn|vůbec|nic)", "„nenabídl žádný…“", "iu"))))),
    rule("L16", "V nespokojenosti stojí, že se bankéř nezeptal na spokojenost, ale C42 = Ano – ověřit", M, "C42",
      code("C42", "o0"),
      all(...["A80", "B230", "C70"].map((q) => not(matches(q, "nezeptal\\p{L}*[^.!?]{0,40}spokojen", "„nezeptal se na spokojenost“", "iu"))))),
    rule("L17", "Pole „s čím jste byl/a spokojený/á“ (A70, B220, C60) obsahuje větu pro nespokojenost „Nenastala situace…“ – ověřit", M, "A70",
      undefined, all(...["A70", "B220", "C60"].map((q) => not(matches(q, NOTHING_WRONG))))),
  ];
}

// Otázky jen z dotazníku akvizice — v servisu musí být prázdné
// (B600/B601 jsou v obou, jen s jiným významem).
const AKVIZICE_ONLY = ["A150", "B500", "B501", "B502", "B503", "B504", "B300", "B50", "B117", "B119", "B130", "B130a",
  "B330", "B131", "B141", "B160", "B170", "B200", "B350", "B360", "B360t", "B602", "C80", "C80t", "C10", "C40", "C40t",
  "D10", "D20", "D60", "D70"];

const SERVIS_TEXTS = ["X02", "X11", "X05", "a301t", "A42t", "A90", "A70", "A80", "B402t", "B220", "B230", "C60", "C70", "D120t", "D80"];
const AKVIZICE_TEXTS = ["X02", "X11", "X05", "a301t", "A42t", "A90", "A70", "A80", "B130a", "B360t", "B402t", "B220", "B230", "C80t", "C60", "C70", "D120t", "D20", "D70", "D80"];
const POKLADNY_TEXTS = ["X05", "X06", "A101", "A120t", "B110t", "B140"];

const SERVIS = [
  ...branchRules({ scenarioCode: "o2", scenarioLabel: "Servisní schůzka (o2)", maxMinutes: 90 }),
  rule("R08", "Servis: chybí záminka návštěvy (X12t)", H, "X12t", undefined, filled("X12t")),
  rule("L05", "Bankéř nabízel další produkt (B601 = Ano), ale v B402 je „Žádný“", M, "B601",
    code("B601", "o0"), not(includes("B402", "o17"))),
  rule("L06", "Bankéř podle B601 další produkt nenabízel, ale v B402 jsou představené produkty", H, "B601",
    all(code("B601", "o2"), filled("B402")), includes("B402", "o17")),
  ...sharedLogicRules(),
  rule("R09", "Servis: vyplněné otázky z dotazníku akvizice (mají být prázdné)", H, "X12",
    undefined, all(...AKVIZICE_ONLY.map(empty))),
  rule("R10", "Záminka (X12t) neodpovídá zadání návštěvy (Label)", H, "X12t",
    matches("Label", "spin|aktiva|aktiviz|kart|spoř|spor|pojiš|pojis"),
    all(
      iff(matches("Label", "spin"), code("X12t", "o0")),
      iff(matches("Label", "aktiva|aktiviz"), code("X12t", "o2")),
      iff(matches("Label", "kart"), code("X12t", "o4")),
      iff(matches("Label", "spoř|spor"), code("X12t", "o10")),
      iff(matches("Label", "pojiš|pojis"), code("X12t", "o12")))),
  rule("L18", "U zapomenutého SPIN a aktivace mobilního bankovnictví musí bankéř klienta identifikovat doklady – A200 = „vše v bankovnictví bez dokladu“ je podezřelé", M, "A200",
    code("X12t", "o0", "o2"), not(code("A200", "o2"))),
  rule("L19", "A200 = „vše v bankovnictví bez dokladu“, ale text zmiňuje doklady / OP – ověřit", M, "A200",
    code("A200", "o2"), not(texts(`[Oo]bčansk|${W0}OP${W1}|[Dd]oklad|[Pp]růkaz|[Pp]as${W1}`, "doklady", undefined, "u"))),
  rule("L20", "Požadavek se podle B600 vyřešil, ale text píše, že vyřešen nebyl – ověřit", M, "B600",
    code("B600", "o0"), not(texts("nevyřeš|nebyl\\p{L}*\\s+vyřešen|nepodařilo\\s+(se\\s+)?vyřešit|nevyříz", "nevyřešený požadavek"))),
  rule("L21", "Požadavek se podle B600 nevyřešil, ale B230 i C70 nemají výtku („Nenastala situace…“) – doplnit, co se nevyřešilo", M, "B600",
    code("B600", "o2"), not(all(matches("B230", NOTHING_WRONG), matches("C70", NOTHING_WRONG)))),
  rule("L22", "Přiměřený tah na branku (C90 = Ano), přestože bankéř žádný produkt nenabídl (B601 = Ne, B402 = Žádný) – ověřit", M, "C90",
    all(code("B601", "o2"), includes("B402", "o17")), not(code("C90", "o0"))),
  rule("L23", "Bankéř podle C100 připomněl komunikační kanály, ale žádný text je nezmiňuje – ověřit", M, "C100",
    code("C100", "o0"), texts("aplikac|internet|bankovnictv|web|stránk|call\\s?centr|infolink|linku|telefon|chat|e-mail|mail|kontakt|vizitk|další postup|schůzk|online|touchpoint", "kontaktní kanály")),
  ...bankerRules(),
  ...languageRules(),
  ...anonymizationRules(),
  ...TEXT_RULES(SERVIS_TEXTS),
];

const AKVIZICE = [
  ...branchRules({ scenarioCode: "o0", scenarioLabel: "Akviziční schůzka (o0)", maxMinutes: 120 }),
  rule("R08", "Akvizice: záminka (X12t) patří jen k servisu – má být prázdná", H, "X12t", undefined, empty("X12t")),
  rule("R09", "B170 (benefit kreditní karty) se hodnotí jen, když bankéř kartu nabídl (B160 = Ano)", H, "B170",
    filled("B160"), iff(code("B160", "o0"), filled("B170"))),
  rule("R10", "B360t (odhalený potenciál) patří jen k B360 = Ano", H, "B360t",
    undefined, iff(code("B360", "o0"), filled("B360t"))),
  rule("R11", "B130a (jiné pomůcky) patří jen k B130 = Jiné (o12)", H, "B130a",
    undefined, iff(includes("B130", "o12"), filled("B130a"))),
  rule("R12", "B130 = Žádnou jinou pomůcku (o10) se nekombinuje s pomůckami", H, "B130",
    includes("B130", "o10"), { q: "B130", codeCount: { max: 1 } }),
  rule("R13", "B504 = Nic z toho neproběhlo (o10) se nekombinuje s otevřenými tématy", H, "B504",
    includes("B504", "o10"), { q: "B504", codeCount: { max: 1 } }),
  rule("R14", "B601 a B602 se hodnotí jen, když se bankéř zmínil o doporučení (B600 = Ano)", H, "B600",
    filled("B600"), iff(code("B600", "o0"), all(filled("B601"), filled("B602")))),
  rule("R15", "C80t (navržené řešení) patří jen k C80 = Ano", H, "C80t",
    undefined, iff(code("C80", "o0"), filled("C80t"))),
  rule("R16", "C40t (komu předal kontakt) patří jen k předanému kontaktu (C40 ≠ Ne)", H, "C40t",
    filled("C40"), iff(not(code("C40", "o12")), filled("C40t"))),
  rule("R17", "C40t = Pouze na sebe (o0) se nekombinuje s dalšími kanály", H, "C40t",
    includes("C40t", "o0"), { q: "C40t", codeCount: { max: 1 } }),
  rule("L05", "Kreditní karta je v B402 (o6), ale podle B160 ji bankéř nenabídl", H, "B160",
    includes("B402", "o6"), not(code("B160", "o2"))),
  rule("L06", "Bankéř podle B160 nabídl kreditní kartu, ale v B402 chybí (o6) – ověřit", M, "B160",
    all(code("B160", "o0"), filled("B402")), includes("B402", "o6")),
  rule("L07", "Bankéř nabídl řešení nad rámec účtu (C80 = Ano), ale v B402 je „Žádný“ produkt", H, "C80",
    code("C80", "o0"), not(includes("B402", "o17"))),
  rule("L08", "Žádný prodejní tlak (B200 = o4), ale bankéř měl tah na branku (C90 = Ano) – ověřit", M, "B200",
    undefined, not(all(code("B200", "o4"), code("C90", "o0")))),
  ...sharedLogicRules(),
  rule("R18", "Akvizice: vyplněné otázky z dotazníku servisu (A200, C100 mají být prázdné)", H, "X12",
    undefined, all(empty("A200"), empty("C100"))),
  rule("R19", "Bankéř ukázal web / leták s kontakty na banku (C40 = o8/o10), ale v C40t je „Pouze na sebe“", H, "C40t",
    code("C40", "o8", "o10"), not(includes("C40t", "o0"))),
  rule("L24", "Vysoký prodejní tlak (B200 = o0), ale tah na branku nepřiměřený (C90 = Ne) – ověřit", M, "B200",
    undefined, not(all(code("B200", "o0"), code("C90", "o2")))),
  rule("L25", "Text popisuje tlačení do obchodu, ale B200 = Žádný prodejní tlak – ověřit", M, "B200",
    code("B200", "o4"), not(texts("tlačil|nátlak|vnucoval|dotlač|tlak na|naléhal", "prodejní tlak"))),
  rule("L26", "B408 = Ano (varianta k řešení úvěrů), ale v B402 ani v textech není úvěr – ověřit", M, "B408",
    code("B408", "o0"), any(includes("B402", "o10", "o12", "o16"), texts("úvěr|půjč|hypot|refinanc|konsolid", "úvěr"))),
  rule("L27", "B360t má popsat potenciál obchodu (úvěr, spoření, investice, pojištění…), ne jen další schůzku / vizitku", M, "B360t",
    all(filled("B360t"), matches("B360t", "schůzk|vizitk|kontakt")),
    matches("B360t", "úvěr|půjč|hypot|spoř|invest|pojiš|bydl|kart|fond|penz|DIP|refinanc|konsolid|podnik|účet|účt|zhodnoc", "produkt")),
  rule("L28", "B504: bankéř otevřel spoření, ale žádný text spoření nezmiňuje – ověřit", M, "B504",
    includes("B504", "o0"), texts("spoř|spor", "spoření")),
  rule("L29", "B504: bankéř otevřel úvěry, ale žádný text úvěr nezmiňuje – ověřit", M, "B504",
    includes("B504", "o2"), texts("úvěr|půjč|hypot|financ", "úvěr")),
  rule("L30", "B504: bankéř otevřel bydlení, ale žádný text bydlení nezmiňuje – ověřit", M, "B504",
    includes("B504", "o4"), texts("bydl|hypot|byt|dům|domu|nemovit|rekonstr", "bydlení")),
  rule("L31", "B504: bankéř otevřel pojištění, ale žádný text pojištění nezmiňuje – ověřit", M, "B504",
    includes("B504", "o6"), texts("pojiš|pojis", "pojištění")),
  rule("L32", "B504: bankéř použil Kvadranty, ale žádný text je nezmiňuje – ověřit", M, "B504",
    includes("B504", "o8"), texts("kvadrant", "Kvadranty")),
  rule("L33", "B141 = Aktivní účet, ale texty jmenují jen jiné konto – ověřit", M, "B141",
    all(code("B141", "o0"), texts(`${W0}(chytr|prémiov)\\p{L}*\\s+(účet|účt|kont)`)), texts(`${W0}aktivn\\p{L}*\\s+(účet|účt|kont)`, "Aktivní účet")),
  rule("L34", "B141 = Chytrý účet, ale texty jmenují jen jiné konto – ověřit", M, "B141",
    all(code("B141", "o2"), texts(`${W0}(aktivn|prémiov)\\p{L}*\\s+(účet|účt|kont)`)), texts(`${W0}chytr\\p{L}*\\s+(účet|účt|kont)`, "Chytrý účet")),
  rule("L35", "B141 = Prémiový účet, ale texty jmenují jen jiné konto – ověřit", M, "B141",
    all(code("B141", "o4"), texts(`${W0}(aktivn|chytr)\\p{L}*\\s+(účet|účt|kont)`)), texts(`${W0}prémiov\\p{L}*\\s+(účet|účt|kont)`, "Prémiový účet")),
  rule("L36", "D10 a jeho zdůvodnění (D20) si odporují – ověřit", M, "D10",
    undefined, all(
      not(all(code("D10", "o0"), matches("D20", "^\\s*ne[\\s,.!]|neuzavřel|nezaložil|nešel bych|nechtěl", "„ne“ / „neuzavřel bych“"))),
      not(all(code("D10", "o2"), matches("D20", "^\\s*ano[\\s,.!]|určitě bych|rád bych|ráda bych", "„ano“ / „určitě bych“"))))),
  rule("L37", "D60 (úsilí) a jeho zdůvodnění (D70) si odporují – ověřit", M, "D60",
    undefined, all(
      not(all(code("D60", "o0", "o2"), matches("D70", "(?<!ne)složit|(?<!ne)komplikovan|(?<!ne)náročn|zdlouhav|byrokra", "složitý proces"))),
      not(all(code("D60", "o6", "o8"), matches("D70", "jednoduch|snadn|bez problém|nenáročn|nesložit|hladce", "jednoduchý proces"),
        not(matches("D70", "(?<!ne)složit|(?<!ne)náročn")))))),
  rule("L38", "Podle textu bankéř nepředal kontakt, ale C40 ≠ Ne – ověřit", M, "C40",
    all(filled("C40"), not(code("C40", "o12"))),
    all(...["A80", "B230", "C70"].map((q) => not(matches(q, "nepředal\\p{L}*[^.!?]{0,30}(kontakt|vizitk)|nedal\\p{L}*[^.!?]{0,20}(kontakt|vizitk)|žádn\\p{L}*\\s+(kontakt|vizitk)", "„nepředal kontakt“", "iu"))))),
  ...bankerRules(),
  ...languageRules(),
  ...anonymizationRules(),
  ...TEXT_RULES(AKVIZICE_TEXTS),
];

const POKLADNY = [
  // D — délka návštěvy (X01 celkem, X02 čekání, A140 vyřízení u pokladny)
  rule("D01", `Celkový čas na pobočce (X01) není číslo v minutách, je kratší než ${MIN_MINUTES} min nebo nesmyslně dlouhý (nad 180 min)`, H, "X01",
    undefined, num("X01", MIN_MINUTES, 180)),
  rule("D02", "Celkový čas na pobočce (X01) přes 60 min – ověřit", M, "X01",
    num("X01", MIN_MINUTES, 180), num("X01", MIN_MINUTES, 60)),
  rule("D03", "Čekání na pokladnu (X02) není číslo v minutách", H, "X02",
    undefined, num("X02", 0, 180)),
  rule("D04", "Vyřízení u pokladny (A140) není číslo v minutách", H, "A140",
    undefined, num("A140", 0, 180)),
  rule("D05", "Čekání (X02) je delší než celý čas na pobočce (X01)", H, "X02",
    undefined, { q: "X02", atMostSumOf: ["X01"] }),
  rule("D06", "Vyřízení u pokladny (A140) je delší než celý čas na pobočce (X01)", H, "A140",
    undefined, { q: "A140", atMostSumOf: ["X01"] }),
  rule("D07", "Čekání (X02) + vyřízení (A140) je o víc než 5 min delší než celý čas na pobočce (X01)", M, "X01",
    undefined, { q: "X02", alsoAdd: ["A140"], atMostSumOf: ["X01"], plus: 5 }),
  rule("D08", "Před shopperem nikdo nečekal (X03 = 0), ale čekání (X02) trvalo přes 10 min – ověřit", M, "X02",
    all(num("X03", 0, 0), num("X02", 0, 10000)), num("X02", 0, 10)),

  // R — filtrování
  rule("R01", "Důvod opakování (X05) patří jen k druhé/třetí návštěvě (X04 = o2/o4)", H, "X05",
    undefined, iff(code("X04", "o2", "o4"), filled("X05"))),
  rule("R02", "A110 (kopie potvrzení) se hodnotí jen, když pokladník bankovku zadržel (A100 = o2)", H, "A110",
    filled("A100"), iff(code("A100", "o2"), filled("A110"))),
  rule("R03", "A120 (kam odkázal) se hodnotí jen, když pokladník odkázal jinam (A100 = o4)", H, "A120",
    filled("A100"), iff(code("A100", "o4"), filled("A120"))),
  rule("R04", "A120t (kam jinam) patří jen k A120 = Jinam (o6)", H, "A120t",
    undefined, iff(includes("A120", "o6"), filled("A120t"))),
  rule("R05", "Chybí popis průběhu jednání u pokladny (A101) – povinný i u „Jiné“", H, "A101",
    filled("A100"), filled("A101")),

  // L — rozpory
  rule("L01", "Pokladník byl spíše/určitě nevstřícný (B110), ale shopper se cítil jako vítaný zákazník (B130 = Ano) – ověřit", M, "B110",
    undefined, not(all(code("B110", "o4", "o6"), code("B130", "o0")))),
  rule("L02", "Pokladník byl určitě vstřícný (B110 = o0), ale shopper se necítil vítaný (B130 = Ne) – ověřit", M, "B110",
    undefined, not(all(code("B110", "o0"), code("B130", "o2")))),
  ...TEXT_RULES(POKLADNY_TEXTS),
];

export const SCENARIOS = [
  { template: "RB Servis", rules: SERVIS },
  { template: "RB Akvizice", rules: AKVIZICE },
  { template: "RB Pokladny", rules: POKLADNY },
];
