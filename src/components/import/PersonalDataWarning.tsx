import { ShieldAlert } from "lucide-react";

const PERSONAL_COLUMNS = [
  "MS: Firstname",
  "MS: Surname",
  "MS: Email",
  "MS: Phone",
  "Control: Firstname",
  "Control: Surname",
  "Control: Email",
];

/**
 * Upozornění u KAŽDÉHO nahrávání dat do appky — interní pravidlo NMS: do
 * appky nesmí přijít žádný osobní údaj shoppera (ani externí kontrolorky).
 * Soubor s vyplněným MS:/Control: sloupcem appka odmítne
 * (findFilledPersonalColumns v src/lib/anonymize/anonymize.ts).
 * Záměrně jen jemně červené (tenký rámeček, světlé pozadí), ať nepřebíjí
 * zbytek stránky — dřív to byl křiklavý blok s tlustým rámečkem.
 */
export function PersonalDataWarning({ className = "" }: { className?: string }) {
  return (
    <div
      role="note"
      className={`flex gap-3 rounded-xl border border-red-200 bg-red-50/50 px-4 py-3 text-sm text-slate-600 ${className}`}
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
      <div>
        <p className="font-medium text-red-700">Do aplikace nesmí přijít žádný osobní údaj shopperů ani kontrolorek.</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Tyto sloupce musí být prázdné nebo v souboru chybět, jinak appka import odmítne:{" "}
          {PERSONAL_COLUMNS.map((col, i) => (
            <span key={col}>
              <span className="whitespace-nowrap font-medium text-slate-600">{col}</span>
              {i < PERSONAL_COLUMNS.length - 1 ? ", " : "."}
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}

/** Povinné potvrzení u formuláře nahrávání (name="noPersonalData"). */
export function PersonalDataConfirm() {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-600">
      <input
        type="checkbox"
        name="noPersonalData"
        value="yes"
        required
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
      />
      Potvrzuji, že soubor neobsahuje žádné osobní údaje shopperů ani kontrolorek.
    </label>
  );
}
