import { requireUser } from "@/lib/auth/session";
import { Card } from "@/components/ui/Card";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { countVisitsWithPersonalData } from "@/lib/personalData/legacyVisits";
import { removePersonalDataFromExistingVisits } from "./actions";

// odstranění osobních údajů ze starých dat běží déle než výchozí limit
export const maxDuration = 60;

export default async function SettingsPage({ searchParams }: { searchParams: { cleaned?: string } }) {
  const user = await requireUser();

  const visitsWithPersonalData = user.isAdmin ? await countVisitsWithPersonalData() : 0;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Nastavení</h1>
        <p className="mt-1 text-sm text-slate-500">Účet a obecné volby.</p>
      </div>
      <Card className="max-w-lg">
        <h2 className="mb-4 text-sm font-semibold text-slate-900">Můj účet</h2>
        <dl className="space-y-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-500">Jméno</dt>
            <dd className="font-medium text-slate-900">{user.name ?? "—"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">E-mail</dt>
            <dd className="font-medium text-slate-900">{user.email}</dd>
          </div>
        </dl>
      </Card>

      {user.isAdmin && (
        <Card className="max-w-lg">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Osobní údaje v nahraných datech</h2>
          <p className="mb-4 text-sm text-slate-500">
            Do appky nesmí přijít žádný osobní údaj shoppera ani kontrolorky. Soubor, který má vyplněný kterýkoli ze
            sloupců MS: Firstname/Surname/Email/Phone nebo Control: Firstname/Surname/Email, appka odmítne (u všech
            projektů). Prázdné sloupce zahodí, jména v odpovědích nahradí smyšlenými (se stejnou formou kvůli kontrole
            formátu) a e-maily a telefony v textech zamaskuje.
          </p>
          {searchParams.cleaned && (
            <p className="mb-4 rounded-lg bg-brand-green-50 px-3 py-2 text-sm text-brand-green-700">
              {searchParams.cleaned}
            </p>
          )}
          {visitsWithPersonalData > 0 ? (
            <form action={removePersonalDataFromExistingVisits}>
              <p className="mb-3 text-sm font-medium text-red-700">
                Ve {visitsWithPersonalData} dříve nahraných návštěvách ještě zbývají údaje shopperů nebo kontrolorek
                (i pseudonymizované). Odstranění je nevratné.
              </p>
              <LoadingSubmitButton pendingText="Odstraňuji…">Odstranit osobní údaje z nahraných dat</LoadingSubmitButton>
            </form>
          ) : (
            <p className="text-sm text-slate-700">V nahraných datech nejsou žádné osobní údaje shopperů ani kontrolorek.</p>
          )}
        </Card>
      )}
    </div>
  );
}
