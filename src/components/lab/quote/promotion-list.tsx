"use client";

import { useOptimistic, useState, useTransition } from "react";

import { deletePromotion, setPromotionActive } from "@/app/dashboard/laboratorio/presupuesto/actions";
import { ActionForm, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Modal } from "@/components/crm/modal";
import { Switch } from "@/components/crm/switch";
import { formatDay } from "@/lib/crm/clinic";
import { formatUsd } from "@/lib/crm/money";
import { isOffered, itemTitle, priceKey, promotionPrice, type PriceList, type Promotion } from "@/lib/lab/quote";
import { PromotionForm } from "./promotion-form";

// The promotions as cards: what each includes, its price beside the price
// of its items, whether it is offered today, and the switch to pause it.

const usd = (cents: number) => formatUsd(BigInt(cents));

export function PromotionList({ promotions, prices, today }: { promotions: Promotion[]; prices: PriceList; today: string }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {promotions.map((promotion) => (
        <li key={promotion.id}>
          <PromotionCard promotion={promotion} prices={prices} today={today} />
        </li>
      ))}
    </ul>
  );
}

function PromotionCard({ promotion, prices, today }: { promotion: Promotion; prices: PriceList; today: string }) {
  const [active, setActive] = useOptimistic(promotion.active);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const price = promotionPrice(prices, promotion);
  const expired = promotion.endsOn !== null && promotion.endsOn < today;
  const offered = isOffered({ active, endsOn: promotion.endsOn }, today);
  const shownItems = promotion.items.slice(0, 6);

  const toggle = (next: boolean) =>
    startTransition(async () => {
      setActive(next);
      setError(null);
      const result = await setPromotionActive(promotion.id, next);
      if (!result.ok) setError(result.error);
    });

  return (
    <article className={`flex h-full flex-col rounded-xl border bg-white transition-colors ${offered ? "border-line" : "border-dashed border-outline bg-cream/40"}`}>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 font-serif text-[21px] leading-tight text-navy">{promotion.name}</h2>
          {expired ? (
            <span className="shrink-0 rounded-full bg-coral/10 px-2.5 py-0.5 text-[12px] font-medium text-[#b03a36]">Vencida</span>
          ) : offered ? (
            <span className="shrink-0 rounded-full bg-mint/30 px-2.5 py-0.5 text-[12px] font-medium text-[#135c62]">Activa</span>
          ) : (
            <span className="shrink-0 rounded-full border border-outline px-2.5 py-0.5 text-[12px] font-medium text-stone">Pausada</span>
          )}
        </div>
        {promotion.description && <p className="mt-1 text-[13px] text-muted">{promotion.description}</p>}

        <div className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          {price.cents === null ? (
            <span className="text-[17px] leading-none text-stone">Sin precio</span>
          ) : (
            <span className="font-mono text-[26px] leading-none text-navy">{usd(price.cents)}</span>
          )}
          {price.saving > 0 && price.regular !== null && (
            <>
              <span className="font-mono text-[14px] text-stone line-through">{usd(price.regular)}</span>
              <span className="rounded-full bg-coral px-2 py-0.5 text-[11px] font-semibold text-white">Ahorra {price.percent}%</span>
            </>
          )}
        </div>
        <p className="mt-1.5 text-[12px] text-stone">
          {promotion.priceCents === null
            ? price.cents === null
              ? "Al precio de sus exámenes, y algunos aún no tienen precio"
              : "Al precio de sus exámenes"
            : price.regular !== null
              ? `Por separado ${usd(price.regular)}`
              : "Algunos de sus exámenes aún no tienen precio"}
        </p>

        <ul className="mt-4 flex flex-wrap gap-1.5">
          {shownItems.map((item) => (
            <li key={priceKey(item.kind, item.item)} className={`rounded-md px-2 py-0.5 text-[12px] ${item.kind === "panel" ? "bg-frost text-navy" : "bg-sand text-ink"}`}>
              {itemTitle(item)}
            </li>
          ))}
          {promotion.items.length > shownItems.length && <li className="px-1 py-0.5 text-[12px] text-muted">+{promotion.items.length - shownItems.length}</li>}
        </ul>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
        <div className="flex items-center gap-2.5">
          <Switch checked={active} onCheckedChange={toggle} ariaLabel={`Ofrecer ${promotion.name}`} />
          <span className="text-[13px] text-ink">{promotion.endsOn ? `Hasta el ${formatDay(promotion.endsOn, "short")}` : "Sin fecha de fin"}</span>
        </div>
        <div className="flex items-center gap-4">
          <Modal
            trigger="Editar"
            triggerLabel={`Editar ${promotion.name}`}
            title="Editar promoción"
            icon="sparkle"
            tone="teal"
            size="lg"
          >
            <PromotionForm prices={prices} promotion={{ ...promotion, active }} />
          </Modal>
          <Modal
            trigger="Eliminar"
            triggerVariant="quiet"
            triggerLabel={`Eliminar ${promotion.name}`}
            title="Eliminar la promoción"
            description={`«${promotion.name}» deja de aparecer en el presupuesto. Para dejar de ofrecerla un tiempo, mejor páusala.`}
            icon="trash"
            tone="coral"
            size="sm"
          >
            <ActionForm action={deletePromotion}>
              <input type="hidden" name="id" value={promotion.id} />
              <ModalActions>
                <SubmitButton variant="destructive" icon="trash" pendingLabel="Eliminando…">
                  Eliminar
                </SubmitButton>
              </ModalActions>
            </ActionForm>
          </Modal>
        </div>
      </div>
      {error && <p className="border-t border-line px-5 py-2 text-[13px] text-[#b03a36]">{error}</p>}
    </article>
  );
}
