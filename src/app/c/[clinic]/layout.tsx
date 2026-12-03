import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ClinicContactProvider } from "@/components/clinic-contact";
import { PartnerChrome } from "@/components/public-chrome";
import { getPartnerClinic } from "@/lib/booking/data";

export const metadata: Metadata = { robots: { index: false } };

// The public pages of a partner clinic: /c/<slug>/agendar (and each
// calendar under it) and /c/<slug>/informacion. They carry that clinic's
// name and contact details, never the main clinic's. The main clinic's own
// pages stay at /agendar and /informacion.
export default function PartnerLayout({ params, children }: LayoutProps<"/c/[clinic]">) {
  return (
    <Suspense fallback={<PartnerChrome clinic={null}>{null}</PartnerChrome>}>
      <Partner params={params}>{children}</Partner>
    </Suspense>
  );
}

async function Partner({ params, children }: Pick<LayoutProps<"/c/[clinic]">, "params" | "children">) {
  const { clinic: slug } = await params;
  const clinic = await getPartnerClinic(slug);
  if (clinic === null) notFound();
  if (clinic === "unavailable") {
    return (
      <PartnerChrome clinic={null}>
        <p className="mx-auto max-w-[560px] px-4 py-20 text-center text-[16px] text-ink">
          Esta página no está disponible en este momento. Inténtalo de nuevo en unos minutos.
        </p>
      </PartnerChrome>
    );
  }
  return (
    <ClinicContactProvider clinic={clinic.contact}>
      <PartnerChrome clinic={clinic.contact}>{children}</PartnerChrome>
    </ClinicContactProvider>
  );
}
