import type { Metadata } from "next";
import { Suspense } from "react";

import { getViewer } from "@/lib/crm/viewer";
import { PatientRecord, PatientSkeleton } from "../../pacientes/record";

export const metadata: Metadata = { title: "Mascota" };

// A pet's record: the same page as a patient's (visits, lab reports, what is
// owed), with its species and its owner's contact. See pacientes/record.tsx.
export default async function PetPage({ params, searchParams }: PageProps<"/dashboard/mascotas/[id]">) {
  const viewer = await getViewer();
  return (
    <Suspense fallback={<PatientSkeleton section="mascotas" />}>
      <PatientRecord params={params} searchParams={searchParams} viewer={viewer} section="mascotas" />
    </Suspense>
  );
}
