import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FormLink } from "@/components/crm/form-link";
import { Icon } from "@/components/crm/icons";
import { Modal } from "@/components/crm/modal";
import { Badge, Card, CardHeader, EmptyState, NoAccess, PLATFORM_ONLY_NOTE, PageHeader, StatGrid, StatGridSkeleton, td, th } from "@/components/crm/ui";
import { campaignReport, costPer, isPeriodKey, periodRange, PERIODS, type CampaignReport, type PeriodKey } from "@/lib/crm/campaigns";
import { clinicToday, formatDay, param } from "@/lib/crm/clinic";
import { CAMPAIGN_STATUS_INFO, percent, SOURCE_INFO } from "@/lib/crm/leads";
import { formatUsd } from "@/lib/crm/money";
import { getViewer } from "@/lib/crm/viewer";
import { SourceChip } from "../leads/board";
import { CampaignForm } from "./forms";

export const metadata: Metadata = { title: "Campañas" };

type SearchParams = PageProps<"/dashboard/campanas">["searchParams"];

const STAT_LABELS = ["Inversión", "Leads", "Costo por lead", "Pacientes nuevos", "Retorno"] as const;

// Campañas (administrators): what each ad cost, the leads it brought, how
// many became patients and what they have paid since (after Google Ads'
// campaign table and HubSpot's campaign ROI). Leads count in the period they
// arrived; spend in the days it was logged.
export default async function CampaignsPage({ searchParams }: PageProps<"/dashboard/campanas">) {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return <NoAccess role={viewer.role} section="Campañas" note={PLATFORM_ONLY_NOTE} />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Crecimiento"
        title="Campañas"
        description="Lo que inviertes en anuncios, los leads que traen y cuántos se vuelven pacientes. Cada campaña tiene su enlace al formulario."
        actions={
          <Suspense fallback={null}>
            <NewCampaign />
          </Suspense>
        }
      />
      <Suspense fallback={<StatGridSkeleton labels={STAT_LABELS} />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewCampaign() {
  const today = await clinicToday();
  return (
    <Modal trigger="Nueva campaña" triggerIcon="plus" triggerVariant="primary" title="Nueva campaña" icon="megaphone" size="lg"
      description="Al crearla obtienes el enlace del formulario para poner en el anuncio.">
      <CampaignForm today={today} />
    </Modal>
  );
}

async function Report({ searchParams }: { searchParams: SearchParams }) {
  const [params, today] = await Promise.all([searchParams, clinicToday()]);
  const typed = param(params.periodo);
  const period: PeriodKey = isPeriodKey(typed) ? typed : "30";
  const { from, to } = periodRange(period, today);
  const report = await campaignReport(from, to);
  const t = report.totals;
  const cpl = costPer(t.spend_usd, t.campaign_leads);
  const cpp = costPer(t.spend_usd, report.campaigns.reduce((n, c) => n + c.patients, 0));

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Período" className="flex rounded-lg border border-outline bg-white p-0.5">
          {(Object.keys(PERIODS) as PeriodKey[]).map((key) => (
            <Link
              key={key}
              href={key === "30" ? "/dashboard/campanas" : `/dashboard/campanas?periodo=${key}`}
              role="tab"
              aria-selected={period === key}
              className={`inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium ${period === key ? "bg-navy text-white" : "text-navy hover:bg-sand"}`}
            >
              {PERIODS[key].label}
            </Link>
          ))}
        </div>
        <p className="text-[13px] text-muted">
          Del {formatDay(from, "short")} al {formatDay(to, "short")}
        </p>
      </div>

      <StatGrid
        stats={[
          { label: STAT_LABELS[0], value: formatUsd(t.spend_usd), hint: "Gasto registrado en el período" },
          { label: STAT_LABELS[1], value: String(t.leads), hint: `${t.campaign_leads} de campañas · ${t.leads - t.campaign_leads} de otros orígenes` },
          { label: STAT_LABELS[2], value: cpl === null ? "—" : formatUsd(cpl), hint: "Inversión ÷ leads de campañas" },
          { label: STAT_LABELS[3], value: String(t.patients), hint: `${percent(t.patients, t.leads)} de los leads${cpp === null ? "" : ` · ${formatUsd(cpp)} c/u`}` },
          {
            label: STAT_LABELS[4],
            value: t.spend_usd > 0 ? `${(t.revenue_usd / t.spend_usd).toFixed(1).replace(".", ",")}×` : "—",
            hint: `${formatUsd(t.revenue_usd)} cobrados a los nuevos pacientes`,
          },
        ]}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_340px]">
        <CampaignTable report={report} />
        <Sources report={report} />
      </div>
    </>
  );
}

