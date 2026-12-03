import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ActionForm, SubmitButton } from "@/components/crm/forms";
import { Icon } from "@/components/crm/icons";
import { Avatar, Badge, Card, CardHeader, EmptyState, PageHeader, RoleBadge, RowsSkeleton, Skeleton, StatGrid } from "@/components/crm/ui";
import { isUuid, param } from "@/lib/crm/clinic";
import { allowedFeatures } from "@/lib/crm/features";
import { formatUsd } from "@/lib/crm/money";
import { getClinic, getClinicMembers, requirePlatformAdmin } from "@/lib/platform";
import { NewAccount, ResetAccountPassword } from "../accounts";
import { enterClinic, setClinicStatus } from "../actions";
import { ClinicBadge } from "../clinic-badge";
import { ClinicDetailsForm } from "../clinic-form";
import { FeatureSwitches } from "../feature-switches";

export const metadata: Metadata = { title: "Clínica" };

type Props = PageProps<"/plataforma/[id]">;

const joined = new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Caracas" });

// One clinic, from the platform: how it is doing, the features it uses, its
// details and its team. Working with its patients and agenda happens inside
// the clinic ("Entrar"), never here: this page shows counts only.
export default async function ClinicPage({ params, searchParams }: Props) {
  const profile = await requirePlatformAdmin();
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow="Plataforma · Clínicas" title={<Skeleton className="w-72" />} description={<Skeleton className="w-60" />} />
          <Card>
            <RowsSkeleton rows={4} />
          </Card>
        </div>
      }
    >
      <ClinicView params={params} searchParams={searchParams} selfId={profile.id} workingIn={profile.clinic?.id ?? null} />
    </Suspense>
  );
}

