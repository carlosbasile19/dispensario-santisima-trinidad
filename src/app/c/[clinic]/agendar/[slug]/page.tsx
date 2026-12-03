import type { Metadata } from "next";
import { Suspense } from "react";

import { Booking, BookingSkeleton } from "@/app/agendar/[slug]/booking";
import { getBookingCalendar } from "@/lib/booking/data";

type Props = PageProps<"/c/[clinic]/agendar/[slug]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const calendar = await getBookingCalendar(slug);
  if (!calendar || calendar === "unavailable") return { title: "Agendar cita" };
  return {
    title: `Agenda con ${calendar.name}`,
    description: `Elige el día y la hora de tu cita con ${calendar.name} en ${calendar.clinic.name}.`,
  };
}

// A partner clinic's calendar: the same booking page as the main clinic's,
// under that clinic's name (the layout) and with its contact details.
export default function PartnerBookingPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-3 py-5 sm:px-8 sm:py-10">
      <Suspense fallback={<BookingSkeleton />}>
        <PartnerBooking params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function PartnerBooking({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ clinic, slug }, query] = await Promise.all([params, searchParams]);
  return <Booking slug={slug} servicio={query.servicio} clinicSlug={clinic} />;
}