function CampaignTable({ report }: { report: CampaignReport }) {
  return (
    <Card className="min-w-0 overflow-x-auto">
      <CardHeader title="Por campaña" hint="Las activas en el período y las que trajeron leads o tuvieron gasto" />
      {report.campaigns.length ? (
        <>
          <ul className="divide-y divide-line lg:hidden">
            {report.campaigns.map((c) => (
              <li key={c.id}>
                <Link href={`/dashboard/campanas/${c.id}`} className="flex items-center gap-3 px-4 py-3.5 active:bg-cream">
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="mt-1 block text-[13px] text-muted">
                      {formatUsd(c.spend_usd)} · {c.leads} leads · {c.patients} pacientes
                    </span>
                  </span>
                  <Icon name="chevron-right" className="size-4 text-stone" />
                </Link>
              </li>
            ))}
          </ul>
          <table className="hidden w-full min-w-[860px] border-collapse lg:table">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Campaña</th>
                <th className={`${th} text-right`}>Inversión</th>
                <th className={`${th} text-right`}>Leads</th>
                <th className={`${th} text-right`}>Costo/lead</th>
                <th className={`${th} text-right`}>Pacientes</th>
                <th className={`${th} text-right`}>Conversión</th>
                <th className={`${th} text-right`}>Cobrado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.campaigns.map((c) => {
                const cpl = costPer(c.spend_usd, c.leads);
                const status = CAMPAIGN_STATUS_INFO[c.status];
                return (
                  <tr key={c.id} className="hover:bg-cream">
                    <td className={td}>
                      <Link href={`/dashboard/campanas/${c.id}`} className="font-medium hover:text-teal">
                        {c.name}
                      </Link>
                      <span className="mt-1 flex items-center gap-1.5">
                        <SourceChip source={c.channel} />
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </span>
                    </td>
                    <td className={`${td} text-right font-mono`}>
                      {formatUsd(c.spend_usd)}
                      {c.budget_usd ? <span className="block text-[11px] text-stone">de {formatUsd(c.budget_usd)}</span> : null}
                    </td>
                    <td className={`${td} text-right font-mono`}>{c.leads}</td>
                    <td className={`${td} text-right font-mono`}>{cpl === null ? "—" : formatUsd(cpl)}</td>
                    <td className={`${td} text-right font-mono`}>{c.patients}</td>
                    <td className={`${td} text-right font-mono`}>{percent(c.patients, c.leads)}</td>
                    <td className={`${td} text-right font-mono`}>{formatUsd(c.revenue_usd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : (
        <EmptyState icon="megaphone" title="Sin campañas en este período" action={<FormLink label="Copiar el enlace general del formulario" />}>
          Crea una con «Nueva campaña» para obtener el enlace de su anuncio. Mientras tanto, el enlace general también registra leads.
        </EmptyState>
      )}
    </Card>
  );
}

function Sources({ report }: { report: CampaignReport }) {
  const max = Math.max(1, ...report.sources.map((s) => s.leads));
  return (
    <Card>
      <CardHeader title="Por origen" hint="Todos los leads del período, con o sin campaña" />
      {report.sources.length ? (
        <ul className="flex flex-col gap-4 px-5 py-5">
          {report.sources.map((s) => (
            <li key={s.source}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{SOURCE_INFO[s.source]?.label ?? s.source}</span>
                <span className="font-mono text-[13px] text-muted">
                  {s.leads} · <span className="text-[#135c62]">{s.patients} pac.</span>
                </span>
              </div>
              <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-sand" aria-hidden="true">
                <div className="relative h-full rounded-full bg-mint" style={{ width: `${(s.leads / max) * 100}%` }}>
                  <div className="absolute inset-y-0 left-0 rounded-full bg-teal" style={{ width: `${s.leads ? (s.patients / s.leads) * 100 : 0}%` }} />
                </div>
              </div>
            </li>
          ))}
          <li className="flex items-center gap-4 border-t border-line pt-3 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-mint" /> Leads
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-teal" /> Pacientes
            </span>
          </li>
        </ul>
      ) : (
        <p className="px-5 py-6 text-sm text-muted">Sin leads en este período.</p>
      )}
    </Card>
  );
}
