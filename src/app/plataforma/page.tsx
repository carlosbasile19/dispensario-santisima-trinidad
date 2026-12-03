import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Icon } from "@/components/crm/icons";
import { Card, CardHeader, PageHeader, RowsSkeleton, StatGrid, StatGridSkeleton, td, th } from "@/components/crm/ui";
import { allowedFeatures } from "@/lib/crm/features";
import { formatUsd } from "@/lib/crm/money";
import { getClinics, requirePlatformAdmin, type Clinic } from "@/lib/platform";
import { enterClinic } from "./actions";
import { ClinicBadge } from "./clinic-badge";

export const metadata: Metadata = { title: "Clínicas" };

const FIGURES = ["Clínicas activas", "Médicos", "Pacientes", "Cobrado este mes"] as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "5 de 7": the features a clinic has on, out of those it can have. */
function featureCount(clinic: Clinic) {
  const available = allowedFeatures(clinic.is_primary);
  return `${clinic.features.filter((feature) => available.includes(feature)).length} de ${available.length}`;
}

// Plataforma → Clínicas: every clinic on the platform side by side, with the
// figures that say how each is doing, and the way into each one. The list is
// an organizations table (name, key counts, one action per row), as admin
// consoles lay them out; on a phone each clinic is a card.
export default async function ClinicsPage() {
  const profile = await requirePlatformAdmin();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Plataforma"
        title="Clínicas"
        description="La clínica principal y sus clínicas aliadas. Cada una tiene sus propios pacientes, agenda, tarifas y equipo; desde aquí las creas, eliges qué funciones usa cada una y entras a trabajar en cualquiera."
        actions={
          <Link
            href="/plataforma/nueva"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal"
          >
            <Icon name="plus" className="size-4" />
            Nueva clínica
          </Link>
        }
      />

      <Suspense
        fallback={
          <>
            <StatGridSkeleton labels={FIGURES} />
            <Card>
              <CardHeader title="Todas las clínicas" hint="Cargando…" />
              <RowsSkeleton rows={3} />
            </Card>
          </>
        }
      >
        <Clinics workingIn={profile.clinic?.id ?? null} />
      </Suspense>
    </div>
  );
}

async function Clinics({ workingIn }: { workingIn: string | null }) {
  const clinics = await getClinics();
  const active = clinics.filter((c) => c.status === "active");
  const sum = (pick: (c: Clinic) => number) => clinics.reduce((total, c) => total + pick(c), 0);

  return (
    <>
      <StatGrid
        stats={[
          {
            label: FIGURES[0],
            value: String(active.length),
            hint: clinics.length > active.length ? plural(clinics.length - active.length, "suspendida", "suspendidas") : "Ninguna suspendida",
          },
          { label: FIGURES[1], value: String(sum((c) => c.figures.doctors)), hint: `${sum((c) => c.figures.members)} cuentas en total` },
          { label: FIGURES[2], value: String(sum((c) => c.figures.patients)), hint: `${sum((c) => c.figures.visitsMonth)} citas este mes` },
          { label: FIGURES[3], value: formatUsd(sum((c) => c.figures.collectedMonthUsd)), hint: "Entre todas las clínicas" },
        ]}
      />

      <Card className="overflow-x-auto">
        <CardHeader title="Todas las clínicas" hint={plural(clinics.length, "clínica", "clínicas")} />

        <ul className="divide-y divide-line lg:hidden">
          {clinics.map((clinic) => (
            <li key={clinic.id} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <ClinicName clinic={clinic} here={clinic.id === workingIn} />
                <ClinicBadge clinic={clinic} />
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] text-muted">
                <Figure label="Médicos" value={String(clinic.figures.doctors)} />
                <Figure label="Pacientes" value={String(clinic.figures.patients)} />
                <Figure label="Citas del mes" value={String(clinic.figures.visitsMonth)} />
                <Figure label="Cobrado del mes" value={formatUsd(clinic.figures.collectedMonthUsd)} />
              </dl>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-muted">{featureCount(clinic)} funciones</span>
                <RowActions clinic={clinic} />
              </div>
            </li>
          ))}
        </ul>

        <table className="hidden w-full min-w-[960px] border-collapse lg:table">
          <thead>
            <tr className="border-b border-line">
              <th className={th}>Clínica</th>
              <th className={th}>Estado</th>
              <th className={`${th} text-right`}>Médicos</th>
              <th className={`${th} text-right`}>Pacientes</th>
              <th className={`${th} text-right`}>Citas del mes</th>
              <th className={`${th} text-right`}>Cobrado del mes</th>
              <th className={th}>Funciones</th>
              <th className={th}>
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {clinics.map((clinic) => (
              <tr key={clinic.id}>
                <td className={td}>
                  <ClinicName clinic={clinic} here={clinic.id === workingIn} />
                </td>
                <td className={td}>
                  <ClinicBadge clinic={clinic} />
                </td>
                <td className={`${td} text-right font-mono`}>{clinic.figures.doctors}</td>
                <td className={`${td} text-right font-mono`}>{clinic.figures.patients}</td>
                <td className={`${td} text-right font-mono`}>{clinic.figures.visitsMonth}</td>
                <td className={`${td} text-right font-mono whitespace-nowrap`}>{formatUsd(clinic.figures.collectedMonthUsd)}</td>
                <td className={`${td} whitespace-nowrap text-muted`}>
                  {featureCount(clinic)}
                </td>
                <td className={td}>
                  <RowActions clinic={clinic} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function ClinicName({ clinic, here }: { clinic: Clinic; here: boolean }) {
  return (
    <Link href={`/plataforma/${clinic.id}`} className="group flex min-w-0 items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-frost text-navy">
        <Icon name={clinic.is_primary ? "star" : "building"} className="size-[18px]" />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-medium group-hover:text-teal">{clinic.name}</span>
        <span className="mt-0.5 block truncate text-[13px] text-muted">
          {[clinic.specialty, here ? "Trabajando aquí" : null].filter(Boolean).join(" · ") || "Sin especialidad indicada"}
        </span>
      </span>
    </Link>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt>{label}</dt>
      <dd className="font-mono text-sm text-navy">{value}</dd>
    </div>
  );
}

function RowActions({ clinic }: { clinic: Clinic }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <Link
        href={`/plataforma/${clinic.id}`}
        className="inline-flex h-9 items-center rounded-lg border border-outline bg-white px-3 text-[13px] font-medium whitespace-nowrap text-navy hover:border-navy"
      >
        Administrar
      </Link>
      <form action={enterClinic}>
        <input type="hidden" name="clinic" value={clinic.id} />
        <button
          type="submit"
          aria-label={`Entrar a ${clinic.name}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-navy px-3 text-[13px] font-medium whitespace-nowrap text-white hover:bg-teal"
        >
          Entrar
          <Icon name="arrow-right" className="size-4" />
        </button>
      </form>
    </div>
  );
}
