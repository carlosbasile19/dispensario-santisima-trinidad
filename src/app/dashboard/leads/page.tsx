import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FormLink } from "@/components/crm/form-link";
import { Icon } from "@/components/crm/icons";
import { Modal } from "@/components/crm/modal";
import { SearchForm } from "@/components/crm/search-form";
import { Select } from "@/components/crm/select";
import { Badge, Card, EmptyState, NoAccess, PLATFORM_ONLY_NOTE, PageHeader, RowsSkeleton, StatGrid, StatGridSkeleton, td, th } from "@/components/crm/ui";
import { formatPhone } from "@/lib/booking/phone";
import { AREA_LABEL, clinicNow, clinicToday, formatDay, param } from "@/lib/crm/clinic";
import { ago, isLeadSource, isLeadStage, LEAD_SOURCES, LEAD_STAGES, leadName, percent, SOURCE_INFO, STAGE_INFO, type LeadSource } from "@/lib/crm/leads";
import { campaignOptions, leadOwners, leadSummary, listLeads, type LeadFilters } from "@/lib/crm/leads-data";
import { isUuid } from "@/lib/crm/clinic";
import { getViewer } from "@/lib/crm/viewer";
import { LeadBoard, SourceChip } from "./board";
import { LeadForm } from "./lead-form";

export const metadata: Metadata = { title: "Leads" };

type SearchParams = PageProps<"/dashboard/leads">["searchParams"];

const STAT_LABELS = ["Nuevos esta semana", "Sin contactar", "Seguimientos para hoy", "Pasaron a pacientes"] as const;

