import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AppointmentList } from "@/components/crm/appointment-list";
import { Icon } from "@/components/crm/icons";
import { Pagination } from "@/components/crm/pagination";
import { Modal } from "@/components/crm/modal";
import { PetMark } from "@/components/crm/pet-mark";
import { Avatar, Badge, Card, CardHeader, EmptyState, PageHeader, RowsSkeleton, Skeleton } from "@/components/crm/ui";
import { yearsLabel } from "@/lib/crm/age";
import { ageOn, clinicToday, formatDay, formatDocument, isUuid, localDay, patientName } from "@/lib/crm/clinic";
import { getBalances, getPatientAppointments, getPatientVisitSummary, getProfessionals } from "@/lib/crm/data";
import { listLabReports } from "@/lib/lab/data";
import { reportNumber } from "@/lib/lab/report";
import { PAGE_SIZE, pageNumber } from "@/lib/crm/pagination";
import { formatUsd } from "@/lib/crm/money";
import type { Viewer } from "@/lib/crm/viewer";
import { SOURCE_INFO } from "@/lib/crm/leads";
import { leadOfPatient } from "@/lib/crm/leads-data";
import { ownerDocument, ownerName, petSexLabel, speciesLine } from "@/lib/crm/pets";
import { formatAge } from "@/lib/lab/reference";
import { createClient } from "@/lib/supabase/server";
import { PetForm } from "../mascotas/pet-form";
import { PatientForm } from "./patient-form";

/** A lab report's furthest WhatsApp send, on the patient's page. */
const LAB_WHATSAPP: Record<string, string> = {
  sent: "WhatsApp: enviado",
  delivered: "WhatsApp: entregado",
  read: "WhatsApp: leído",
  failed: "WhatsApp: no llegó",
};

/** Where a record lives: people under Pacientes, pets under Mascotas. */
export type RecordSection = "pacientes" | "mascotas";

type Filters = Record<string, string | string[] | undefined>;

// A patient's page, for a person (Pacientes) or a pet (Mascotas): who they
// are and how to reach them (a pet's owner), their visits, their lab reports
// and, for those who handle money, what they still owe. RLS hides patients a
// doctor has no service with, so those land on not-found. A record opened
// under the other section moves to its own. All of it comes from the
// patient, so the App Shell has only the frame of the cards; the record
// streams in.
export function PatientSkeleton({ section }: { section: RecordSection }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={section === "mascotas" ? "Mascotas" : "Pacientes"} title={<Skeleton className="w-72" />} description={<Skeleton className="w-24" />} />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Próximas citas" />
            <RowsSkeleton rows={1} />
          </Card>
          <Card>
            <CardHeader title="Historial" hint="Citas anteriores, de la más reciente a la más antigua" />
            <RowsSkeleton rows={3} />
          </Card>
        </div>
        <Card>
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            <span className="size-9 shrink-0 animate-pulse rounded-full bg-sand" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                <Skeleton className="w-40" />
              </p>
              <p className="text-[13px] text-muted">
                <Skeleton className="w-32" />
              </p>
            </div>
          </div>
          <RowsSkeleton rows={6} dense />
        </Card>
      </div>
    </div>
  );
}

