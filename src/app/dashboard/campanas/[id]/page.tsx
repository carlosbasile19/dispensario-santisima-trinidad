import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { FormLink } from "@/components/crm/form-link";
import { ActionForm, SubmitButton } from "@/components/crm/forms";
import { Icon } from "@/components/crm/icons";
import { Modal } from "@/components/crm/modal";
import { Badge, Card, CardHeader, EmptyState, NoAccess, PLATFORM_ONLY_NOTE, PageHeader, RowsSkeleton, Skeleton, StatGrid, td, th } from "@/components/crm/ui";
import { campaignReport, costPer } from "@/lib/crm/campaigns";
import { AREA_LABEL, clinicNow, clinicToday, formatDay, isUuid } from "@/lib/crm/clinic";
import { ago, CAMPAIGN_STATUS_INFO, leadName, percent, SOURCE_INFO, STAGE_INFO, type CampaignStatus, type LeadSource, type LeadStage } from "@/lib/crm/leads";
import { formatUsd } from "@/lib/crm/money";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";
import { deleteCampaign, deleteSpend } from "../actions";
import { CampaignForm, SpendForm } from "../forms";

export const metadata: Metadata = { title: "Campaña" };

type Params = PageProps<"/dashboard/campanas/[id]">["params"];

// One campaign: its link, its results since it started, the spend log and
// the leads it brought (after HubSpot's campaign page).
export default async function CampaignPage({ params }: PageProps<"/dashboard/campanas/[id]">) {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return <NoAccess role={viewer.role} section="Campañas" note={PLATFORM_ONLY_NOTE} />;
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow="Campañas" title={<Skeleton className="w-72" />} description={<Skeleton className="w-60" />} />
          <Card>
            <RowsSkeleton rows={4} />
          </Card>
        </div>
      }
    >
      <Campaign params={params} />
    </Suspense>
  );
}

