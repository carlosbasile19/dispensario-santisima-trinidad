import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { ActionForm, SubmitButton } from "@/components/crm/forms";
import { Icon, type IconName } from "@/components/crm/icons";
import { Modal } from "@/components/crm/modal";
import { Badge, Card, CardHeader, NoAccess, PLATFORM_ONLY_NOTE, PageHeader, RowsSkeleton, Skeleton } from "@/components/crm/ui";
import { formatPhone } from "@/lib/booking/phone";
import { AREA_LABEL, clinicNow, clinicToday, formatDay, formatTime, isUuid, localDay, patientName } from "@/lib/crm/clinic";
import { ago, leadName, SOURCE_INFO, STAGE_INFO, windowOpen, type LeadSource, type LeadStage } from "@/lib/crm/leads";
import { campaignOptions, getLead, leadOwners, patientWithPhone, type LeadActivity } from "@/lib/crm/leads-data";
import { getViewer, type Viewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";
import { deleteLead, linkLeadToPatient, setLeadConsent } from "../actions";
import { SourceChip } from "../board";
import { LeadForm } from "../lead-form";
import { LeadChat } from "./chat";
import { NoteForm, StageBar } from "./stage-bar";

export const metadata: Metadata = { title: "Lead" };

type Params = PageProps<"/dashboard/leads/[id]">["params"];

// A lead's record (after HubSpot's and Pipedrive's contact pages): where it is
// in the pipeline, the WhatsApp conversation, the team's notes and calls, and
// the details on the side. "Convertir en paciente" registers them as a patient.
export default async function LeadPage({ params }: PageProps<"/dashboard/leads/[id]">) {
  const viewer = await getViewer();
  if (!viewer.permissions.leads) return <NoAccess role={viewer.role} section="Leads" note={PLATFORM_ONLY_NOTE} />;
  return (
    <Suspense fallback={<LeadSkeleton />}>
      <Lead params={params} viewer={viewer} />
    </Suspense>
  );
}

function LeadSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow="Leads" title={<Skeleton className="w-64" />} description={<Skeleton className="w-80" />} />
      <span className="h-10 rounded-lg bg-sand" />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader title="WhatsApp" />
          <RowsSkeleton rows={4} />
        </Card>
        <Card>
          <CardHeader title="Datos" />
          <RowsSkeleton rows={6} dense />
        </Card>
      </div>
    </div>
  );
}

