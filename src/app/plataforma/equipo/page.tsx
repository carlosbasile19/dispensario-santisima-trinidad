import type { Metadata } from "next";
import { Suspense } from "react";

import { ActionForm, Field, SubmitButton } from "@/components/crm/forms";
import { inputClass } from "@/components/crm/styles";
import { Avatar, Card, CardHeader, PageHeader, RowsSkeleton } from "@/components/crm/ui";
import { getPlatformTeam, requirePlatformAdmin } from "@/lib/platform";
import { addPlatformAdmin, removePlatformAdmin } from "../actions";

export const metadata: Metadata = { title: "Equipo de plataforma" };

const since = new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Caracas" });

// Plataforma → Equipo: the few people who run the platform. Each one sees
// every clinic and can work inside any of them as its administrator, so the
// list is kept short on purpose.
export default async function PlatformTeamPage() {
  const profile = await requirePlatformAdmin();
  return (
    <div className="flex max-w-[920px] flex-col gap-6">
      <PageHeader
        eyebrow="Plataforma"
        title="Equipo de plataforma"
        description="Quienes administran la plataforma: crean clínicas, eligen sus funciones y pueden entrar a cualquiera como administrador. Mantén esta lista corta."
      />

      <Card>
        <CardHeader title="Con acceso a la plataforma" />
        <Suspense fallback={<RowsSkeleton rows={2} />}>
          <Team selfId={profile.id} />
        </Suspense>
      </Card>

      <Card>
        <CardHeader title="Dar acceso" hint="A una persona que ya tiene cuenta en alguna clínica" />
        <ActionForm action={addPlatformAdmin} resetOnSuccess className="flex flex-col gap-3 px-4 py-5 sm:px-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field label="Correo de la cuenta" className="flex-1">
              <input name="email" type="email" required autoComplete="off" className={inputClass} />
            </Field>
            <SubmitButton icon="shield" pendingLabel="Guardando…">
              Dar acceso
            </SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

async function Team({ selfId }: { selfId: string }) {
  const team = await getPlatformTeam();
  return (
    <ul className="divide-y divide-line">
      {team.map((member) => (
        <li key={member.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5">
          <Avatar name={member.name} src={member.avatarUrl} />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate font-medium">{member.name}</span>
            <span className="mt-0.5 block truncate text-[13px] text-muted">
              {[member.email, member.clinic ?? "Sin clínica propia", `Desde ${since.format(new Date(member.since))}`].filter(Boolean).join(" · ")}
            </span>
          </span>
          {member.id === selfId ? (
            <span className="text-[13px] text-stone">Tú</span>
          ) : (
            <ActionForm action={removePlatformAdmin} className="flex flex-col items-end gap-1">
              <input type="hidden" name="user" value={member.id} />
              <SubmitButton variant="danger" size="sm" pendingLabel="Quitando…">
                Quitar acceso
              </SubmitButton>
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}