export async function PatientRecord({
  params,
  searchParams,
  viewer,
  section,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Filters>;
  viewer: Viewer;
  section: RecordSection;
}) {
  const [{ id }, filters] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();

  const supabase = await createClient();
  const { data: patient } = await supabase
    .from("patients")
    .select(
      "id, kind, first_name, last_name, id_type, id_number, birth_date, estimated_birth_date, sex, phone, email, address, notes, created_at, whatsapp_consent, species, breed, owner_first_name, owner_last_name, owner_id_type, owner_id_number",
    )
    .eq("id", id)
    .maybeSingle();
  if (!patient) notFound();
  const pet = patient.kind === "pet";
  const home: RecordSection = pet ? "mascotas" : "pacientes";
  if (home !== section) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (typeof value === "string") query.set(key, value);
    redirect(`/dashboard/${home}/${id}${query.size ? `?${query}` : ""}`);
  }
  const path = `/dashboard/${home}/${id}`;

  const p = viewer.permissions;
  const money = p.collectPayments || p.accounting;
  const today = await clinicToday();
  const upcomingPage = pageNumber(filters.citas);
  const pastPage = pageNumber(filters.historial);
  const [upcomingRows, pastRows, professionals, labReports, summary, origin] = await Promise.all([
    getPatientAppointments(id, today, true, upcomingPage),
    getPatientAppointments(id, today, false, pastPage),
    getProfessionals(),
    listLabReports({ patientId: id, limit: 11 }),
    getPatientVisitSummary(id),
    // Leads are the front desk's and the administrators'; RLS hides them from the rest.
    viewer.permissions.leads && viewer.has("leads") ? leadOfPatient(id) : null,
  ]);
  const upcoming = upcomingRows.slice(0, PAGE_SIZE);
  const past = pastRows.slice(0, PAGE_SIZE);
  const appointments = [...upcoming, ...past];
  const balances = money ? await getBalances(appointments.map((a) => a.id)) : undefined;
  const owed = summary.owed_usd ?? 0;
  const paginationFilters = { citas: upcomingPage > 1 ? String(upcomingPage) : "", historial: pastPage > 1 ? String(pastPage) : "" };

  // A pet goes by its own name; its owner is who the front desk calls.
  const name = pet ? patient.first_name : patientName(patient);
  const whatsApp = patient.whatsapp_consent === true ? "Acepta mensajes" : patient.whatsapp_consent === false ? "No acepta mensajes" : "Sin preguntar";
  const facts: [string, string][] = pet
    ? [
        ["Especie", speciesLine(patient)],
        patient.birth_date || !patient.estimated_birth_date
          ? ["Nacimiento", patient.birth_date ? `${formatDay(patient.birth_date, "short")} · ${formatAge(patient.birth_date, today)}` : "—"]
          : ["Edad", formatAge(patient.estimated_birth_date, today) ?? "—"],
        ["Sexo", petSexLabel(patient.sex) ?? "—"],
        ["Propietario", ownerName(patient)],
        ["Cédula", ownerDocument(patient) ?? "Sin registrar"],
        ["Teléfono", patient.phone ?? "—"],
        ["WhatsApp", whatsApp],
        ["Correo", patient.email ?? "—"],
        ["Dirección", patient.address ?? "—"],
      ]
    : [
        ["Documento", formatDocument(patient) ?? "Sin cédula"],
        patient.birth_date || !patient.estimated_birth_date
          ? ["Nacimiento", patient.birth_date ? `${formatDay(patient.birth_date, "short")} · ${ageOn(patient.birth_date, today)} años` : "—"]
          : ["Edad", yearsLabel(patient, today) ?? "—"],
        ["Sexo", patient.sex === "F" ? "Femenino" : patient.sex === "M" ? "Masculino" : "—"],
        ["Teléfono", patient.phone ?? "—"],
        ["WhatsApp", whatsApp],
        ["Correo", patient.email ?? "—"],
        ["Dirección", patient.address ?? "—"],
      ];
  const visits = `${summary.appointments} ${summary.appointments === 1 ? "cita" : "citas"}${money && owed > 0 ? ` · debe ${formatUsd(owed)}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={pet ? "Mascotas" : "Pacientes"}
        title={name}
        description={pet ? `${speciesLine(patient)} · de ${ownerName(patient)} · ${visits}` : visits}
        actions={
          <>
            {p.labReports && viewer.has("lab") && (
              <Link
                href={`/dashboard/laboratorio/nuevo?paciente=${patient.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-outline bg-white px-4 text-sm font-medium text-navy hover:border-navy"
              >
                <Icon name="flask" className="size-4" />
                Informe de laboratorio
              </Link>
            )}
            {p.manageSchedule && (
              <Link
                href={`/dashboard/agenda/nueva?paciente=${patient.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal"
              >
                <Icon name="calendar" className="size-4" />
                Agendar cita
              </Link>
            )}
          </>
        }
      />

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Próximas citas" />
            {upcoming.length ? (
              <AppointmentList appointments={upcoming} professionals={professionals.byId} balances={balances} showDate />
            ) : (
              <p className="px-5 py-4 text-sm text-muted">{upcomingPage > 1 ? "No hay más citas en esta página." : "No tiene citas agendadas."}</p>
            )}
            <Pagination path={path} filters={paginationFilters} page={upcomingPage} pageKey="citas" hasNext={upcomingRows.length > PAGE_SIZE} />
          </Card>
          {viewer.has("lab") && (labReports.length > 0 || p.labReports) && (
            <Card>
              <CardHeader title="Laboratorio" hint={pet ? "Informes de resultados de esta mascota" : "Informes de resultados de este paciente"} action={
                labReports.length > 10 ? (
                  <Link href={`/dashboard/laboratorio?paciente=${id}&estado=todos`} className="text-sm font-medium text-teal hover:text-navy">Ver todos</Link>
                ) : undefined
              } />
              {labReports.length ? (
                <ul className="divide-y divide-line">
                  {labReports.slice(0, 10).map((r) => (
                    <li key={r.id}>
                      <Link href={`/dashboard/laboratorio/${r.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-cream">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-mint/25 text-[#135c62]">
                          <Icon name="flask" className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{r.summary.join(" · ") || "Sin exámenes"}</span>
                          <span className="block text-[13px] text-muted">
                            Nº {reportNumber(r.number)} · muestra del {formatDay(localDay(r.sampledAt), "short")}
                          </span>
                        </span>
                        {r.whatsApp && r.whatsApp !== "sending" && (
                          <Badge tone={r.whatsApp === "failed" ? "coral" : r.whatsApp === "read" ? "teal" : "neutral"}>
                            {LAB_WHATSAPP[r.whatsApp]}
                          </Badge>
                        )}
                        {r.status === "final" ? <Badge tone="teal">Validado</Badge> : <Badge tone="outline">Borrador</Badge>}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-4 text-sm text-muted">Todavía no tiene informes de laboratorio.</p>
              )}
            </Card>
          )}
          <Card>
            <CardHeader title="Historial" hint="Citas anteriores, de la más reciente a la más antigua" />
            {past.length ? (
              <AppointmentList appointments={past} professionals={professionals.byId} balances={balances} showDate />
            ) : (
              <EmptyState icon="calendar" title={pastPage > 1 ? "No hay más citas en esta página" : "Sin citas anteriores"}>
                Aquí aparecerán sus visitas al centro.
              </EmptyState>
            )}
            <Pagination path={path} filters={paginationFilters} page={pastPage} pageKey="historial" hasNext={pastRows.length > PAGE_SIZE} />
          </Card>
        </div>

        <Card>
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            {pet ? <PetMark /> : <Avatar name={name} />}
            <div className="min-w-0">
              <p className="truncate font-medium">{name}</p>
              <p className="text-[13px] text-muted">Registrado el {formatDay(localDay(patient.created_at), "short")}</p>
            </div>
          </div>
          <dl className="grid gap-3 px-5 py-4 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="grid grid-cols-[100px_1fr] gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ))}
            {origin && (
              <div className="grid grid-cols-[100px_1fr] gap-3">
                <dt className="text-muted">Llegó por</dt>
                <dd className="min-w-0 break-words">
                  <Link href={`/dashboard/leads/${origin.id}`} className="inline-flex items-center gap-1 font-medium text-teal hover:text-navy">
                    {SOURCE_INFO[origin.source]?.label ?? "Lead"}
                    {origin.campaign ? ` · ${origin.campaign.name}` : ""}
                    <Icon name="chat" className="size-3.5" />
                  </Link>
                  <span className="block text-[12px] text-stone">Su conversación de WhatsApp sigue en Leads</span>
                </dd>
              </div>
            )}
            {patient.notes && (
              <div className="grid grid-cols-[100px_1fr] gap-3">
                <dt className="text-muted">Notas</dt>
                <dd className="min-w-0 whitespace-pre-line">{patient.notes}</dd>
              </div>
            )}
          </dl>
          {p.manageSchedule && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-5 py-3.5">
              {pet ? (
                <Modal trigger="Editar datos" triggerIcon="paw" title="Editar mascota" description={`${name} · de ${ownerName(patient)}`} icon="paw" size="lg">
                  <PetForm pet={patient} today={today} inModal />
                </Modal>
              ) : (
                <Modal trigger="Editar datos" triggerIcon="patients" title="Editar paciente" description={name} icon="patients" size="lg">
                  <PatientForm patient={patient} today={today} inModal />
                </Modal>
              )}
              {/* Pets come with the lab; their owner's details start the form. */}
              {viewer.has("lab") && (
                <Link
                  href={`/dashboard/mascotas/nueva?propietario=${patient.id}`}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-teal hover:text-navy"
                >
                  <Icon name="paw" className="size-4" />
                  {pet ? "Otra mascota de este propietario" : "Registrar una mascota suya"}
                </Link>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
