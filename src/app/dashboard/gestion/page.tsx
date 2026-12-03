import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Card, CardHeader, EmptyState, NoAccess, PageHeader, Skeleton } from "@/components/crm/ui";
import { AREA_LABEL, SERVICE_AREAS, type ServiceArea } from "@/lib/crm/clinic";
import { getServices } from "@/lib/crm/data";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";
import { ADDRESS_SHORT, HOURS, LEGAL_NAME, PHONE_DISPLAY, RIF } from "@/lib/site-config";

export const metadata: Metadata = { title: "Gestión" };

// Gestión (administrators only): how the centre is set up. The legal details
// come from the site config; services and prices live in Contabilidad. Only
// the service counts stream in.
export default async function ManagementPage() {
  const viewer = await getViewer();
  if (!viewer.permissions.management) return <NoAccess role={viewer.role} section="Gestión" />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Administración"
        title="Gestión del centro"
        description="Los datos del centro y sus servicios."
      />

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader
            title="Servicios"
            hint="Sus precios se administran en Contabilidad"
            action={
              viewer.permissions.accounting && (
                <Link href="/dashboard/contabilidad/tarifas" className="text-sm font-medium text-teal hover:text-navy">
                  Ir a Tarifas
                </Link>
              )
            }
          />
          <Suspense fallback={<AreaCounts />}>
            <ServiceCounts />
          </Suspense>
        </Card>

        <Card>
          <CardHeader title="Datos del centro" hint={viewer.clinic.isPrimary ? undefined : "Los edita quien administra la plataforma"} />
          <Suspense fallback={<ClinicDetails details={null} />}>
            <ClinicDetailsOf clinicId={viewer.clinic.id} main={viewer.clinic.isPrimary} />
          </Suspense>
        </Card>
      </div>
    </div>
  );
}

const MAIN_DETAILS: [string, string][] = [
  ["Razón social", LEGAL_NAME],
  ["RIF", RIF],
  ["Dirección", ADDRESS_SHORT],
  ["Teléfono", PHONE_DISPLAY],
  ["Horario", HOURS],
];

function ClinicDetails({ details }: { details: [string, string][] | null }) {
  return (
    <dl aria-busy={details ? undefined : true} className="grid gap-4 px-5 py-4 text-sm">
      {(details ?? MAIN_DETAILS.slice(0, 4).map(([label]) => [label, ""] as [string, string])).map(([label, value]) => (
        <div key={label}>
          <dt className="text-[12px] tracking-[0.04em] text-stone uppercase">{label}</dt>
          <dd className="mt-1">{details ? value : <Skeleton className="w-40" />}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The main clinic's details come from the site config; a partner clinic's, from the platform. */
async function ClinicDetailsOf({ clinicId, main }: { clinicId: string; main: boolean }) {
  if (main) return <ClinicDetails details={MAIN_DETAILS} />;
  const supabase = await createClient();
  const { data } = await supabase.from("clinics").select("name, legal_name, rif, address, phone").eq("id", clinicId).maybeSingle();
  return (
    <ClinicDetails
      details={[
        ["Razón social", data?.legal_name ?? data?.name ?? "Sin indicar"],
        ["RIF", data?.rif ?? "Sin indicar"],
        ["Dirección", data?.address ?? "Sin indicar"],
        ["Teléfono", data?.phone ?? "Sin indicar"],
      ]}
    />
  );
}

/** Active services per area; without `active`, the counts are still loading. */
function AreaCounts({ active }: { active?: Record<ServiceArea, number> }) {
  return (
    <dl aria-busy={active ? undefined : true} className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-3">
      {SERVICE_AREAS.map((area) => (
        <div key={area}>
          <dt className="text-[12px] tracking-[0.04em] text-stone uppercase">{AREA_LABEL[area]}</dt>
          <dd className="mt-1">
            {active ? (
              `${active[area]} ${active[area] === 1 ? "servicio activo" : "servicios activos"}`
            ) : (
              <Skeleton className="w-32" />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

async function ServiceCounts() {
  const services = await getServices();
  if (!services.length) {
    return (
      <EmptyState icon="building" title="Todavía no hay servicios cargados">
        Carga los servicios y sus precios en Contabilidad, en la pestaña Tarifas.
      </EmptyState>
    );
  }
  const active = Object.fromEntries(
    SERVICE_AREAS.map((area) => [area, services.filter((s) => s.area === area && s.active).length]),
  ) as Record<ServiceArea, number>;
  return <AreaCounts active={active} />;
}
