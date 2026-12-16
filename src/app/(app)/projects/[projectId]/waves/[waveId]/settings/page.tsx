import type { ReactNode } from "react";
import { count } from "@/lib/plural";
import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { LoadingSubmitButton } from "@/components/ui/LoadingSubmitButton";
import { ConfirmSubmitButton } from "@/components/ui/ConfirmSubmitButton";
import { CalendarDays, ChevronDown, Clock, FileText, ListChecks, Trash2 } from "lucide-react";
import { RULE_TYPE_LABELS } from "@/lib/rules/labels";
import { buildQuestionLabels, questionText } from "@/lib/rules/questionLabels";
import { RuleTypeField } from "@/components/rules/RuleTypeField";
import { AddScenarioDialog } from "@/components/waves/AddScenarioDialog";
import { MonthPeriodPicker } from "@/components/waves/MonthPeriodPicker";
import { formatWavePeriod } from "@/lib/waves/months";
import {
  updateWaveInfo,
  addScenario,
  createTemplateAndAddScenario,
  updateScenarioSettings,
  removeScenario,
  createRule,
  deleteRule,
  bulkCreateRules,
} from "../actions";
import { requireUser } from "@/lib/auth/session";

const WEEKDAYS = [
  { day: 1, label: "Pondělí", short: "Po" },
  { day: 2, label: "Úterý", short: "Út" },
  { day: 3, label: "Středa", short: "St" },
  { day: 4, label: "Čtvrtek", short: "Čt" },
  { day: 5, label: "Pátek", short: "Pá" },
  { day: 6, label: "Sobota", short: "So" },
  { day: 7, label: "Neděle", short: "Ne" },
];

interface WeeklyWindowShape {
  day: number;
  startHour: number;
  endHour: number;
}

interface ScenarioDataShape {
  windowStart?: string;
  windowEnd?: string;
  weeklyWindows?: WeeklyWindowShape[];
  skipIfNoRealDate?: boolean;
}

const HOUR_INPUT_CLASS =
  "w-16 rounded-lg border border-slate-200 px-2 py-1 text-sm focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100";

/** "2026-12-01..." → "1. 12. 2026" */
function formatDay(iso?: string): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return `${d}. ${m}. ${y}`;
}

function SectionHeading({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof CalendarDays;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-start gap-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-blue-500" />
      <div>
        <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
        {children && <p className="mt-0.5 text-xs text-slate-500">{children}</p>}
      </div>
    </div>
  );
}

