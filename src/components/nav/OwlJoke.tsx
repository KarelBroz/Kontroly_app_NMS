"use client";

import { useState } from "react";
import { OWL_JOKES } from "./owlJokes";

/**
 * Sova s brýlemi, která kouká zpoza čáry ve spodní části menu. Vedle ní
 * bublina s otázkou — po kliknutí řekne jeden náhodný vtip (owlJokes.ts)
 * a tím interakce končí. Stav se nikam neukládá, takže po obnovení stránky
 * se zeptá znovu. Vtip se losuje až po kliknutí (ne při vykreslení), ať
 * se serverové a klientské vykreslení neliší.
 */
export function OwlJoke() {
  const [joke, setJoke] = useState<string | null>(null);

  return (
    <div className="flex items-end gap-1.5 px-4 pt-2">
      {/* výřez — spodní hrana = čára pod ním, sova "vykukuje" zpoza ní */}
      <div className="h-[58px] w-[72px] shrink-0 overflow-hidden" aria-hidden="true">
        <OwlSvg className="h-auto w-[72px]" />
      </div>

      <div className="relative mb-7 min-w-0 flex-1">
        {joke ? (
          <p
            className="rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-3 py-2 text-xs leading-snug text-slate-700 shadow-soft"
            role="status"
          >
            {joke}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setJoke(OWL_JOKES[Math.floor(Math.random() * OWL_JOKES.length)])}
            className="rounded-2xl rounded-bl-sm border border-brand-blue-200 bg-brand-blue-50 px-3 py-2 text-left text-xs font-medium text-brand-blue-700 shadow-soft transition-colors hover:border-brand-blue-300 hover:bg-brand-blue-100"
          >
            Chceš říct vtip?
          </button>
        )}
      </div>
    </div>
  );
}

function OwlSvg({ className }: { className?: string }) {
  const feather = "#8b5e3c";
  const featherDark = "#6f4a2f";
  const face = "#f3e3cf";
  const frame = "#1e293b";

  return (
    <svg viewBox="0 0 64 72" className={className} xmlns="http://www.w3.org/2000/svg">
      {/* ušní pírka */}
      <path d="M10 26 L13 6 L25 18 Z" fill={featherDark} />
      <path d="M54 26 L51 6 L39 18 Z" fill={featherDark} />
      {/* tělo a hlava */}
      <ellipse cx="32" cy="56" rx="24" ry="22" fill={feather} />
      <ellipse cx="32" cy="33" rx="24" ry="19" fill={feather} />
      {/* bříško */}
      <ellipse cx="32" cy="60" rx="14" ry="14" fill="#d9b48f" />
      {/* obličejové terče */}
      <circle cx="22" cy="33" r="10.5" fill={face} />
      <circle cx="42" cy="33" r="10.5" fill={face} />
      {/* oči (mrkají) */}
      <g className="owl-blink">
        <circle cx="22" cy="33" r="4.2" fill={frame} />
        <circle cx="42" cy="33" r="4.2" fill={frame} />
        <circle cx="23.4" cy="31.6" r="1.3" fill="#fff" />
        <circle cx="43.4" cy="31.6" r="1.3" fill="#fff" />
      </g>
      {/* brýle */}
      <circle cx="22" cy="33" r="8.5" fill="rgba(255,255,255,0.18)" stroke={frame} strokeWidth="2.2" />
      <circle cx="42" cy="33" r="8.5" fill="rgba(255,255,255,0.18)" stroke={frame} strokeWidth="2.2" />
      <path d="M30.5 32 Q32 30 33.5 32" stroke={frame} strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M13.5 32 L8.5 30 M50.5 32 L55.5 30" stroke={frame} strokeWidth="2" strokeLinecap="round" />
      {/* zobák */}
      <path d="M29 41 L35 41 L32 47 Z" fill="#f59e0b" />
    </svg>
  );
}
