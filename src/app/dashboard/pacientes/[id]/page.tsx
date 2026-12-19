import type { Metadata } from "next";
import { Suspense } from "react";

import { getViewer } from "@/lib/crm/viewer";
import { PatientRecord, PatientSkeleton } from "../record";

export const metadata: Metadata = { title: "Paciente" };

// A person's record (a pet's opens under Mascotas): see record.tsx.
export default async function PatientPage({ params, searchParams }: PageProps<"/dashboard/pacientes/[id]">) {
  const viewer = await getViewer();
  return (
    <Suspense fallback={<PatientSkeleton section="pacientes" />}>
      <PatientRecord params={params} searchParams={searchParams} viewer={viewer} section="pacientes" />
    </Suspense>
  );
}
