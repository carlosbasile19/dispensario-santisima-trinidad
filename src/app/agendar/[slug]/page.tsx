import type { Metadata } from "next";
import { Suspense } from "react";

import { getBookingCalendar } from "@/lib/booking/data";
import { Booking, BookingSkeleton } from "./booking";

type Props = PageProps<"/agendar/[slug]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const calendar = await getBookingCalendar(slug);
  if (!calendar || calendar === "unavailable" || !calendar.clinic.isPrimary) return { title: "Agendar cita" };
  const what = calendar.specialty ? `${calendar.specialty} · ` : "";
  return {
    title: `Agenda con ${calendar.name}`,
    description: `${what}Elige el día y la hora de tu cita con ${calendar.name} en el Centro Médico Integral Santísima Trinidad, Ciudad Bolívar.`,
    openGraph: { title: `Agenda tu cita con ${calendar.name}`, url: `/agendar/${calendar.slug}` },
  };
}

// A calendar's public booking page, the link the centre sends to patients.
// The frame is static; the calendar and its free slots are read fresh on every
// visit (they change as people book) and stream in. A partner clinic's
// calendar is sent on to its own page, /c/<clinic>/agendar/<slug>.
export default function BookingPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-3 py-5 sm:px-8 sm:py-10">
      <Suspense fallback={<BookingSkeleton />}>
        <MainBooking params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function MainBooking({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  return <Booking slug={slug} servicio={query.servicio} />;
}
