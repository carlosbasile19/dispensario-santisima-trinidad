import type { Metadata } from "next";
import Link from "next/link";

import { Icon } from "@/components/crm/icons";
import { PageHeader } from "@/components/crm/ui";
import { allowedFeatures } from "@/lib/crm/features";
import { requirePlatformAdmin } from "@/lib/platform";
import { NewClinicForm } from "../clinic-form";

export const metadata: Metadata = { title: "Nueva clínica" };

// A partner clinic starts with every feature a partner can have switched on;
// switching off what it does not use takes one tap here or later.
export default async function NewClinicPage() {
  await requirePlatformAdmin();
  return (
    <div className="flex max-w-[920px] flex-col gap-6">
      <Link href="/plataforma" className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-teal hover:text-navy">
        <Icon name="arrow-left" className="size-4" />
        Clínicas
      </Link>
      <PageHeader
        eyebrow="Plataforma"
        title="Nueva clínica aliada"
        description="Nace con su propia agenda, pacientes, tarifas y equipo, separados de los de las demás clínicas."
      />
      <NewClinicForm features={allowedFeatures(false)} />
    </div>
  );
}