// Leads: the people the ads and the website bring, until they become
// patients. A board by stage (after folk, Pipedrive and HubSpot) or a list,
// with the figures that matter to the front desk on top (QuickBooks Leads).
// Front desk and administrators.
export default async function LeadsPage({ searchParams }: PageProps<"/dashboard/leads">) {
  const viewer = await getViewer();
  if (!viewer.permissions.leads) return <NoAccess role={viewer.role} section="Leads" note={PLATFORM_ONLY_NOTE} />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Crecimiento"
        title="Leads"
        description="Quienes pidieron información por un anuncio, la página o WhatsApp. Dales seguimiento hasta que se registren como pacientes."
        actions={
          <>
            <FormLink />
            <Suspense fallback={null}>
              <NewLead />
            </Suspense>
          </>
        }
      />
      <Suspense fallback={<StatGridSkeleton labels={STAT_LABELS} />}>
        <Summary />
      </Suspense>
      <Suspense
        fallback={
          <Card>
            <RowsSkeleton rows={5} />
          </Card>
        }
      >
        <Pipeline searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewLead() {
  const [campaigns, owners] = await Promise.all([campaignOptions(), leadOwners()]);
  return (
    <Modal trigger="Nuevo lead" triggerIcon="plus" triggerVariant="primary" title="Nuevo lead" icon="funnel" size="lg"
      description="Alguien que llamó, escribió por Instagram o vino a preguntar. Si acepta WhatsApp, le llega la bienvenida.">
      <LeadForm campaigns={campaigns.filter((c) => c.status !== "ended")} owners={owners} />
    </Modal>
  );
}

async function Summary() {
  const today = await clinicToday();
  const s = await leadSummary(today);
  return (
    <StatGrid
      stats={[
        { label: STAT_LABELS[0], value: String(s.week), hint: "Llegaron en los últimos 7 días" },
        { label: STAT_LABELS[1], value: String(s.waiting), hint: s.waiting ? "Escríbeles pronto: responder rápido convierte más" : "Todos tienen respuesta", alert: s.waiting > 0 },
        { label: STAT_LABELS[2], value: String(s.followUps), hint: "Con seguimiento hoy o atrasado" },
        { label: STAT_LABELS[3], value: String(s.monthWon), hint: `${percent(s.monthWon, s.monthLeads)} de los ${s.monthLeads} de los últimos 30 días` },
      ]}
    />
  );
}

function filtersOf(params: Awaited<SearchParams>): LeadFilters & { view: "board" | "list" } {
  const source = param(params.origen);
  const stage = param(params.etapa);
  const campaign = param(params.campana);
  return {
    q: param(params.q).trim().slice(0, 80),
    source: isLeadSource(source) ? source : "",
    stage: isLeadStage(stage) ? stage : "",
    campaign: isUuid(campaign) ? campaign : "",
    view: param(params.vista) === "lista" ? "list" : "board",
  };
}

async function Pipeline({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = filtersOf(params);
  const [today, leads, campaigns] = await Promise.all([clinicToday(), listLeads(filters), campaignOptions()]);
  const now = await clinicNow();
  const query = { q: filters.q, origen: filters.source, campana: filters.campaign, etapa: filters.stage };
  const keep = Object.fromEntries(Object.entries(query).filter(([, v]) => v));
  const href = (view: "board" | "list") => {
    const search = new URLSearchParams({ ...keep, ...(view === "list" ? { vista: "lista" } : {}) });
    const text = search.toString();
    return text ? `/dashboard/leads?${text}` : "/dashboard/leads";
  };
  const filtered = Boolean(filters.q || filters.source || filters.campaign || filters.stage);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Vista" className="flex rounded-lg border border-outline bg-white p-0.5">
          {(["board", "list"] as const).map((view) => (
            <Link
              key={view}
              href={href(view)}
              role="tab"
              aria-selected={filters.view === view}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium ${
                filters.view === view ? "bg-navy text-white" : "text-navy hover:bg-sand"
              }`}
            >
              <Icon name={view === "board" ? "board" : "list"} className="size-4" />
              {view === "board" ? "Tablero" : "Lista"}
            </Link>
          ))}
        </div>
        <form action="/dashboard/leads" className="flex flex-wrap items-center gap-2">
          {filters.view === "list" && <input type="hidden" name="vista" value="lista" />}
          {filters.q && <input type="hidden" name="q" value={filters.q} />}
          <Select
            name="origen"
            size="sm"
            aria-label="Origen"
            defaultValue={filters.source}
            submitOnChange
            searchable={false}
            panelMinWidth={200}
            options={[{ value: "", label: "Todos los orígenes" }, ...LEAD_SOURCES.map((s) => ({ value: s, label: SOURCE_INFO[s].label, icon: SOURCE_INFO[s].icon }))]}
          />
          {campaigns.length > 0 && (
            <Select
              name="campana"
              size="sm"
              aria-label="Campaña"
              defaultValue={filters.campaign}
              submitOnChange
              panelMinWidth={240}
              options={[{ value: "", label: "Todas las campañas" }, ...campaigns.map((c) => ({ value: c.id, label: c.name, icon: "megaphone" as const }))]}
            />
          )}
          {filters.view === "list" && (
            <Select
              name="etapa"
              size="sm"
              aria-label="Etapa"
              defaultValue={filters.stage}
              submitOnChange
              searchable={false}
              panelMinWidth={200}
              options={[{ value: "", label: "Todas las etapas" }, ...LEAD_STAGES.map((s) => ({ value: s, label: STAGE_INFO[s].label }))]}
            />
          )}
          {filtered && (
            <Link href={filters.view === "list" ? "/dashboard/leads?vista=lista" : "/dashboard/leads"} className="px-2 text-[13px] font-medium text-teal hover:text-navy">
              Quitar filtros
            </Link>
          )}
        </form>
        <div className="ml-auto w-full sm:w-auto">
          <SearchForm
            path="/dashboard/leads"
            query={filters.q}
            filters={Object.fromEntries(Object.entries({ ...query, q: "", vista: filters.view === "list" ? "lista" : "" }).filter(([k, v]) => v && k !== "q"))}
            placeholder="Nombre, correo o celular"
            label="Buscar lead"
          />
        </div>
      </div>

      {!leads.length && !filtered ? (
        <Card>
          <EmptyState icon="funnel" title="Todavía no hay leads" action={<FormLink label="Copiar el enlace para tus anuncios" />}>
            Pon el enlace del formulario en tus anuncios, en la biografía de Instagram o en una historia: cada persona que lo llene
            aparece aquí. También puedes crear uno a mano con «Nuevo lead».
          </EmptyState>
        </Card>
      ) : filters.view === "board" ? (
        <LeadBoard leads={leads} today={today} now={now} />
      ) : (
        <Card className="overflow-x-auto">
          {leads.length ? (
            <>
              <ul className="divide-y divide-line lg:hidden">
                {leads.map((lead) => (
                  <li key={lead.id}>
                    <Link href={`/dashboard/leads/${lead.id}`} className="flex items-center gap-3 px-4 py-3.5 active:bg-cream">
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block truncate font-medium">{leadName(lead)}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                          <SourceChip source={lead.source as LeadSource} />
                          {ago(lead.last_activity_at, now)}
                        </span>
                      </span>
                      <Badge tone={STAGE_INFO[lead.stage as keyof typeof STAGE_INFO].tone}>{STAGE_INFO[lead.stage as keyof typeof STAGE_INFO].label}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
              <table className="hidden w-full min-w-[880px] border-collapse lg:table">
                <thead>
                  <tr className="border-b border-line">
                    <th className={th}>Lead</th>
                    <th className={th}>Origen</th>
                    <th className={th}>Campaña</th>
                    <th className={th}>Etapa</th>
                    <th className={th}>Le interesa</th>
                    <th className={th}>Responsable</th>
                    <th className={th}>Seguimiento</th>
                    <th className={th}>Actividad</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {leads.map((lead) => {
                    const stage = STAGE_INFO[lead.stage as keyof typeof STAGE_INFO];
                    const overdue = lead.follow_up_on && lead.follow_up_on <= today && !lead.patient_id && lead.stage !== "lost";
                    return (
                      <tr key={lead.id} className="hover:bg-cream">
                        <td className={td}>
                          <Link href={`/dashboard/leads/${lead.id}`} className="font-medium hover:text-teal">
                            {leadName(lead)}
                          </Link>
                          {lead.phone_e164 && <span className="block font-mono text-[12px] text-muted">{formatPhone(lead.phone_e164)}</span>}
                        </td>
                        <td className={td}>
                          <SourceChip source={lead.source as LeadSource} />
                        </td>
                        <td className={`${td} max-w-[200px] truncate text-muted`}>{lead.campaign?.name ?? "—"}</td>
                        <td className={td}>
                          <Badge tone={stage.tone}>{stage.label}</Badge>
                        </td>
                        <td className={td}>{lead.interest ? AREA_LABEL[lead.interest] : "—"}</td>
                        <td className={`${td} text-muted`}>{lead.owner?.full_name ?? "—"}</td>
                        <td className={`${td} whitespace-nowrap ${overdue ? "font-medium text-[#b03a36]" : ""}`}>
                          {lead.follow_up_on ? (lead.follow_up_on === today ? "Hoy" : formatDay(lead.follow_up_on, "short")) : "—"}
                        </td>
                        <td className={`${td} whitespace-nowrap text-muted`}>{ago(lead.last_activity_at, now)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          ) : (
            <EmptyState icon="search" title="Nadie coincide con esos filtros">
              Prueba con otro nombre, otro origen u otra etapa.
            </EmptyState>
          )}
        </Card>
      )}
    </div>
  );
}
