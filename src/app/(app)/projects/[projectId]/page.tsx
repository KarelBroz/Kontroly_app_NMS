import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Layers, AlertTriangle, Settings, FileText, Plus, Trash2 } from "lucide-react";
import { ConfirmSubmitButton } from "@/components/ui/ConfirmSubmitButton";
import { NewWaveDialog } from "@/components/waves/NewWaveDialog";
import { createWave, createScenarioTemplate, deleteWave } from "./actions";
import { isProjectCodeStale, suggestedProjectCode } from "@/lib/projectCode";
import { requireUser } from "@/lib/auth/session";
import { formatWavePeriod } from "@/lib/waves/months";
import { count } from "@/lib/plural";

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: { projectId: string };
  searchParams: { error?: string };
}) {
  await requireUser();

  const project = await prisma.project.findUnique({
    where: { id: params.projectId },
    include: {
      scenarioTemplates: { orderBy: { name: "asc" }, include: { _count: { select: { scenarios: true } } } },
      waves: {
        orderBy: { createdAt: "desc" },
        // jen počty — dřív se kvůli číslu na dlaždici načítala ID všech návštěv
        include: { _count: { select: { visits: true, importBatches: true, scenarios: true } } },
      },
    },
  });

  if (!project) notFound();

  const stale = project.code ? isProjectCodeStale(project.code) : false;
  const suggested = project.code ? suggestedProjectCode(project.code) : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-brand-blue-600">
            <Link href="/projects">← Projekty</Link>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{project.name}</h1>
            {project.code && <Badge tone="blue">Intranet: {project.code}</Badge>}
            {[project.navigatorCode, ...project.navigatorCodesExtra].filter(Boolean).length > 0 && (
              <Badge tone="purple">
                Navigátor: {[project.navigatorCode, ...project.navigatorCodesExtra].filter(Boolean).join(", ")}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500">{project.client}</p>
          {(project.projectManager || project.accountManager) && (
            <p className="mt-1 text-sm text-slate-500">
              {project.projectManager && <>PM: {project.projectManager}</>}
              {project.projectManager && project.accountManager && " · "}
              {project.accountManager && <>AM: {project.accountManager}</>}
            </p>
          )}
          {project.description && <p className="mt-2 max-w-2xl text-sm text-slate-600">{project.description}</p>}
        </div>
        <Link
          href={`/projects/${project.id}/settings`}
          className="flex items-center gap-2 rounded-xl bg-brand-blue-500 px-3.5 py-2.5 text-sm font-medium text-white shadow-soft transition-colors hover:bg-brand-blue-600"
        >
          <Settings className="h-4 w-4" />
          Upravit projekt
        </Link>
      </div>

      {stale && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Kód projektu Intranet <strong>{project.code}</strong> pravděpodobně potřebuje aktualizaci na nový rok
            {suggested && (
              <>
                {" "}
                — navrhovaný nový kód: <strong>{suggested}</strong>
              </>
            )}
            . Kontrola je ruční — pokud to sedí, uprav kód přes "Upravit projekt" vpravo nahoře.
          </p>
        </div>
      )}

      {searchParams.error && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{searchParams.error}</p>
      )}

      <section>
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Vlny</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <NewWaveDialog action={createWave.bind(null, project.id)} />
          {project.waves.map((wave) => {
            const period = formatWavePeriod(wave);
            return (
              <Card key={wave.id} className="relative flex h-full flex-col">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-green-50 text-brand-green-600">
                    <Layers className="h-5 w-5" />
                  </div>
                  {/* z-10, aby zůstalo klikatelné nad "roztaženým" odkazem karty níže */}
                  <div className="relative z-10 flex items-center gap-1">
                    <Link
                      href={`/projects/${project.id}/waves/${wave.id}/settings`}
                      className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      title="Upravit vlnu"
                    >
                      <Settings className="h-4 w-4" />
                      Upravit vlnu
                    </Link>
                    <form action={deleteWave.bind(null, project.id, wave.id)}>
                      <ConfirmSubmitButton
                        type="submit"
                        confirmMessage={
                          wave._count.visits > 0 || wave._count.importBatches > 0
                            ? `Opravdu smazat vlnu "${wave.name}"? Spolu s ní zmizí ${count(wave._count.visits, "návštěva", "návštěvy", "návštěv")}, ${count(wave._count.importBatches, "import", "importy", "importů")}, všechny nálezy, scénáře a jejich pravidla. Nejde to vrátit.`
                            : `Opravdu smazat vlnu "${wave.name}" i s jejími scénáři a pravidly? Nejde to vrátit.`
                        }
                        className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Smazat vlnu"
                      >
                        <Trash2 className="h-4 w-4" />
                        Smazat vlnu
                      </ConfirmSubmitButton>
                    </form>
                  </div>
                </div>
                <h3 className="truncate font-semibold text-slate-900" title={wave.name}>
                  {wave.name}
                </h3>
                {/* řádek s obdobím je vždy, i prázdný — ať jsou karty vln v mřížce souměrné */}
                <p className="mt-1 h-5 truncate text-sm text-slate-500">{period ?? "\u00a0"}</p>
                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  {wave._count.scenarios === 0 ? (
                    <Badge tone="amber">Chybí scénář</Badge>
                  ) : (
                    <Badge tone="neutral">{count(wave._count.scenarios, "scénář", "scénáře", "scénářů")}</Badge>
                  )}
                  <Badge tone="neutral">{count(wave._count.visits, "návštěva", "návštěvy", "návštěv")}</Badge>
                  <Badge tone="neutral">{count(wave._count.importBatches, "import", "importy", "importů")}</Badge>
                </div>
                {/* "roztažený" odkaz — celá dlaždice vede do vlny, kromě prvků s vlastním z-index */}
                <Link
                  href={`/projects/${project.id}/waves/${wave.id}`}
                  className="absolute inset-0"
                  aria-label={`Otevřít vlnu ${wave.name}`}
                />
              </Card>
            );
          })}
        </div>
      </section>

      <section>
        <div className="mb-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Šablony scénářů</h2>
          <p className="mt-1 text-sm text-slate-500">
            Typy návštěv v projektu (např. Akvizice, Servis). Ve vlně z nich vybíráš scénáře a každý má vlastní
            kontroly.
          </p>
        </div>
        <Card className="divide-y divide-slate-100 p-0">
          {project.scenarioTemplates.length === 0 ? (
            <p className="px-6 py-4 text-sm text-slate-500">Zatím žádná šablona.</p>
          ) : (
            project.scenarioTemplates.map((template) => {
              const used = template._count.scenarios;
              return (
                <div key={template.id} className="flex items-center gap-3 px-6 py-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-blue-50 text-brand-blue-600">
                    <FileText className="h-4 w-4" />
                  </div>
                  <p className="flex-1 truncate text-sm font-medium text-slate-900">{template.name}</p>
                  <Badge tone={used > 0 ? "neutral" : "amber"}>
                    {used > 0 ? `Ve vlnách: ${used}` : "Zatím v žádné vlně"}
                  </Badge>
                </div>
              );
            })
          )}
          <form
            action={createScenarioTemplate.bind(null, project.id)}
            className="flex flex-wrap items-center gap-3 bg-slate-50/60 px-6 py-3.5"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-300 text-slate-400">
              <Plus className="h-4 w-4" />
            </div>
            <Input
              name="templateName"
              placeholder="Název nové šablony, např. Konkurence Servis"
              aria-label="Název nové šablony scénáře"
              required
              className="min-w-[220px] flex-1 bg-white"
            />
            <Button type="submit" variant="secondary">
              Přidat šablonu
            </Button>
          </form>
        </Card>
      </section>
    </div>
  );
}