async function Lead({ params, viewer }: { params: Params; viewer: Viewer }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const [record, campaigns, owners, today, { data: connected }] = await Promise.all([
    getLead(id),
    campaignOptions(),
    leadOwners(),
    clinicToday(),
    supabase.rpc("whatsapp_connected"),
  ]);
  if (!record) notFound();
  const { lead, messages, activities } = record;
  const now = await clinicNow();
  const existing = lead.converted_at ? null : await patientWithPhone(lead.phone_e164);
  const stage = lead.stage as LeadStage;
  const converted = Boolean(lead.converted_at);
  const source = SOURCE_INFO[lead.source as LeadSource] ?? SOURCE_INFO.other;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={
          <Link href="/dashboard/leads" className="inline-flex items-center gap-1 hover:text-navy">
            <Icon name="arrow-left" className="size-3.5" />
            Leads
          </Link>
        }
        title={leadName(lead)}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SourceChip source={lead.source as LeadSource} />
            {lead.campaign && (
              <span className="inline-flex items-center gap-1">
                <Icon name="megaphone" className="size-3.5" />
                {lead.campaign.name}
              </span>
            )}
            <span>· llegó {ago(lead.created_at, now)}</span>
          </span>
        }
        actions={
          <>
            <Modal trigger="Editar" triggerIcon="pen" triggerVariant="secondary" title="Editar lead" icon="funnel" size="lg">
              <LeadForm lead={lead} campaigns={campaigns} owners={owners} />
            </Modal>
            {lead.patient ? (
              <Link
                href={`/dashboard/pacientes/${lead.patient.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-teal px-4 text-sm font-medium text-white hover:bg-navy"
              >
                <Icon name="patients" className="size-4" />
                Ver paciente
              </Link>
            ) : (
              !converted && (
                <Link
                  href={`/dashboard/pacientes/nuevo?lead=${lead.id}`}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal"
                >
                  <Icon name="patients" className="size-4" />
                  Convertir en paciente
                </Link>
              )
            )}
          </>
        }
      />

      {existing && (
        <Card className="border-teal/40 bg-mint/10">
          <ActionForm action={linkLeadToPatient} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
            <input type="hidden" name="lead" value={lead.id} />
            <input type="hidden" name="patient" value={existing.id} />
            <Icon name="patients" className="size-5 shrink-0 text-teal max-sm:hidden" />
            <p className="flex-1 text-sm">
              Ya hay un paciente con este celular:{" "}
              <Link href={`/dashboard/pacientes/${existing.id}`} className="font-medium text-teal hover:text-navy">
                {patientName(existing)}
              </Link>
              . Si es la misma persona, únelos en lugar de registrarlo otra vez.
            </p>
            <SubmitButton size="sm" icon="link" pendingLabel="Uniendo…">
              Unir al paciente
            </SubmitButton>
          </ActionForm>
        </Card>
      )}

      <StageBar leadId={lead.id} stage={stage} converted={converted} />

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="overflow-hidden">
            <CardHeader
              title="WhatsApp"
              hint={
                windowOpen(lead.last_inbound_at, now) && lead.last_inbound_at
                  ? `Escribió ${ago(lead.last_inbound_at, now)} · puedes responder libremente`
                  : lead.phone_e164
                    ? `Conversación con ${formatPhone(lead.phone_e164)}`
                    : "Sin celular"
              }
              action={
                lead.phone_e164 && (
                  <a
                    href={`https://wa.me/${lead.phone_e164.replace(/^\+/, "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-teal hover:text-navy"
                  >
                    Abrir en WhatsApp
                    <Icon name="external" className="size-3.5" />
                  </a>
                )
              }
            />
            <LeadChat
              leadId={lead.id}
              messages={messages}
              consent={lead.whatsapp_consent}
              open={windowOpen(lead.last_inbound_at, now)}
              connected={Boolean(connected)}
              hasPhone={Boolean(lead.phone_e164)}
            />
          </Card>

          <Card>
            <CardHeader title="Actividad" hint="Notas, llamadas y cambios de etapa, de lo más reciente a lo más antiguo" />
            <NoteForm leadId={lead.id} />
            <Timeline activities={activities} />
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Datos" />
            <dl className="divide-y divide-line text-sm">
              <Row label="Celular">
                {lead.phone_e164 ? (
                  <a href={`tel:${lead.phone_e164}`} className="font-mono hover:text-teal">
                    {formatPhone(lead.phone_e164)}
                  </a>
                ) : (
                  (lead.phone ?? "—")
                )}
              </Row>
              <Row label="Correo">{lead.email ?? "—"}</Row>
              <Row label="Le interesa">{lead.interest ? AREA_LABEL[lead.interest] : "—"}</Row>
              <Row label="Origen">
                <span className="inline-flex items-center gap-1.5">
                  <Icon name={source.icon} className="size-4 text-stone" />
                  {source.label}
                </span>
              </Row>
              <Row label="Campaña">
                {lead.campaign ? (
                  viewer.permissions.campaigns ? (
                    <Link href={`/dashboard/campanas/${lead.campaign.id}`} className="hover:text-teal">
                      {lead.campaign.name}
                    </Link>
                  ) : (
                    lead.campaign.name
                  )
                ) : (
                  "—"
                )}
              </Row>
              <Row label="Responsable">{lead.owner?.full_name ?? "Sin asignar"}</Row>
              <Row label="Seguimiento">
                {lead.follow_up_on ? (
                  <span className={lead.follow_up_on <= today && !converted && stage !== "lost" ? "font-medium text-[#b03a36]" : ""}>
                    {lead.follow_up_on === today ? "Hoy" : formatDay(lead.follow_up_on, "short")}
                  </span>
                ) : (
                  "—"
                )}
              </Row>
              <Row label="Etapa">
                <Badge tone={STAGE_INFO[stage].tone}>{STAGE_INFO[stage].label}</Badge>
              </Row>
              {lead.patient && (
                <Row label="Paciente">
                  <Link href={`/dashboard/pacientes/${lead.patient.id}`} className="font-medium text-teal hover:text-navy">
                    {patientName(lead.patient)}
                  </Link>
                </Row>
              )}
            </dl>
            {lead.message && (
              <div className="border-t border-line px-5 py-4">
                <p className="text-[12px] tracking-[0.04em] text-stone uppercase">Qué pidió</p>
                <p className="mt-1.5 text-sm whitespace-pre-line">{lead.message}</p>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Mensajes por WhatsApp"
              hint={
                lead.whatsapp_consent === true
                  ? `Acepta${lead.whatsapp_consent_at ? ` desde el ${formatDay(localDay(lead.whatsapp_consent_at), "short")}` : ""}`
                  : lead.whatsapp_consent === false
                    ? "No acepta"
                    : "Sin preguntar"
              }
            />
            <ActionForm action={setLeadConsent} className="flex flex-wrap gap-2 px-5 py-4">
              <input type="hidden" name="lead" value={lead.id} />
              <SubmitButton name="consent" value="yes" size="sm" variant={lead.whatsapp_consent === true ? "primary" : "secondary"} icon="check" disabled={lead.whatsapp_consent === true}>
                Acepta
              </SubmitButton>
              <SubmitButton name="consent" value="no" size="sm" variant="secondary" disabled={lead.whatsapp_consent === false}>
                No acepta
              </SubmitButton>
            </ActionForm>
            <p className="border-t border-line px-5 py-3 text-[12px] text-stone">
              Al marcar «Acepta», le llega la bienvenida por WhatsApp. Si responde BAJA, queda en «No acepta».
            </p>
          </Card>

          {viewer.permissions.campaigns && (
            <Modal trigger="Borrar lead" triggerIcon="trash" triggerVariant="quiet" title="Borrar este lead" icon="trash" tone="coral" size="sm"
              description="Se borran el lead, sus notas y su conversación. Úsalo para duplicados o pruebas; si no siguió adelante, márcalo perdido.">
              <ActionForm action={deleteLead}>
                <input type="hidden" name="lead" value={lead.id} />
                <div className="-mx-6 -mb-6">
                  <div className="flex justify-end gap-2 border-t border-line bg-cream/70 px-6 py-4">
                    <SubmitButton variant="destructive" icon="trash" pendingLabel="Borrando…">
                      Borrar
                    </SubmitButton>
                  </div>
                </div>
              </ActionForm>
            </Modal>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

const ACTIVITY: Record<string, { icon: IconName; tile: string }> = {
  created: { icon: "plus", tile: "bg-frost text-navy" },
  form: { icon: "globe", tile: "bg-frost text-navy" },
  note: { icon: "note", tile: "bg-sand text-ink" },
  call: { icon: "phone", tile: "bg-sand text-ink" },
  stage: { icon: "arrow-right", tile: "bg-mint/30 text-[#135c62]" },
  converted: { icon: "patients", tile: "bg-teal text-white" },
  consent: { icon: "chat", tile: "bg-mint/30 text-[#135c62]" },
};

function describe(a: LeadActivity) {
  const stage = (s: string | null) => (s && s in STAGE_INFO ? STAGE_INFO[s as LeadStage].label : s ?? "");
  switch (a.kind) {
    case "created":
      return "Llegó como lead";
    case "form":
      return "Llenó el formulario de la página";
    case "stage":
      return `Pasó de ${stage(a.from_stage)} a ${stage(a.to_stage)}`;
    case "converted":
      return "Se convirtió en paciente";
    case "call":
      return "Llamada";
    case "note":
      return "Nota";
    default:
      return a.body ?? "";
  }
}

function Timeline({ activities }: { activities: LeadActivity[] }) {
  if (!activities.length) return null;
  return (
    <ol className="border-t border-line px-4 py-4 sm:px-5">
      {activities.map((a, index) => {
        const look = ACTIVITY[a.kind] ?? ACTIVITY.note;
        const showBody = a.body && a.kind !== "consent";
        return (
          <li key={a.id} className="relative flex gap-3 pb-5 last:pb-0">
            {index < activities.length - 1 && <span aria-hidden="true" className="absolute top-8 bottom-0 left-[15px] w-px bg-line" />}
            <span className={`grid size-8 shrink-0 place-items-center rounded-full ${look.tile}`}>
              <Icon name={look.icon} className="size-4" />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <p className="text-sm">
                <span className="font-medium">{describe(a)}</span>
                <span className="text-muted">
                  {" · "}
                  {[a.author?.full_name, `${formatDay(localDay(a.created_at), "short")}, ${formatTime(a.created_at)}`].filter(Boolean).join(" · ")}
                </span>
              </p>
              {showBody && <p className={`mt-1.5 text-sm whitespace-pre-line ${a.kind === "note" || a.kind === "call" ? "rounded-lg bg-cream px-3 py-2" : "text-muted"}`}>{a.body}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
