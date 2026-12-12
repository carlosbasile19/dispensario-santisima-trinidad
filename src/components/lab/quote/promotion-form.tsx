"use client";

import { useMemo, useState } from "react";

import { savePromotion } from "@/app/dashboard/laboratorio/presupuesto/actions";
import { DatePicker } from "@/components/crm/date-picker";
import { ActionForm, Field, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Icon } from "@/components/crm/icons";
import { inputClass } from "@/components/crm/styles";
import { Switch } from "@/components/crm/switch";
import { centsToInput, formatUsd, parseCents } from "@/lib/crm/money";
import {
  itemDetail,
  itemPrice,
  itemTitle,
  priceKey,
  promotionPrice,
  searchSellable,
  type PriceKind,
  type PriceList,
  type PricedItem,
  type Promotion,
} from "@/lib/lab/quote";

// A promotion's form, in a modal: its name, the exams and profiles it
// includes (searched from the catalog), an optional special price with the
// saving it makes, and until when it is offered.

const usd = (cents: number) => formatUsd(BigInt(cents));

export function PromotionForm({ prices, promotion }: { prices: PriceList; promotion?: Promotion }) {
  const [items, setItems] = useState<PricedItem[]>(promotion?.items ?? []);
  const [query, setQuery] = useState("");
  const [price, setPrice] = useState(promotion?.priceCents != null ? centsToInput(BigInt(promotion.priceCents)) : "");
  const [endsOn, setEndsOn] = useState(promotion?.endsOn ?? "");

  const chosen = useMemo(() => new Set(items.map((item) => priceKey(item.kind, item.item))), [items]);
  const results = useMemo(() => {
    if (!query.trim()) return [];
    const { panels, tests } = searchSellable(query);
    return [
      ...panels.map((panel) => ({ kind: "panel" as PriceKind, item: panel.key })),
      ...tests.map((test) => ({ kind: "test" as PriceKind, item: test.key })),
    ].slice(0, 8);
  }, [query]);

  const typed = price.trim() ? parseCents(price) : null;
  const priceCents = typed === null ? null : Number(typed);
  const summary = promotionPrice(prices, { items, priceCents: price.trim() && typed !== null ? priceCents : null });
  const badPrice = price.trim() !== "" && typed === null;

  const add = (item: PricedItem) => {
    if (!chosen.has(priceKey(item.kind, item.item))) setItems((current) => [...current, item]);
    setQuery("");
  };
  const remove = (key: string) => setItems((current) => current.filter((item) => priceKey(item.kind, item.item) !== key));

  return (
    <ActionForm action={savePromotion} className="flex flex-col gap-5">
      {promotion && <input type="hidden" name="id" value={promotion.id} />}
      <input type="hidden" name="items" value={JSON.stringify(items)} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nombre">
          <input name="name" required minLength={2} maxLength={80} defaultValue={promotion?.name ?? ""} placeholder="Chequeo anual" className={inputClass} />
        </Field>
        <Field label="Descripción (opcional)">
          <input name="description" maxLength={200} defaultValue={promotion?.description ?? ""} placeholder="Para mayores de 40" className={inputClass} />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-[13px] text-muted">Incluye</p>
        <div className="relative">
          <label className="relative block">
            <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (results[0]) add(results[0]);
                }
              }}
              placeholder="Agregar un perfil o examen: hematología, glicemia…"
              aria-label="Buscar exámenes para la promoción"
              className={`${inputClass} pl-9`}
            />
          </label>
          {results.length > 0 && (
            <ul className="absolute inset-x-0 top-[calc(100%+4px)] z-10 max-h-72 overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-[0_18px_44px_-18px_rgba(27,42,85,0.45)]">
              {results.map((item) => {
                const key = priceKey(item.kind, item.item);
                const added = chosen.has(key);
                const itemCost = itemPrice(prices, item);
                return (
                  <li key={key}>
                    <button
                      type="button"
                      disabled={added}
                      onClick={() => add(item)}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-cream disabled:cursor-default disabled:opacity-60"
                    >
                      <Icon name={item.kind === "panel" ? "list" : "flask"} className="size-4 shrink-0 text-stone" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-navy">{itemTitle(item)}</span>
                        <span className="block truncate text-[12px] text-muted">{itemDetail(item)}</span>
                      </span>
                      <span className={`shrink-0 text-[13px] ${itemCost && !added ? "font-mono text-ink" : "text-stone"}`}>{added ? "Agregado" : itemCost ? usd(itemCost.cents) : "Sin precio"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {items.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {items.map((item) => {
              const key = priceKey(item.kind, item.item);
              const itemCost = itemPrice(prices, item);
              return (
                <li key={key} className="quote-line flex items-center gap-3 px-3 py-2">
                  <Icon name={item.kind === "panel" ? "list" : "flask"} className="size-4 shrink-0 text-stone" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-navy">{itemTitle(item)}</span>
                    <span className="block truncate text-[12px] text-muted">{itemDetail(item)}</span>
                  </span>
                  <span className={`shrink-0 text-[13px] ${itemCost ? "font-mono text-ink" : "text-stone"}`}>{itemCost ? usd(itemCost.cents) : "Sin precio"}</span>
                  <button
                    type="button"
                    onClick={() => remove(key)}
                    aria-label={`Quitar ${itemTitle(item)}`}
                    className="-mr-1 grid size-7 shrink-0 place-items-center rounded-md text-stone hover:bg-sand hover:text-[#b03a36]"
                  >
                    <Icon name="x" className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-outline px-4 py-6 text-center text-[13px] text-muted">
            Busca arriba y agrega lo que incluye la promoción.
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Precio de la promoción (USD)"
          hint={
            summary.regular !== null
              ? `Por separado: ${usd(summary.regular)}. Vacío, cobra eso.`
              : summary.missing && items.length
                ? `${summary.missing === 1 ? "Un concepto no tiene" : `${summary.missing} conceptos no tienen`} precio: ponle uno a la promoción.`
                : "Vacío, cobra la suma de lo que incluye."
          }
        >
          <span className="relative block">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] text-stone">$</span>
            <input
              name="price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              inputMode="decimal"
              placeholder={summary.regular !== null ? centsToInput(BigInt(summary.regular)) : "0.00"}
              aria-invalid={badPrice}
              className={`${inputClass} pl-7 font-mono ${badPrice ? "border-coral" : ""}`}
            />
          </span>
        </Field>
        <Field label="Válida hasta (opcional)" hint={endsOn ? undefined : "Sin fecha de fin."}>
          <span className="flex items-center gap-2">
            <DatePicker name="ends_on" value={endsOn} onValueChange={setEndsOn} placeholder="Sin fecha de fin" className="min-w-0 flex-1" />
            {endsOn && (
              <button type="button" onClick={() => setEndsOn("")} className="shrink-0 text-[13px] font-medium text-stone hover:text-[#b03a36]">
                Quitar
              </button>
            )}
          </span>
        </Field>
      </div>

      {summary.saving > 0 && summary.regular !== null && summary.cents !== null && (
        <div className="flex items-center gap-3 rounded-xl bg-mint/15 px-4 py-3 text-sm text-[#135c62]">
          <span className="rounded-full bg-coral px-2 py-0.5 text-[12px] font-semibold text-white">−{summary.percent}%</span>
          <span>
            El paciente paga <span className="font-mono font-medium">{usd(summary.cents)}</span> en lugar de{" "}
            <span className="font-mono line-through">{usd(summary.regular)}</span>: ahorra <span className="font-mono">{usd(summary.saving)}</span>.
          </span>
        </div>
      )}
      {summary.regular !== null && summary.cents !== null && summary.cents > summary.regular && (
        <p className="text-[13px] text-[#b03a36]">Ojo: la promoción cuesta más que sus exámenes por separado.</p>
      )}

      <Switch name="active" defaultChecked={promotion?.active ?? true} label="Se ofrece" description="Pausada, no aparece en el presupuesto." />

      <ModalActions>
        <SubmitButton icon="check" pendingLabel="Guardando…" disabled={!items.length || badPrice}>
          {promotion ? "Guardar cambios" : "Crear promoción"}
        </SubmitButton>
      </ModalActions>
    </ActionForm>
  );
}
