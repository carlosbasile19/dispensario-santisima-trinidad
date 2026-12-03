import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Directory, DirectorySkeleton } from "@/app/agendar/directory";
import { getPartnerClinic } from "@/lib/booking/data";

type Props = PageProps<"/c/[clinic]/agendar">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { clinic: slug } = await params;
  const clinic = await getPartnerClinic(slug);
  if (!clinic || clinic === "unavailable") return { title: "Agenda tu cita en línea" };
  return { title: `Agenda tu cita · ${clinic.contact.name}`, description: `Elige el día y la hora de tu cita en ${clinic.contact.name}.` };
}

// A partner clinic's general booking link: its professionals whose calendars
// take online bookings.
export default function PartnerDirectoryPage({ params }: Props) {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pt-10 pb-16 sm:px-8 sm:pt-16">
      <div className="hero-stagger max-w-[680px]">
        <p className="text-[13px] tracking-[0.16em] text-teal uppercase">Agenda en línea</p>
        <h1 className="mt-4 font-serif text-[clamp(40px,6vw,64px)] leading-[1.02] tracking-[-0.02em] text-balance">
          Tu cita, <i className="text-teal">cuando te quede mejor.</i>
        </h1>
        <p className="mt-5 text-[18px] leading-relaxed text-pretty text-ink">Elige con quién quieres atenderte y reserva el día y la hora.</p>
      </div>
      <Suspense fallback={<DirectorySkeleton />}>
        <PartnerDirectory params={params} />
      </Suspense>
    </div>
  );
}

async function PartnerDirectory({ params }: Pick<Props, "params">) {
  const { clinic: slug } = await params;
  const clinic = await getPartnerClinic(slug);
  if (!clinic || clinic === "unavailable") notFound();
  return <Directory clinic={clinic.contact} clinicSlug={slug} />;
}
