import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { InfoForm } from "@/app/informacion/info-form";
import { getPartnerClinic } from "@/lib/booking/data";
import { param } from "@/lib/crm/clinic";

type Props = PageProps<"/c/[clinic]/informacion">;

export const metadata: Metadata = { title: "Solicita información" };

// The landing form of a partner clinic's ads: /c/<slug>/informacion?c=<code>.
// Each request becomes a lead of that clinic, credited to the campaign.
export default function PartnerInformationPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto grid w-full max-w-[1120px] gap-10 px-4 pt-10 pb-16 sm:px-8 sm:pt-16 lg:grid-cols-[1fr_520px] lg:gap-14">
      <div className="hero-stagger">
        <p className="text-[13px] tracking-[0.16em] text-teal uppercase">Solicita información</p>
        <h1 className="mt-4 font-serif text-[clamp(40px,6vw,60px)] leading-[1.02] tracking-[-0.02em] text-balance">
          Cuéntanos qué necesitas, <i className="text-teal">te respondemos pronto.</i>
        </h1>
        <p className="mt-5 max-w-[46ch] text-[18px] leading-relaxed text-pretty text-ink">
          Déjanos tu nombre y tu celular. Una persona de nuestro equipo te contacta y te ayuda a agendar tu cita.
        </p>
      </div>
      <Suspense fallback={<div className="h-[560px] rounded-2xl border border-line bg-white" />}>
        <Form params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Form({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ clinic: slug }, query] = await Promise.all([params, searchParams]);
  const clinic = await getPartnerClinic(slug);
  if (!clinic || clinic === "unavailable" || !clinic.features.includes("leads")) notFound();
  return (
    <InfoForm
      campaign={(param(query.c) || param(query.utm_campaign)).toLowerCase().slice(0, 40)}
      utmSource={param(query.utm_source).slice(0, 40)}
      area=""
    />
  );
}
