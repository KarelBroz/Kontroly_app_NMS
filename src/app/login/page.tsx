"use client";

import { useState, Suspense } from "react";
import type { FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

/**
 * Kam po přihlášení — middleware sem posílá původní adresu v ?callbackUrl=.
 * Povolené jsou jen adresy v rámci appky (žádné přesměrování na cizí web).
 */
function safeCallbackUrl(raw: string | null): string {
  if (!raw) return "/";
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return "/";
    if (url.pathname.startsWith("/login")) return "/";
    // "//evil.com" by prohlížeč při window.location.assign vzal jako jinou doménu
    if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

function LoginForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const registered = searchParams.get("registered");
  const resetDone = searchParams.get("resetDone");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    let result;
    try {
      result = await signIn("credentials", { email, password, redirect: false });
    } catch {
      setLoading(false);
      setError("Přihlášení se nezdařilo, zkus to prosím znovu.");
      return;
    }

    if (!result?.ok || result.error) {
      setLoading(false);
      // "CredentialsSignin" = špatné údaje; jiný text je hláška ze serveru
      // (např. příliš mnoho pokusů, viz src/lib/auth.ts)
      const message = result?.error;
      setError(
        !message || message === "CredentialsSignin" ? "Nesprávný e-mail nebo heslo." : message
      );
      return;
    }

    // Plné načtení stránky místo router.push + router.refresh: klientská cache
    // routeru si pamatovala přesměrování "/" → /login z doby před přihlášením
    // a refresh hned po push navigaci občas zrušil — proto bylo potřeba klikat
    // víckrát. Tlačítko zůstává ve stavu "Přihlašuji…", dokud se stránka nenačte.
    window.location.assign(safeCallbackUrl(searchParams.get("callbackUrl")));
  }

  return (
    <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-soft">
      <div className="mb-6 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Přihlášení</h1>
        <p className="mt-1 text-sm text-slate-500">Kontroly MS — NMS Market Research</p>
      </div>
      {registered && (
        <p className="mb-4 rounded-lg bg-brand-green-50 px-3 py-2 text-sm text-brand-green-700">
          Účet založen, teď se přihlas.
        </p>
      )}
      {resetDone && (
        <p className="mb-4 rounded-lg bg-brand-green-50 px-3 py-2 text-sm text-brand-green-700">
          Heslo bylo úspěšně změněno, teď se přihlas novým heslem.
        </p>
      )}
      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="email">
            E-mail
          </label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="password">
            Heslo
          </label>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-brand-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-blue-600 disabled:opacity-50"
        >
          {loading ? "Přihlašuji…" : "Přihlásit se"}
        </button>
      </form>
      <p className="mt-4 text-center text-sm">
        <Link href="/forgot-password" className="font-medium text-brand-blue-600">
          Zapomenuté heslo?
        </Link>
      </p>
      <p className="mt-4 text-center text-sm text-slate-500">
        Nemáš účet?{" "}
        <Link href="/register" className="font-medium text-brand-blue-600">
          Založit účet
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
