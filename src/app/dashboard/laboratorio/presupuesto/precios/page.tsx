import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardHeader, NoAccess, PageHeader, RowsSkeleton, Skeleton } from "@/components/crm/ui";
import { PriceListEditor } from "@/components/lab/quote/price-list-editor";
import { getViewer } from "@/lib/crm/viewer";
import { getLabPrices, getLabPricesUpdatedAt } from "@/lib/lab/prices";
import { LabTabs } from "../../tabs";

export const metadata: Metadata = { title: "Precios del laboratorio" };

// Precios (administrators): the dollar price of each profile and each exam
// of the catalog. The quote adds them up; a profile without a price of its
// own costs the sum of its exams. Edits are saved together.
export default async function LabPricesPage() {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return <NoAccess role={viewer.role} section="los precios del laboratorio" />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Laboratorio"
        title="Precios"
        description="Lo que cuesta cada perfil y cada examen, en dólares. Un perfil sin precio propio cuesta la suma de sus pruebas."
      />
      <LabTabs active="precios" />
      <Suspense
        fallback={
          <Card>
            <CardHeader title={<Skeleton className="w-40" />} hint={<Skeleton className="w-56" />} />
            <RowsSkeleton rows={8} dense />
          </Card>
        }
      >
        <Prices />
      </Suspense>
    </div>
  );
}

async function Prices() {
  const [prices, updatedAt] = await Promise.all([getLabPrices(), getLabPricesUpdatedAt()]);
  return <PriceListEditor prices={prices} updatedAt={updatedAt} />;
}