async function Campaign({ params }: { params: Params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const [today, { data: campaign }, { data: spend }, { data: leads }] = await Promise.all([
    clinicToday(),
    supabase.from("ad_campaigns").select("*").eq("id", id).maybeSingle(),
    supabase.from("ad_spend").select("id, spent_on, amount_usd, note").eq("campaign_id", id).order("spent_on", { ascending: false }).limit(200),
    supabase
      .from("leads")
      .select("id, first_name, last_name, source, stage, created_at, patient_id")
      .eq("campaign_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (!campaign) notFound();

  // Its results since it started (up to today, or the day it ended).
  const until = campaign.ends_on && campaign.ends_on < today ? campaign.ends_on : today;
  const from = campaign.starts_on <= until ? campaign.starts_on : until;
  const report = await campaignReport(from, until);
  const row = report.campaigns.find((c) => c.id === id);
  const totalSpend = (spend ?? []).reduce((sum, s) => sum + Number(s.amount_usd), 0);
  const leadsCount = row?.leads ?? 0;
  const patients = row?.patients ?? 0;
  const status = CAMPAIGN_STATUS_INFO[campaign.status as CampaignStatus];
  const now = await clinicNow();
  const cpl = costPer(totalSpend, leadsCount);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={
          <Link href="/dashboard/campanas" className="inline-flex items-center gap-1 hover:text-navy">
            <Icon name="arrow-left" className="size-3.5" />
            Campañas
          </Link>
        }
        title={campaign.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            <span>
              {SOURCE_INFO[campaign.channel as LeadSource]?.label ?? campaign.channel}
              {campaign.area ? ` · ${AREA_LABEL[campaign.area]}` : ""} · desde el {formatDay(campaign.starts_on, "short")}
              {campaign.ends_on ? ` hasta el ${formatDay(campaign.ends_on, "short")}` : ""}
            </span>
          </span>
        }
        actions={
          <Modal trigger="Editar" triggerIcon="pen" triggerVariant="secondary" title="Editar campaña" icon="megaphone" size="lg">
            <CampaignForm campaign={campaign} today={today} />
          </Modal>
        }
      />

      <Card>
        <CardHeader
          title="Enlace del anuncio"
          hint="Ponlo en el botón del anuncio, la biografía o una historia. Cada persona que llene el formulario queda como lead de esta campaña."
        />
        <div className="px-5 py-4">
          <FormLink code={campaign.code} compact />
        </div>
      </Card>

      <StatGrid
        stats={[
          {
            label: "Invertido",
            value: formatUsd(totalSpend),
            hint: campaign.budget_usd ? `${percent(totalSpend, Number(campaign.budget_usd))} del presupuesto de ${formatUsd(Number(campaign.budget_usd))}` : "Todo lo registrado",
          },
          { label: "Leads", value: String(leadsCount), hint: cpl === null ? "Aún sin leads" : `${formatUsd(cpl)} por lead` },
          { label: "Pacientes", value: String(patients), hint: `${percent(patients, leadsCount)} de los leads` },
          { label: "Cobrado", value: formatUsd(row?.revenue_usd ?? 0), hint: totalSpend > 0 ? `Retorno ${((row?.revenue_usd ?? 0) / totalSpend).toFixed(1).replace(".", ",")}×` : "A los pacientes que trajo" },
        ]}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_1fr]">
        <Card className="min-w-0">
          <CardHeader title="Gasto" hint="Lo que cobró la plataforma de anuncios, por día o por semana" />
          <SpendForm campaignId={campaign.id} today={today} />
          {spend?.length ? (
            <table className="w-full border-collapse border-t border-line">
              <tbody className="divide-y divide-line">
                {spend.map((s) => (
                  <tr key={s.id}>
                    <td className={`${td} whitespace-nowrap`}>{formatDay(s.spent_on, "short")}</td>
                    <td className={`${td} text-muted`}>{s.note ?? ""}</td>
                    <td className={`${td} text-right font-mono`}>{formatUsd(Number(s.amount_usd))}</td>
                    <td className={`${td} w-10`}>
                      <ActionForm action={deleteSpend}>
                        <input type="hidden" name="spend" value={s.id} />
                        <button type="submit" aria-label="Borrar gasto" className="grid size-8 place-items-center rounded-lg text-stone hover:bg-sand hover:text-[#b03a36]">
                          <Icon name="trash" className="size-4" />
                        </button>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="border-t border-line px-5 py-5 text-sm text-muted">Registra lo que vas gastando para ver el costo por lead y por paciente.</p>
          )}
        </Card>

        <Card className="min-w-0 overflow-x-auto">
          <CardHeader title="Leads de la campaña" hint={`${leads?.length ?? 0} en total, los más recientes primero`} />
          {leads?.length ? (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={th}>Lead</th>
                  <th className={th}>Etapa</th>
                  <th className={th}>Llegó</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {leads.map((lead) => {
                  const stage = STAGE_INFO[lead.stage as LeadStage];
                  return (
                    <tr key={lead.id} className="hover:bg-cream">
                      <td className={td}>
                        <Link href={`/dashboard/leads/${lead.id}`} className="font-medium hover:text-teal">
                          {leadName(lead)}
                        </Link>
                      </td>
                      <td className={td}>
                        <Badge tone={stage.tone}>{stage.label}</Badge>
                      </td>
                      <td className={`${td} whitespace-nowrap text-muted`}>{ago(lead.created_at, now)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <EmptyState icon="funnel" title="Todavía sin leads">
              Comparte el enlace del anuncio. También puedes asignar esta campaña a un lead desde su ficha.
            </EmptyState>
          )}
        </Card>
      </div>

      <div>
        <Modal trigger="Borrar campaña" triggerIcon="trash" triggerVariant="quiet" title="Borrar esta campaña" icon="trash" tone="coral" size="sm"
          description="Se borran la campaña y su gasto. Sus leads se quedan, sin campaña. Si solo terminó, cámbiale el estado a «Terminada».">
          <ActionForm action={deleteCampaign}>
            <input type="hidden" name="campaign" value={campaign.id} />
            <div className="-mx-6 -mb-6 flex justify-end border-t border-line bg-cream/70 px-6 py-4">
              <SubmitButton variant="destructive" icon="trash" pendingLabel="Borrando…">
                Borrar
              </SubmitButton>
            </div>
          </ActionForm>
        </Modal>
      </div>
    </div>
  );
}
