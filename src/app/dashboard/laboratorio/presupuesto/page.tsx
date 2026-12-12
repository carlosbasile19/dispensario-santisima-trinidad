import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, PageHeader, RowsSkeleton, Skeleton } from "@/components/crm/ui";
import { QuoteBuilder } from "@/components/lab/quote/quote-builder";
import { clinicToday } from "@/lib/crm/clinic";
import { getTodayRate } from "@/lib/crm/data";
import { getViewer } from "@/lib/crm/viewer";
import { getLabPrices, getLabPromotions } from "@/lib/lab/prices";
import { isOffered } from "@/lib/lab/quote";
import { LabTabs } from "../tabs";

export const metadata: Metadata = { title: "Presupuesto" };

// Presupuesto: when a patient asks what their exams cost, the front desk
// adds them (or a promotion) and reads the total in dollars and in
// bolívares at today's BCV rate, then copies it to WhatsApp or prints it.
// Every member can prepare one; nothing is saved.
export default function QuotePage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Laboratorio"
        title="Presupuesto"
        description="Suma lo que cuestan los exámenes de un paciente, en dólares y en bolívares a la tasa BCV de hoy."
      />
      <LabTabs active="presupuesto" />
      <Suspense fallback={<QuoteSkeleton />}>
        <Quote />
      </Suspense>
    </div>
  );
}

async function Quote() {
  const viewer = await getViewer();
  const today = await clinicToday();
  const [prices, promotions, rate] = await Promise.all([getLabPrices(), getLabPromotions(), getTodayRate(today)]);
  return (
    <QuoteBuilder
      prices={prices}
      promotions={promotions.filter((promotion) => isOffered(promotion, today))}
      rate={rate ? { bsPerUsd: rate.bs_per_usd, day: rate.rate_date } : null}
      today={today}
      clinic={viewer.clinic.name}
      canEditPrices={viewer.permissions.accounting}
    />
  );
}

function QuoteSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
      <Card>
        <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:px-5">
          <span className="h-11 rounded-xl border border-line bg-white" />
          <span className="flex gap-1.5">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} className="h-8 w-20 rounded-full border border-line bg-white" />
            ))}
          </span>
        </div>
        <RowsSkeleton rows={6} />
      </Card>
      <Card className="px-5 py-5">
        <Skeleton className="w-32 text-lg" />
        <div className="mt-6 flex flex-col gap-3">
          <Skeleton className="w-full" />
          <Skeleton className="w-4/5" />
        </div>
        <div className="mt-8 border-t border-line pt-4">
          <Skeleton className="w-40 text-2xl" />
        </div>
      </Card>
    </div>
  );
}
