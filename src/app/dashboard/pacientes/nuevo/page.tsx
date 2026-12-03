import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardHeader, FormSkeleton, NoAccess, PageHeader, Skeleton } from "@/components/crm/ui";
import { clinicToday, isIsoDate, isTime, isUuid, param } from "@/lib/crm/clinic";
import { formatPhone } from "@/lib/booking/phone";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";
import { PatientForm } from "../patient-form";

export const metadata: Metadata = { title: "Registrar paciente" };

type SearchParams = PageProps<"/dashboard/pacientes/nuevo">["searchParams"];

// Registers a patient (front desk and administrators). Opened from
// "Nueva cita" (?agendar=1), it continues to booking once saved. That flag
// and the clinic clock (the latest birth date) stream in; the rest is static.
export default async function NewPatientPage({ searchParams }: PageProps<"/dashboard/pacientes/nuevo">) {
  const viewer = await getViewer();
  if (!viewer.permissions.manageSchedule) return <NoAccess role={viewer.role} section="Registrar paciente" />;

  return (
    <div className="flex max-w-[860px] flex-col gap-6">
      <Suspense
        fallback={
          <PageHeader
            eyebrow={<Skeleton className="w-20" />}
            title="Registrar paciente"
            description={<Skeleton className="w-80" />}
          />
        }
      >
        <Header searchParams={searchParams} />
      </Suspense>
      <Card>
        <CardHeader title="Datos del paciente" hint="Solo los nombres y los apellidos son obligatorios" />
        <Suspense fallback={<FormSkeleton fields={6} className="px-5 py-5 sm:grid-cols-2" />}>
          <NewPatientForm searchParams={searchParams} />
        </Suspense>
      </Card>
    </div>
  );
}

const thenBook = (params: Awaited<SearchParams>) => param(params.agendar) === "1";
const leadParam = (params: Awaited<SearchParams>) => {
  const lead = param(params.lead);
  return isUuid(lead) ? lead : null;
};

/** A lead being converted: its details start the form. */
async function leadPrefill(id: string | null) {
  if (!id) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("leads")
    .select("id, first_name, last_name, phone, phone_e164, email, whatsapp_consent, converted_at")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.converted_at) return null;
  return {
    id: data.id,
    values: {
      first_name: data.first_name,
      last_name: data.last_name ?? "",
      phone: data.phone_e164 ? formatPhone(data.phone_e164) : data.phone,
      email: data.email,
      whatsapp_consent: data.whatsapp_consent,
    },
  };
}

async function Header({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const book = thenBook(params);
  const lead = leadParam(params);
  return (
    <PageHeader
      eyebrow={book ? "Nueva cita" : lead ? "Leads" : "Pacientes"}
      title={lead ? "Convertir en paciente" : "Registrar paciente"}
      description={
        book
          ? "Registra sus datos y sigue directo a agendar la cita."
          : lead
            ? "Completa su cédula y sus datos. Queda unido al lead, y la campaña que lo trajo se lleva el crédito."
            : "Los datos de contacto e identificación. La historia clínica se lleva aparte."
      }
    />
  );
}

async function NewPatientForm({ searchParams }: { searchParams: SearchParams }) {
  const [params, today] = await Promise.all([searchParams, clinicToday()]);
  const lead = await leadPrefill(leadParam(params));
  const day = param(params.fecha);
  const time = param(params.hora);
  const professional = param(params.profesional);
  return (
    <PatientForm
      thenBook={thenBook(params)}
      day={isIsoDate(day) ? day : undefined}
      time={isTime(time) ? time : undefined}
      professionalId={isUuid(professional) ? professional : undefined}
      today={today}
      prefill={lead?.values}
      leadId={lead?.id}
    />
  );
}
