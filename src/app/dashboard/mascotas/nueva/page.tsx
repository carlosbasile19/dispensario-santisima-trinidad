import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardHeader, FormSkeleton, NoAccess, PageHeader, Skeleton } from "@/components/crm/ui";
import { clinicToday, isIsoDate, isTime, isUuid, param, patientName } from "@/lib/crm/clinic";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";
import { PetForm, type Pet } from "../pet-form";

export const metadata: Metadata = { title: "Registrar mascota" };

type SearchParams = PageProps<"/dashboard/mascotas/nueva">["searchParams"];

// Registers a pet and its owner (front desk and administrators).
// ?propietario=<id> starts the owner's half from another pet of the same
// owner, or from a patient who brings their pet. ?laboratorio=1 continues to
// the lab's "Nuevo informe" once saved, ?agendar=1 to "Nueva cita".
export default async function NewPetPage({ searchParams }: PageProps<"/dashboard/mascotas/nueva">) {
  const viewer = await getViewer();
  if (!viewer.permissions.manageSchedule) return <NoAccess role={viewer.role} section="Registrar mascota" />;

  return (
    <div className="flex max-w-[900px] flex-col gap-6">
      <Suspense fallback={<PageHeader eyebrow={<Skeleton className="w-20" />} title="Registrar mascota" description={<Skeleton className="w-80" />} />}>
        <Header searchParams={searchParams} />
      </Suspense>
      <Card>
        <CardHeader title="Datos de la mascota y del propietario" hint="Obligatorios: el nombre, la especie, el propietario y su teléfono" />
        <Suspense fallback={<FormSkeleton fields={8} className="px-5 py-5 sm:grid-cols-2" />}>
          <NewPetForm searchParams={searchParams} />
        </Suspense>
      </Card>
    </div>
  );
}

const thenOf = (params: Awaited<SearchParams>) =>
  param(params.laboratorio) === "1" ? ("lab" as const) : param(params.agendar) === "1" ? ("book" as const) : undefined;

/** The owner's half of the form, from a pet of the same owner or from the patient who brings it. */
async function ownerPrefill(id: string): Promise<{ from: string; values: Partial<Pet> } | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data: p } = await supabase
    .from("patients")
    .select("kind, first_name, last_name, id_type, id_number, owner_first_name, owner_last_name, owner_id_type, owner_id_number, phone, email, address, whatsapp_consent")
    .eq("id", id)
    .maybeSingle();
  if (!p) return null;
  const contact = { phone: p.phone, email: p.email, address: p.address, whatsapp_consent: p.whatsapp_consent };
  if (p.kind === "pet") {
    return {
      from: `${p.owner_first_name} ${p.owner_last_name}`,
      values: {
        owner_first_name: p.owner_first_name,
        owner_last_name: p.owner_last_name,
        owner_id_type: p.owner_id_type,
        owner_id_number: p.owner_id_number,
        ...contact,
      },
    };
  }
  return {
    from: patientName(p),
    values: { owner_first_name: p.first_name, owner_last_name: p.last_name, owner_id_type: p.id_type, owner_id_number: p.id_number, ...contact },
  };
}

async function Header({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const then = thenOf(params);
  return (
    <PageHeader
      eyebrow={then === "lab" ? "Laboratorio · Nuevo informe" : then === "book" ? "Nueva cita" : "Mascotas"}
      title="Registrar mascota"
      description={
        then === "lab"
          ? "Registra la mascota y su propietario, y sigue directo a su informe de laboratorio."
          : then === "book"
            ? "Registra la mascota y su propietario, y sigue directo a agendar la cita."
            : "Sus datos y los de su propietario, que es a quien se le avisa y se le envían los resultados."
      }
    />
  );
}

async function NewPetForm({ searchParams }: { searchParams: SearchParams }) {
  const [params, today] = await Promise.all([searchParams, clinicToday()]);
  const owner = await ownerPrefill(param(params.propietario));
  const day = param(params.fecha);
  const time = param(params.hora);
  const professional = param(params.profesional);
  return (
    <>
      {owner && (
        <p className="mx-5 mt-5 rounded-xl bg-mint/15 px-4 py-3 text-sm text-[#135c62]">
          Los datos del propietario vienen de <span className="font-medium">{owner.from}</span>. Revísalos antes de guardar.
        </p>
      )}
      <PetForm
        then={thenOf(params)}
        prefill={owner?.values}
        day={isIsoDate(day) ? day : undefined}
        time={isTime(time) ? time : undefined}
        professionalId={isUuid(professional) ? professional : undefined}
        today={today}
      />
    </>
  );
}
