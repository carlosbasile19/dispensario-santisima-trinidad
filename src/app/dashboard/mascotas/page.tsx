import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Pagination } from "@/components/crm/pagination";
import { SearchForm } from "@/components/crm/search-form";
import { Icon } from "@/components/crm/icons";
import { PetMark } from "@/components/crm/pet-mark";
import { Card, CardHeader, EmptyState, PageHeader, RowsSkeleton, Skeleton, td, th } from "@/components/crm/ui";
import { ageFrom } from "@/lib/crm/age";
import { clinicToday, formatDay, localDay, param } from "@/lib/crm/clinic";
import { PAGE_SIZE, pageNumber } from "@/lib/crm/pagination";
import { ownerDocument, ownerName, speciesLine } from "@/lib/crm/pets";
import { getViewer, type Viewer } from "@/lib/crm/viewer";
import { formatAge } from "@/lib/lab/reference";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Mascotas" };

// Mascotas: the pets the laboratory runs blood tests for, each with its
// owner's contact. They are patients (visits, payments, lab reports) listed
// apart from the people. Search by the pet's name, the owner's or the owner's cédula.
export default async function PetsPage({ searchParams }: PageProps<"/dashboard/mascotas">) {
  const viewer = await getViewer();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Laboratorio"
        title="Mascotas"
        description="Las mascotas a las que el laboratorio les hace exámenes, con los datos de su propietario."
        actions={
          viewer.permissions.manageSchedule && (
            <Link
              href="/dashboard/mascotas/nueva"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal"
            >
              <Icon name="plus" className="size-4" />
              Registrar mascota
            </Link>
          )
        }
      />

      <Card className="overflow-x-auto">
        <Suspense
          fallback={
            <>
              <CardHeader
                title={<Skeleton className="w-24" />}
                hint={<Skeleton className="w-48" />}
                action={<span className="h-9 w-[244px] rounded-lg border border-line bg-white sm:w-[304px]" />}
              />
              <RowsSkeleton rows={5} />
            </>
          }
        >
          <PetTable searchParams={searchParams} viewer={viewer} />
        </Suspense>
      </Card>
    </div>
  );
}

async function PetTable({ searchParams, viewer }: { searchParams: PageProps<"/dashboard/mascotas">["searchParams"]; viewer: Viewer }) {
  const [params, today] = await Promise.all([searchParams, clinicToday()]);
  const query = param(params.q).trim().slice(0, 80);
  const page = pageNumber(params.pagina);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_patients_page", {
    query, page_offset: (page - 1) * PAGE_SIZE, page_size: PAGE_SIZE + 1, patient_kind: "pet",
  });
  if (error) throw new Error("No se pudieron cargar las mascotas.");
  const pets = (data ?? []).slice(0, PAGE_SIZE);
  const hasNext = (data?.length ?? 0) > PAGE_SIZE;

  return (
    <>
      <CardHeader
        title={query ? `Resultados para “${query}”` : "Todas"}
        hint={`${pets.length} ${pets.length === 1 ? "mascota" : "mascotas"} en esta página, por apellido del propietario`}
        action={<SearchForm path="/dashboard/mascotas" query={query} placeholder="Mascota, propietario o cédula" label="Buscar mascota" />}
      />
      {pets.length ? (
        <>
          {/* Phones and upright tablets: one row per pet, the whole row opens the record. */}
          <ul className="divide-y divide-line lg:hidden">
            {pets.map((p) => (
              <li key={p.id}>
                <Link href={`/dashboard/mascotas/${p.id}`} className="flex items-center gap-3.5 px-4 py-3.5 active:bg-cream sm:px-5">
                  <PetMark />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-medium">{p.first_name}</span>
                    <span className="mt-1 block truncate text-[13px] text-muted">
                      {[speciesLine(p), formatAge(ageFrom(p), today), ownerName(p)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Icon name="chevron-right" className="size-4 text-stone" />
                </Link>
              </li>
            ))}
          </ul>
          <table className="hidden w-full min-w-[820px] border-collapse lg:table">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Mascota</th>
                <th className={th}>Especie</th>
                <th className={th}>Edad</th>
                <th className={th}>Propietario</th>
                <th className={th}>Teléfono</th>
                <th className={th}>Registro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {pets.map((p) => (
                <tr key={p.id} className="hover:bg-cream">
                  <td className={td}>
                    <Link href={`/dashboard/mascotas/${p.id}`} className="flex items-center gap-3 font-medium hover:text-teal">
                      <PetMark size="sm" />
                      {p.first_name}
                    </Link>
                  </td>
                  <td className={td}>{speciesLine(p)}</td>
                  <td className={`${td} whitespace-nowrap`}>{formatAge(ageFrom(p), today) ?? "—"}</td>
                  <td className={td}>
                    <span className="block">{ownerName(p)}</span>
                    <span className="block font-mono text-[12px] text-muted">{ownerDocument(p) ?? "Sin cédula"}</span>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{p.phone ?? "—"}</td>
                  <td className={`${td} whitespace-nowrap text-muted`}>{formatDay(localDay(p.created_at), "short")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <EmptyState
          icon="paw"
          title={page > 1 ? "No hay más mascotas en esta página" : query ? "Ninguna mascota coincide con esa búsqueda" : "Todavía no hay mascotas"}
          action={
            viewer.permissions.manageSchedule ? (
              <Link href="/dashboard/mascotas/nueva" className="text-sm font-medium text-teal hover:text-navy">
                Registrar mascota
              </Link>
            ) : undefined
          }
        >
          {query
            ? "Busca por el nombre de la mascota, el del propietario o su cédula."
            : "Regístrala con los datos de su propietario y prepárale su informe de laboratorio como a cualquier paciente."}
        </EmptyState>
      )}
      <Pagination path="/dashboard/mascotas" filters={{ q: query }} page={page} hasNext={hasNext} />
    </>
  );
}