export default async function WaveSettingsPage({
  params,
  searchParams,
}: {
  params: { projectId: string; waveId: string };
  searchParams: { error?: string };
}) {
  await requireUser();

  const wave = await prisma.wave.findUnique({
    where: { id: params.waveId },
    include: {
      project: { include: { scenarioTemplates: { orderBy: { name: "asc" } } } },
      scenarios: {
        orderBy: { createdAt: "asc" },
        include: {
          scenarioTemplate: true,
          rules: { orderBy: { createdAt: "asc" } },
          _count: { select: { visits: true } },
        },
      },
    },
  });

  if (!wave || wave.projectId !== params.projectId) notFound();

  const attachedTemplateIds = new Set(wave.scenarios.map((s) => s.scenarioTemplateId));
  const availableTemplates = wave.project.scenarioTemplates.filter((t) => !attachedTemplateIds.has(t.id));

  const otherScenarios = await prisma.scenario.findMany({
    where: { wave: { projectId: wave.projectId } },
    include: { scenarioTemplate: true, wave: true },
    orderBy: { createdAt: "desc" },
  });

  // Znění otázek (název sloupce "KÓD: znění") z dat jedné návštěvy každého
  // scénáře — scénář bez vlastních návštěv (např. nový/zatím prázdný) si vezme
  // znění z jiného scénáře vlny, otázky bývají stejné.
  const questionLabelsByScenario = new Map<string, Map<string, string>>();
  await Promise.all(
    wave.scenarios.map(async (s) => {
      const visit = await prisma.visit.findFirst({
        where: { scenarioId: s.id },
        orderBy: { updatedAt: "desc" },
        select: { data: true },
      });
      if (visit) questionLabelsByScenario.set(s.id, buildQuestionLabels(visit.data as Record<string, unknown>));
    })
  );
  const fallbackLabels = Array.from(questionLabelsByScenario.values())[0];
  if (fallbackLabels) {
    for (const s of wave.scenarios) {
      if (!questionLabelsByScenario.has(s.id)) questionLabelsByScenario.set(s.id, fallbackLabels);
    }
  }

  const period = formatWavePeriod(wave);
  const addScenarioDialogProps = {
    templates: availableTemplates.map((t) => ({ id: t.id, label: t.name })),
    copySources: otherScenarios.map((s) => ({ id: s.id, label: `${s.scenarioTemplate.name} (${s.wave.name})` })),
    addAction: addScenario.bind(null, wave.projectId, wave.id),
    createAction: createTemplateAndAddScenario.bind(null, wave.projectId, wave.id),
  };

  return (
    <div className="space-y-10">
      <div>
        <p className="text-sm font-medium text-brand-blue-600">
          <Link href={`/projects/${wave.projectId}/waves/${wave.id}`}>← {wave.name}</Link>
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Nastavení vlny</h1>
        <p className="mt-1 text-sm text-slate-500">
          {wave.project.name} · {wave.name}
          {period && <> · {period}</>}
        </p>
      </div>

      {searchParams.error && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{searchParams.error}</p>
      )}

      {/* ---------- Scénáře ---------- */}
      <section>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              Scénáře{wave.scenarios.length > 0 && ` (${wave.scenarios.length})`}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Každý scénář má vlastní termín terénu a vlastní pravidla kontroly.
            </p>
          </div>
        </div>

        {wave.scenarios.length === 0 ? (
          <AddScenarioDialog {...addScenarioDialogProps} prominent />
        ) : (
          <div className="space-y-6">
            {wave.scenarios.map((scenario) => {
              const data = (scenario.data as ScenarioDataShape | null) ?? null;
              const start = formatDay(data?.windowStart);
              const end = formatDay(data?.windowEnd);
              const weekly = data?.weeklyWindows ?? [];
              const activeRules = scenario.rules.filter((r) => r.isActive).length;
              const labels = questionLabelsByScenario.get(scenario.id) ?? new Map<string, string>();
              const weeklySummary =
                weekly.length > 0
                  ? WEEKDAYS.filter((w) => weekly.some((x) => x.day === w.day))
                      .map((w) => w.short)
                      .join(", ")
                  : "nenastaveno";

              return (
                <Card key={scenario.id} className="p-0">
                  {/* hlavička scénáře */}
                  <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 px-6 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-blue-50 text-brand-blue-600">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-base font-semibold text-slate-900">
                        {scenario.scenarioTemplate.name}
                      </h3>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {start || end ? (
                          <Badge tone="blue">
                            Terén {start ?? "…"} – {end ?? "…"}
                          </Badge>
                        ) : (
                          <Badge tone="amber">Termín terénu nenastaven</Badge>
                        )}
                        <Badge tone={scenario.rules.length > 0 ? "neutral" : "amber"}>
                          {scenario.rules.length > 0
                            ? `Aktivní pravidla: ${activeRules} z ${scenario.rules.length}`
                            : "Zatím bez pravidel"}
                        </Badge>
                        <Badge tone="neutral">{count(scenario._count.visits, "návštěva", "návštěvy", "návštěv")}</Badge>
                      </div>
                    </div>
                    {scenario._count.visits === 0 && (
                      <form action={removeScenario.bind(null, wave.projectId, wave.id, scenario.id)}>
                        <ConfirmSubmitButton
                          type="submit"
                          confirmMessage={`Opravdu smazat scénář "${scenario.scenarioTemplate.name}" z této vlny i s jeho pravidly?`}
                          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                          Smazat scénář
                        </ConfirmSubmitButton>
                      </form>
                    )}
                  </div>

                  {/* Jeden formulář pro celý scénář — Start/Konec terénu, týdenní rozvrh i aktivita
                      pravidel se uloží najednou tlačítkem "Uložit scénář" dole. Přidání/smazání
                      pravidla používá formAction na jinou akci (createRule/deleteRule), takže
                      proběhne okamžitě bez ohledu na to, co je zrovna rozepsané v ostatních polích. */}
                  <form
                    action={updateScenarioSettings.bind(null, wave.projectId, wave.id, scenario.id)}
                    className="divide-y divide-slate-100"
                  >
                    {/* termín terénu */}
                    <div className="px-6 py-5">
                      <SectionHeading icon={CalendarDays} title="Termín terénu">
                        Datum a čas návštěvy (sloupec &quot;RealDate&quot;) se proti tomuhle oknu kontroluje
                        automaticky u každého importu. Bere se celý den — od 0:00 prvního do 23:59 posledního.
                      </SectionHeading>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <Label htmlFor={`windowStart-${scenario.id}`}>Start terénu</Label>
                          <Input
                            id={`windowStart-${scenario.id}`}
                            name="windowStart"
                            type="date"
                            defaultValue={data?.windowStart?.slice(0, 10) ?? ""}
                          />
                        </div>
                        <div>
                          <Label htmlFor={`windowEnd-${scenario.id}`}>Konec terénu</Label>
                          <Input
                            id={`windowEnd-${scenario.id}`}
                            name="windowEnd"
                            type="date"
                            defaultValue={data?.windowEnd?.slice(0, 10) ?? ""}
                          />
                        </div>
                      </div>
                      <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          name="skipIfNoRealDate"
                          defaultChecked={Boolean(data?.skipIfNoRealDate)}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <span>
                          Návštěva bez vyplněného &quot;RealDate&quot; = neúspěšná — vůbec ji nekontrolovat
                          <span className="block text-xs text-slate-400">
                            Nespustí se nad ní žádná pravidla ani systémové kontroly (žádné nálezy).
                          </span>
                        </span>
                      </label>
                    </div>

                    {/* týdenní rozvrh — sbalitelné, většina scénářů ho nepotřebuje */}
                    <details className="group px-6 py-4" open={weekly.length > 0}>
                      <summary className="flex cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
                        <Clock className="h-4 w-4 shrink-0 text-brand-blue-500" />
                        <span className="text-sm font-semibold text-slate-900">Týdenní rozvrh</span>
                        <span className="text-xs text-slate-500">(nepovinné) · {weeklySummary}</span>
                        <ChevronDown className="ml-auto h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="mt-3 pl-6">
                        <p className="mb-3 text-xs text-slate-500">
                          Pro scénáře typu &quot;mimo špička&quot;/&quot;špička&quot; — kdy v týdnu (a v kolik hodin)
                          se smí návštěva odehrát. Nezaškrtnutý den = v ten den se nejezdí, návštěva z toho dne se
                          nahlásí jako mimo okno. Když není zaškrtnutý žádný den, kontroluje se jen termín terénu.
                        </p>
                        <div className="space-y-1.5">
                          {WEEKDAYS.map(({ day, label }) => {
                            const existing = weekly.find((w) => w.day === day);
                            return (
                              <div key={day} className="flex flex-wrap items-center gap-3 text-sm">
                                <label className="flex w-32 shrink-0 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    name={`weeklyDay_${day}`}
                                    defaultChecked={Boolean(existing)}
                                    className="rounded border-slate-300"
                                  />
                                  {label}
                                </label>
                                <span className="text-xs text-slate-400">od</span>
                                <input
                                  type="number"
                                  name={`weeklyStart_${day}`}
                                  min={0}
                                  max={24}
                                  step={0.5}
                                  defaultValue={existing?.startHour ?? ""}
                                  placeholder="8"
                                  className={HOUR_INPUT_CLASS}
                                />
                                <span className="text-xs text-slate-400">do</span>
                                <input
                                  type="number"
                                  name={`weeklyEnd_${day}`}
                                  min={0}
                                  max={24}
                                  step={0.5}
                                  defaultValue={existing?.endHour ?? ""}
                                  placeholder="19"
                                  className={HOUR_INPUT_CLASS}
                                />
                                <span className="text-xs text-slate-400">hodin</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </details>

                    {/* pravidla */}
                    <div className="px-6 py-5">
                      <SectionHeading icon={ListChecks} title="Pravidla kontroly">
                        {scenario.rules.length > 0
                          ? 'Odškrtnutím pravidlo dočasně vypneš — uloží se tlačítkem "Uložit scénář" dole. Přidání nebo smazání pravidla proběhne hned; neuložené změny ve formuláři předtím ulož.'
                          : "Zatím žádné — přidej první pravidlo níže, nebo jich víc najednou v hromadném přidání."}
                      </SectionHeading>

                      {scenario.rules.length > 0 && (
                        <div className="mb-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
                          {scenario.rules.map((rule) => {
                            const ruleCode = (rule.config as { questionCode?: string } | null)?.questionCode;
                            const ruleQuestion = questionText(labels, ruleCode);
                            return (
                              <div key={rule.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                                <input type="hidden" name="ruleIds" value={rule.id} />
                                <label className="flex items-start gap-2 text-sm">
                                  <input
                                    type="checkbox"
                                    name={`active_${rule.id}`}
                                    defaultChecked={rule.isActive}
                                    className="mt-0.5 rounded border-slate-300"
                                  />
                                  <span>
                                    <span className="font-medium text-slate-900">{rule.name}</span>{" "}
                                    <Badge tone="blue">{RULE_TYPE_LABELS[rule.type]}</Badge>
                                    {ruleQuestion && (
                                      <span className="block text-xs text-slate-400">{ruleQuestion}</span>
                                    )}
                                  </span>
                                </label>
                                <ConfirmSubmitButton
                                  type="submit"
                                  formAction={deleteRule.bind(null, wave.projectId, wave.id, rule.id)}
                                  formNoValidate
                                  confirmMessage={`Smazat pravidlo "${rule.name}" i s jeho nálezy? Neuložené změny ve formuláři scénáře se ztratí.`}
                                  className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                                >
                                  Smazat
                                </ConfirmSubmitButton>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4">
                        <p className="mb-1 text-sm font-medium text-slate-800">Přidat nové pravidlo</p>
                        <p className="mb-3 text-xs text-slate-500">
                          Kód otázky = část názvu sloupce před dvojtečkou (např. u sloupce &quot;X20: Délka celé
                          návštěvy (minuty)&quot; je kód otázky &quot;X20&quot;).
                        </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <RuleTypeField idPrefix={scenario.id} />
                          <div className="sm:col-span-2 lg:col-span-4">
                            <Button
                              type="submit"
                              formAction={createRule.bind(null, wave.projectId, wave.id, scenario.id)}
                              variant="secondary"
                              size="sm"
                            >
                              Přidat pravidlo
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end bg-slate-50/60 px-6 py-4">
                      <LoadingSubmitButton formNoValidate pendingText="Ukládám…">
                        Uložit scénář
                      </LoadingSubmitButton>
                    </div>
                  </form>

                  {/* hromadné přidání — pokročilé, sbalené */}
                  <details className="group border-t border-slate-100 px-6 py-4">
                    <summary className="flex cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
                      <ListChecks className="h-4 w-4 shrink-0 text-slate-400" />
                      <span className="text-sm font-medium text-slate-700">Hromadně přidat pravidla</span>
                      <span className="text-xs text-slate-500">(pokročilé)</span>
                      <ChevronDown className="ml-auto h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="mt-3 pl-6">
                      <p className="mb-3 text-xs text-slate-500">
                        Jeden řádek = jedno pravidlo, formát{" "}
                        <code className="rounded bg-slate-100 px-1 py-0.5">TYP|KÓD_OTÁZKY|hodnota</code>. Typ je
                        jedno z REQUIRED / ALLOWED_VALUES / NUMERIC_RANGE / CONDITIONAL_REQUIRED / PRODUCT_ALLOWLIST /
                        NUMERIC_THRESHOLD_CONSISTENCY. Hodnota podle typu: u ALLOWED_VALUES a PRODUCT_ALLOWLIST
                        seznam oddělený čárkou, u NUMERIC_RANGE &quot;min-max&quot; (např. 0-10), u
                        CONDITIONAL_REQUIRED &quot;hodnota -&gt; KÓD&quot; (povinné, když se NEROVNÁ, např. &quot;Ano
                        -&gt; SCO1t&quot;), &quot;=hodnota -&gt; KÓD&quot; (povinné, když se PŘESNĚ ROVNÁ, např.
                        &quot;=Jiné_ -&gt; SCO1j&quot;) nebo &quot;~hodnota -&gt; KÓD&quot; (povinné, když odpověď
                        hodnotu OBSAHUJE, pro vícevýběrové otázky), u NUMERIC_THRESHOLD_CONSISTENCY &quot;práh -&gt;
                        KÓD: hodnota_do_prahu / hodnota_nad_prahem&quot; (např. &quot;3 -&gt; I07: Ano / Ne&quot;), u
                        REQUIRED se hodnota vynechává. Řádek{" "}
                        <code className="rounded bg-slate-100 px-1 py-0.5">DELETE|TYP|KÓD_OTÁZKY</code> smaže
                        existující pravidlo tohoto typu a kódu — hodí se pro opravu (smazat staré, hned pod tím
                        přidat nové).
                      </p>
                      <form
                        action={bulkCreateRules.bind(null, wave.projectId, wave.id, scenario.id)}
                        className="space-y-3"
                      >
                        <textarea
                          name="bulkRules"
                          rows={4}
                          placeholder={"REQUIRED|X02\nALLOWED_VALUES|I01|Ano,Ne,Nehodnoceno\nCONDITIONAL_REQUIRED|SCO1|Ano -> SCO1t\nCONDITIONAL_REQUIRED|SCO1t|=Jiné_ -> SCO1j"}
                          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 font-mono text-xs text-slate-900 focus:border-brand-blue-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-100"
                        />
                        <LoadingSubmitButton variant="secondary" size="sm" pendingText="Přidávám…">
                          Přidat všechna pravidla
                        </LoadingSubmitButton>
                      </form>
                    </div>
                  </details>
                </Card>
              );
            })}

            <AddScenarioDialog {...addScenarioDialogProps} />
          </div>
        )}
      </section>

      {/* ---------- Základní údaje ---------- */}
      <section>
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Základní údaje vlny</h2>
        <Card className="max-w-lg">
          <form action={updateWaveInfo.bind(null, wave.projectId, wave.id)} className="space-y-6">
            <div>
              <Label htmlFor="name">Název vlny</Label>
              <Input id="name" name="name" defaultValue={wave.name} required />
            </div>
            <MonthPeriodPicker initialYear={wave.year} initialMonths={wave.months} />
            <div className="flex justify-end border-t border-slate-100 pt-4">
              <LoadingSubmitButton pendingText="Ukládám…">Uložit údaje</LoadingSubmitButton>
            </div>
          </form>
        </Card>
      </section>
    </div>
  );
}
