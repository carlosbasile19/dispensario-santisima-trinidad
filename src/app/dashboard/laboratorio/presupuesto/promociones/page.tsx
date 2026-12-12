import type { Metadata } from "next";
import { Suspense } from "react";

import { Modal } from "@/components/crm/modal";
import { Card, EmptyState, NoAccess, PageHeader, Skeleton } from "@/components/crm/ui";
import { PromotionForm } from "@/components/lab/quote/promotion-form";
import { PromotionList } from "@/components/lab/quote/promotion-list";
import { clinicToday } from "@/lib/crm/clinic";
import { getViewer } from "@/lib/crm/viewer";
import { getLabPrices, getLabPromotions } from "@/lib/lab/prices";
import { LabTabs } from "../../tabs";

export const metadata: Metadata = { title: "Promociones del laboratorio" };

// Promociones (administrators): saved groups of exams and profiles that the
// quote adds in one tap, with a price of their own ("Chequeo anual $ 25")
// or at the sum of their items. A promotion can end on a day and be paused.
export default async function LabPromotionsPage() {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return <NoAccess role={viewer.role} section="las promociones del laboratorio" />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Laboratorio"
        title="Promociones"
        description="Grupos de exámenes con un precio especial. En el presupuesto se agregan con un toque."
        actions={
          <Suspense fallback={<span className="h-10 w-44 rounded-lg bg-navy/80" />}>
            <NewPromotion />
          </Suspense>
        }
      />
      <LabTabs active="promociones" />
      <Suspense
        fallback={
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <li key={i}>
                <Card className="flex flex-col gap-3 p-5">
                  <Skeleton className="w-36 text-lg" />
                  <Skeleton className="w-full" />
                  <Skeleton className="w-24 text-2xl" />
                </Card>
              </li>
            ))}
          </ul>
        }
      >
        <Promotions />
      </Suspense>
    </div>
  );
}

async function NewPromotion() {
  const prices = await getLabPrices();
  return (
    <Modal
      trigger="Nueva promoción"
      triggerIcon="plus"
      triggerVariant="primary"
      title="Nueva promoción"
      description="Elige los exámenes y perfiles que incluye y, si quieres, un precio especial."
      icon="sparkle"
      tone="teal"
      size="lg"
    >
      <PromotionForm prices={prices} />
    </Modal>
  );
}

async function Promotions() {
  const [promotions, prices, today] = await Promise.all([getLabPromotions(), getLabPrices(), clinicToday()]);
  if (!promotions.length) {
    return (
      <Card>
        <EmptyState icon="sparkle" title="Todavía no hay promociones">
          Crea una con los exámenes que van juntos, como un chequeo anual o un perfil prenatal, y ponle un precio especial. Recepción la
          agrega al presupuesto con un toque.
        </EmptyState>
      </Card>
    );
  }
  return <PromotionList promotions={promotions} prices={prices} today={today} />;
}
