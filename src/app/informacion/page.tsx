import type { Metadata } from "next";
import { Suspense } from "react";

import { Icon, type IconName } from "@/components/crm/icons";
import { param } from "@/lib/crm/clinic";
import { InfoForm } from "./info-form";

export const metadata: Metadata = {
  title: "Solicita información",
  description:
    "Déjanos tus datos y te escribimos por WhatsApp con precios, horarios y disponibilidad. Centro Médico Integral Santísima Trinidad, Ciudad Bolívar.",
};

const PROMISES: { icon: IconName; title: string; text: string }[] = [
  { icon: "chat", title: "Te escribimos por WhatsApp", text: "Con precios, horarios y disponibilidad." },
  { icon: "stethoscope", title: "Medicina, odontología y laboratorio", text: "Todo en un mismo centro." },
  { icon: "lock", title: "Tus datos, protegidos", text: "Solo los usamos para responderte." },
];

// The landing form of the clinic's ads: /informacion?c=<campaign code>. Each
// request becomes a lead in the platform (Crecimiento › Leads), credited to
// the campaign of the link, and gets a WhatsApp welcome when it accepts.
export default function InformationPage({ searchParams }: PageProps<"/informacion">) {
  return (
    <div className="mx-auto grid w-full max-w-[1120px] gap-10 px-4 pt-10 pb-16 sm:px-8 sm:pt-16 lg:grid-cols-[1fr_520px] lg:gap-14">
      <div className="hero-stagger">
        <p className="text-[13px] tracking-[0.16em] text-teal uppercase">Solicita información</p>
        <h1 className="mt-4 font-serif text-[clamp(40px,6vw,60px)] leading-[1.02] tracking-[-0.02em] text-balance">
          Cuéntanos qué necesitas, <i className="text-teal">te escribimos hoy.</i>
        </h1>
        <p className="mt-5 max-w-[46ch] text-[18px] leading-relaxed text-pretty text-ink">
          Déjanos tu nombre y tu celular. Una persona de nuestro equipo te responde por WhatsApp y te ayuda a agendar tu cita.
        </p>
        <ul className="mt-9 flex flex-col gap-4 border-t border-line pt-6">
          {PROMISES.map((p) => (
            <li key={p.title} className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-teal shadow-[0_0_0_1px_var(--color-line)]">
                <Icon name={p.icon} className="size-5" />
              </span>
              <span className="text-[15px] leading-snug text-ink">
                <span className="block font-medium text-navy">{p.title}</span>
                {p.text}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Suspense fallback={<div className="h-[640px] rounded-2xl border border-line bg-white" />}>
        <Form searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Form({ searchParams }: { searchParams: PageProps<"/informacion">["searchParams"] }) {
  const params = await searchParams;
  const area = param(params.area);
  return (
    <InfoForm
      campaign={(param(params.c) || param(params.utm_campaign)).toLowerCase().slice(0, 40)}
      utmSource={param(params.utm_source).slice(0, 40)}
      area={["medicina", "odontologia", "bioanalisis"].includes(area) ? area : ""}
    />
  );
}
