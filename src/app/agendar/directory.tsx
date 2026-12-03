import Link from "next/link";

import { Icon } from "@/components/crm/icons";
import { MAIN_CLINIC, type ClinicContact } from "@/lib/booking/contact";
import { getBookingDirectory } from "@/lib/booking/data";
import { ProfessionalAvatar } from "./professional-avatar";

// The professionals of a clinic whose calendars take online bookings: the
// main clinic's on /agendar, a partner clinic's on /c/<slug>/agendar.

/** What to offer when nobody can be booked online: a chat, a call, or nothing. */
function Fallback({ clinic }: { clinic: ClinicContact }) {
  if (clinic.whatsappUrl) {
    return (
      <a
        href={clinic.whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-12 items-center gap-2 rounded-xl bg-navy px-5 text-[15px] font-medium text-white hover:bg-teal"
      >
        <Icon name="chat" className="size-[18px]" />
        Agenda por WhatsApp
      </a>
    );
  }
  if (clinic.phone && clinic.phoneTel) {
    return (
      <a href={clinic.phoneTel} className="inline-flex h-12 items-center gap-2 rounded-xl bg-navy px-5 text-[15px] font-medium text-white hover:bg-teal">
        <Icon name="phone" className="size-[18px]" />
        {clinic.phone}
      </a>
    );
  }
  return null;
}

export async function Directory({ clinic = MAIN_CLINIC, clinicSlug }: { clinic?: ClinicContact; clinicSlug?: string }) {
  const entries = await getBookingDirectory(clinicSlug);
  if (entries === "unavailable" || entries.length === 0) {
    return (
      <div className="mt-10 flex flex-col items-start gap-4 rounded-2xl border border-line bg-white p-7">
        <p className="text-[16px] text-ink">
          {entries === "unavailable"
            ? "La reserva en línea no está disponible en este momento."
            : "Muy pronto podrás agendar en línea con nuestros médicos."}
          {clinic.whatsappUrl ? " Mientras tanto, te atendemos por WhatsApp." : clinic.phone ? " Mientras tanto, llámanos." : ""}
        </p>
        <Fallback clinic={clinic} />
      </div>
    );
  }
  return (
    <ul className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {entries.map((entry) => (
        <li key={entry.slug}>
          <Link
            href={`${clinic.basePath}/agendar/${entry.slug}`}
            className="group flex h-full flex-col gap-5 rounded-2xl border border-line bg-white p-6 transition-[border-color,box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:border-outline hover:shadow-[0_24px_48px_-32px_rgba(27,42,85,0.5)]"
          >
            <div className="flex items-center gap-4">
              <ProfessionalAvatar name={entry.name} src={entry.avatarUrl} size="md" />
              <div className="min-w-0">
                <p className="font-serif text-[23px] leading-tight">{entry.name}</p>
                {entry.specialty && <p className="mt-0.5 text-[14px] text-muted">{entry.specialty}</p>}
              </div>
            </div>
            {entry.services.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {entry.services.slice(0, 4).map((name) => (
                  <li key={name} className="rounded-full bg-sand px-2.5 py-1 text-[12px] text-ink">
                    {name}
                  </li>
                ))}
                {entry.services.length > 4 && (
                  <li className="rounded-full px-1.5 py-1 text-[12px] text-stone">+{entry.services.length - 4}</li>
                )}
              </ul>
            )}
            <span className="mt-auto inline-flex items-center gap-2 text-[15px] font-medium text-teal transition-colors group-hover:text-navy">
              Ver horarios
              <Icon name="arrow-right" className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DirectorySkeleton() {
  return (
    <ul aria-busy="true" className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-6">
          <div className="flex items-center gap-4">
            <span className="size-14 animate-pulse rounded-full bg-sand" />
            <span className="flex flex-col gap-2">
              <span className="h-5 w-40 animate-pulse rounded bg-sand" />
              <span className="h-3 w-24 animate-pulse rounded bg-sand" />
            </span>
          </div>
          <span className="h-6 w-3/4 animate-pulse rounded-full bg-sand/70" />
        </li>
      ))}
    </ul>
  );
}