async function ClinicView({
  params,
  searchParams,
  selfId,
  workingIn,
}: {
  params: Props["params"];
  searchParams: Props["searchParams"];
  selfId: string;
  workingIn: string | null;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const [clinic, members] = await Promise.all([getClinic(id), getClinicMembers(id)]);
  if (!clinic) notFound();

  const available = allowedFeatures(clinic.is_primary);
  const on = clinic.features.filter((feature) => available.includes(feature));
  const justCreated = param(query.creada) === "1";
  const suspended = clinic.status !== "active";
  const f = clinic.figures;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/plataforma" className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-teal hover:text-navy">
        <Icon name="arrow-left" className="size-4" />
        Clínicas
      </Link>

      <PageHeader
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-2">
            Plataforma · Clínica
            <ClinicBadge clinic={clinic} />
            {clinic.id === workingIn && <Badge tone="navy">Trabajando aquí</Badge>}
          </span>
        }
        title={clinic.name}
        description={clinic.specialty ?? "Sin especialidad indicada"}
        actions={
          <form action={enterClinic}>
            <input type="hidden" name="clinic" value={clinic.id} />
            <button
              type="submit"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal"
            >
              Entrar a la clínica
              <Icon name="arrow-right" className="size-4" />
            </button>
          </form>
        }
      />

      {justCreated && (
        <p role="status" className="rounded-xl border border-mint bg-mint/20 px-4 py-3 text-sm text-[#135c62]">
          La clínica está creada. Ahora abre la cuenta de su administrador o de su médico, más abajo en «Equipo».
        </p>
      )}
      {suspended && (
        <p role="status" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-sm text-[#b03a36]">
          Clínica suspendida: sus miembros no pueden entrar y sus páginas públicas no reciben citas. Sus datos se conservan.
        </p>
      )}

      <StatGrid
        stats={[
          { label: "Médicos", value: String(f.doctors), hint: `${f.members} ${f.members === 1 ? "cuenta" : "cuentas"} con acceso` },
          { label: "Pacientes", value: String(f.patients), hint: `${f.visitsUpcoming} citas por venir` },
          { label: "Citas del mes", value: String(f.visitsMonth), hint: "Sin canceladas ni inasistencias" },
          { label: "Cobrado del mes", value: formatUsd(f.collectedMonthUsd), hint: "En dólares, a la tasa BCV de cada día" },
        ]}
      />

      <Card>
        <CardHeader
          title="Funciones"
          hint={`${on.length} de ${available.length} activas · cada cambio se guarda al momento`}
        />
        <FeatureSwitches clinicId={clinic.id} features={clinic.features} isPrimary={clinic.is_primary} />
      </Card>

      <Card>
        <CardHeader
          title="Equipo"
          hint={
            members.length
              ? `${members.length} ${members.length === 1 ? "cuenta" : "cuentas"} · los perfiles se cambian dentro de la clínica, en Miembros`
              : "Todavía no tiene cuentas"
          }
        />
        {members.length ? (
          <ul className="divide-y divide-line">
            {members.map((member) => {
              const name = member.full_name?.trim() || member.email || "Sin nombre";
              return (
                <li key={member.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5">
                  <Avatar name={name} src={member.avatar_url} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-medium">{name}</span>
                    <span className="mt-0.5 block truncate text-[13px] text-muted">
                      {member.email} · Alta: {joined.format(new Date(member.created_at))}
                    </span>
                  </span>
                  {member.role ? <RoleBadge role={member.role} /> : <Badge tone="outline">Sin perfil</Badge>}
                  {member.id === selfId ? <span className="text-[13px] text-stone">Tú</span> : <ResetAccountPassword memberId={member.id} />}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon="team" title="Sin equipo todavía">
            Abre la primera cuenta, la de su administrador, con el formulario de abajo. Esa persona podrá crear las demás.
          </EmptyState>
        )}
        <div className="border-t border-line">
          <p className="px-4 pt-4 text-[13px] font-medium text-navy sm:px-5">Abrir una cuenta en esta clínica</p>
          <NewAccount clinicId={clinic.id} firstAccount={members.length === 0} />
        </div>
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title="Datos de la clínica" />
          <ClinicDetailsForm clinic={clinic} />
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Enlaces públicos" hint="Lo que ven sus pacientes" />
            <dl className="grid gap-4 px-4 py-4 text-sm sm:px-5">
              <PublicLink
                label="Reserva en línea"
                on={clinic.features.includes("booking")}
                href={clinic.is_primary ? "/agendar" : `/c/${clinic.slug}/agendar`}
              />
              <PublicLink
                label="Formulario de información (leads)"
                on={clinic.features.includes("leads")}
                href={clinic.is_primary ? "/informacion" : `/c/${clinic.slug}/informacion`}
              />
            </dl>
          </Card>

          {!clinic.is_primary && (
            <Card>
              <CardHeader title={suspended ? "Reactivar" : "Suspender"} />
              <ActionForm action={setClinicStatus} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
                <input type="hidden" name="id" value={clinic.id} />
                <input type="hidden" name="status" value={suspended ? "active" : "suspended"} />
                <p className="text-[13px] text-muted">
                  {suspended
                    ? "Sus miembros vuelven a entrar y sus páginas públicas vuelven a recibir citas."
                    : "Sus miembros dejan de poder entrar y sus páginas públicas dejan de recibir citas. No se borra nada, y se puede reactivar cuando quieras."}
                </p>
                <div>
                  <SubmitButton variant={suspended ? "secondary" : "danger"} icon={suspended ? "play" : "pause"} pendingLabel="Guardando…">
                    {suspended ? "Reactivar clínica" : "Suspender clínica"}
                  </SubmitButton>
                </div>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function PublicLink({ label, on, href }: { label: string; on: boolean; href: string }) {
  return (
    <div>
      <dt className="text-[12px] tracking-[0.04em] text-stone uppercase">{label}</dt>
      <dd className="mt-1">
        {on ? (
          <Link href={href} target="_blank" className="inline-flex items-center gap-1.5 font-mono text-[13px] break-all text-teal hover:text-navy">
            {href}
            <Icon name="external" className="size-3.5" />
          </Link>
        ) : (
          <span className="text-[13px] text-muted">Función apagada</span>
        )}
      </dd>
    </div>
  );
}
