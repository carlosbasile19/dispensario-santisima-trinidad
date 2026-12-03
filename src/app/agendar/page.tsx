import type { Metadata } from "next";
import { Suspense } from "react";

import { Icon, type IconName } from "@/components/crm/icons";
import { Directory, DirectorySkeleton } from "./directory";

export const metadata: Metadata = {
  title: "Agenda tu cita en línea",
  description:
    "Elige con quién quieres atenderte, el día y la hora. Agenda tu cita en el Centro Médico Integral Santísima Trinidad, Ciudad Bolívar, sin llamadas.",
};

const PROMISES: { icon: IconName; title: string; text: string }[] = [
  { icon: "calendar-check", title: "En pocos pasos", text: "Eliges el día y la hora que te quedan mejor." },
  { icon: "id-card", title: "Con tu cédula", text: "Sin crear cuentas ni contraseñas." },
  { icon: "lock", title: "Datos protegidos", text: "Tu ficha nunca se muestra en la página." },
];

// The general booking link: every professional whose calendar takes online
// bookings. The heading is static; the list streams in.
export default function BookingDirectoryPage() {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pt-10 pb-16 sm:px-8 sm:pt-16">
      <div className="hero-stagger max-w-[680px]">
        <p className="text-[13px] tracking-[0.16em] text-teal uppercase">Agenda en línea</p>
        <h1 className="mt-4 font-serif text-[clamp(40px,6vw,64px)] leading-[1.02] tracking-[-0.02em] text-balance">
          Tu cita, <i className="text-teal">cuando te quede mejor.</i>
        </h1>
        <p className="mt-5 text-[18px] leading-relaxed text-pretty text-ink">
          Elige con quién quieres atenderte y reserva el día y la hora. Te esperamos en el centro.
        </p>
      </div>

      <ul className="mt-9 grid gap-x-8 gap-y-3 border-y border-line py-5 sm:grid-cols-3">
        {PROMISES.map((p) => (
          <li key={p.title} className="flex items-start gap-3">
            <Icon name={p.icon} className="mt-0.5 size-5 shrink-0 text-teal" />
            <span className="text-[14px] leading-snug text-ink">
              <span className="block font-medium text-navy">{p.title}</span>
              {p.text}
            </span>
          </li>
        ))}
      </ul>

      <Suspense fallback={<DirectorySkeleton />}>
        <Directory />
      </Suspense>
    </div>
  );
}
