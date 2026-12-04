import { ShieldAlert } from "lucide-react";

/**
 * Výrazné červené upozornění u KAŽDÉHO nahrávání dat do appky — interní
 * pravidlo NMS: do appky nesmí přijít žádný osobní údaj shoppera (ani
 * externí kontrolorky). Soubor s vyplněným MS:/Control: sloupcem appka
 * odmítne (findFilledPersonalColumns v src/lib/anonymize/anonymize.ts).
 */
export function PersonalDataWarning({ className = "" }: { className?: string }) {
  return (
    <div
      role="alert"
      className={`flex gap-3 rounded-xl border-2 border-red-600 bg-red-50 px-4 py-3 text-red-800 ${className}`}
    >
      <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
      <div className="text-sm">
        <p className="text-base font-bold uppercase tracking-wide text-red-700">
          Do aplikace nesmí přijít žádný osobní údaj!
        </p>
        <p className="mt-1">
          Před nahráním odstraň ze souboru <strong>všechny osobní údaje shopperů i kontrolorek</strong> — jména,
          příjmení, e-maily a telefony.
        </p>
        <p className="mt-1">
          Sloupce <strong>MS: Firstname, MS: Surname, MS: Email, MS: Phone, Control: Firstname, Control: Surname</strong>{" "}
          a <strong>Control: Email</strong> musí být prázdné nebo v souboru úplně chybět.{" "}
          <strong>Pokud v nich bude cokoli vyplněné, appka import odmítne.</strong>
        </p>
      </div>
    </div>
  );
}

/** Povinné potvrzení u formuláře nahrávání (name="noPersonalData"). */
export function PersonalDataConfirm() {
  return (
    <label className="flex items-start gap-2 text-sm font-semibold text-red-700">
      <input
        type="checkbox"
        name="noPersonalData"
        value="yes"
        required
        className="mt-0.5 h-4 w-4 shrink-0 accent-red-600"
      />
      Potvrzuji, že soubor neobsahuje žádné osobní údaje shopperů ani kontrolorek.
    </label>
  );
}
