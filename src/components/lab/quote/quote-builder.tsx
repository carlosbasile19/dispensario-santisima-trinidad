"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { Icon } from "@/components/crm/icons";
import { inputClass } from "@/components/crm/styles";
import { formatDay } from "@/lib/crm/clinic";
import { centsToInput, formatBs, formatRate, formatUsd, parseCents, toRate, usdToBs } from "@/lib/crm/money";
import { CATEGORIES, FEATURED_PANELS } from "@/lib/lab/catalog";
import {
  SOLD_PANELS,
  SOLD_TESTS,
  itemDetail,
  itemPrice,
  itemTitle,
  priceKey,
  promotionPrice,
  quote,
  quoteText,
  searchSellable,
  type PriceKind,
  type PriceList,
  type Promotion,
  type QuoteLine,
  type QuotedLine,
} from "@/lib/lab/quote";
import type { CategoryKey } from "@/lib/lab/types";

// The quote: the catalog on the left (search, areas, promotions and the
// most requested profiles), the quote on the right with its total in
// dollars and bolívares. A line's price can be changed for this quote only;
// a free concept ("Toma a domicilio") can be added. Nothing is saved.

const CHIP = "inline-flex h-8 shrink-0 items-center rounded-full border px-3 text-[13px] font-medium transition-colors";
const NO_STORE = () => () => {};

const usd = (cents: number) => formatUsd(BigInt(cents));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type QuoteRate = { bsPerUsd: number; day: string };

export function QuoteBuilder({
  prices,
  promotions,
  rate,
  today,
  clinic,
  canEditPrices,
}: {
  prices: PriceList;
  /** The promotions offered today. */
  promotions: Promotion[];
  rate: QuoteRate | null;
  today: string;
  clinic: string;
  canEditPrices: boolean;
}) {
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryKey | "all">("all");
  const [patient, setPatient] = useState("");
  const nextId = useRef(1);
  const newId = () => `l${nextId.current++}`;

  const totals = useMemo(() => quote(lines, prices, promotions), [lines, prices, promotions]);
  const added = useMemo(() => {
    const keys = new Set<string>();
    for (const line of lines) {
      if (line.type === "item") keys.add(priceKey(line.kind, line.item));
      if (line.type === "promo") keys.add(`promo:${line.promo}`);
    }
    return keys;
  }, [lines]);

  const toggleItem = (kind: PriceKind, item: string) =>
    setLines((current) =>
      current.some((line) => line.type === "item" && line.kind === kind && line.item === item)
        ? current.filter((line) => !(line.type === "item" && line.kind === kind && line.item === item))
        : [...current, { id: newId(), type: "item", kind, item, override: null }],
    );
  const togglePromo = (promo: string) =>
    setLines((current) =>
      current.some((line) => line.type === "promo" && line.promo === promo)
        ? current.filter((line) => !(line.type === "promo" && line.promo === promo))
        : [...current, { id: newId(), type: "promo", promo, override: null }],
    );
  const remove = (id: string) => setLines((current) => current.filter((line) => line.id !== id));
  const setOverride = (id: string, cents: number | null) =>
    setLines((current) =>
      current.map((line) => (line.id !== id ? line : line.type === "custom" ? { ...line, override: cents ?? line.override } : { ...line, override: cents })),
    );
  const addCustom = (label: string, cents: number) => setLines((current) => [...current, { id: newId(), type: "custom", label, override: cents }]);

  const found = useMemo(() => searchSellable(query, category), [query, category]);
  const browsing = !query.trim() && category === "all";
  const counts = useMemo(() => {
    const map = new Map<CategoryKey, number>();
    for (const item of [...SOLD_PANELS, ...SOLD_TESTS]) map.set(item.category, (map.get(item.category) ?? 0) + 1);
    return map;
  }, []);

  const addFirst = () => {
    const panel = found.panels[0];
    const test = found.tests[0];
    if (panel) toggleItem("panel", panel.key);
    else if (test) toggleItem("test", test.key);
    else return;
    setQuery("");
  };

  const noPrices = Object.keys(prices).length === 0 && promotions.length === 0;
  const bs = rate ? usdToBs(BigInt(totals.total), toRate(rate.bsPerUsd)) : null;
  const rateLabel = rate ? formatRate(rate.bsPerUsd) : null;
  const inBrowser = useSyncExternalStore(NO_STORE, () => true, () => false);

  return (
    <div className="flex flex-col gap-4">
      {lines.length > 0 && (
        <a
          href="#presupuesto"
          className="sticky top-[calc(3.5rem+env(safe-area-inset-top)+0.5rem)] z-20 flex items-center justify-between gap-3 rounded-xl bg-navy px-4 py-3 text-white shadow-[0_12px_32px_-16px_rgba(27,42,85,0.7)] md:top-4 lg:hidden"
        >
          <span className="text-sm">{plural(lines.length, "concepto", "conceptos")}</span>
          <span className="flex items-center gap-2">
            <span key={totals.total} className="quote-total font-mono text-[15px]">
              {usd(totals.total)}
            </span>
            <Icon name="arrow-down" className="size-4" />
          </span>
        </a>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {noPrices && (
            <div className="flex flex-col gap-3 rounded-xl border border-mint/50 bg-mint/10 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-teal">
                <Icon name="tag" className="size-5" />
              </span>
              <p className="min-w-0 flex-1 text-sm text-ink">
                <span className="font-medium text-navy">Todavía no hay precios cargados.</span>{" "}
                {canEditPrices
                  ? "Pon el precio de cada examen y de cada perfil para que el presupuesto sume solo."
                  : "Pídele a un administrador que cargue los precios del laboratorio."}
              </p>
              {canEditPrices && (
                <Link
                  href="/dashboard/laboratorio/presupuesto/precios"
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg bg-navy px-3 text-[13px] font-medium text-white hover:bg-teal"
                >
                  Cargar precios
                </Link>
              )}
            </div>
          )}

          <section className="rounded-xl border border-line bg-white">
            <div className="flex flex-col gap-3 border-b border-line px-4 pt-4 pb-3 sm:px-5">
              <label className="relative block">
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-stone" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addFirst();
                    }
                  }}
                  placeholder="Buscar: hematología, perfil lipídico, VDRL, orina…"
                  aria-label="Buscar exámenes y perfiles"
                  className="h-11 w-full rounded-xl border border-outline bg-white pr-3 pl-10 text-sm text-navy outline-none placeholder:text-stone focus:border-navy focus:shadow-[0_0_0_3px_rgba(27,42,85,0.1)]"
                />
              </label>
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Áreas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={category === "all"}
                  onClick={() => setCategory("all")}
                  className={`${CHIP} ${category === "all" ? "border-navy bg-navy text-white" : "border-outline bg-white text-ink hover:border-navy"}`}
                >
                  Todo
                </button>
                {CATEGORIES.filter((c) => counts.get(c.key)).map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    role="tab"
                    aria-selected={category === c.key}
                    onClick={() => setCategory(c.key)}
                    className={`${CHIP} ${category === c.key ? "border-navy bg-navy text-white" : "border-outline bg-white text-ink hover:border-navy"}`}
                  >
                    {c.short}
                    <span className={`ml-1.5 text-[11px] ${category === c.key ? "text-white/70" : "text-stone"}`}>{counts.get(c.key)}</span>
                  </button>
                ))}
              </div>
            </div>

            {browsing ? (
              <>
                {promotions.length > 0 && (
                  <div className="border-b border-line px-4 py-4 sm:px-5">
                    <h3 className="mb-3 flex items-center gap-1.5 text-[12px] font-medium tracking-[0.06em] text-teal uppercase">
                      <Icon name="sparkle" className="size-4" />
                      Promociones
                    </h3>
                    <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                      {promotions.map((promotion) => (
                        <li key={promotion.id}>
                          <PromotionTile
                            promotion={promotion}
                            prices={prices}
                            added={added.has(`promo:${promotion.id}`)}
                            onToggle={() => togglePromo(promotion.id)}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <h3 className="px-4 pt-4 text-[12px] font-medium tracking-[0.06em] text-stone uppercase sm:px-5">Más pedidos</h3>
                <ul className="divide-y divide-line">
                  {FEATURED_PANELS.map((key) => (
                    <CatalogRow key={key} kind="panel" item={key} prices={prices} added={added.has(priceKey("panel", key))} onToggle={toggleItem} />
                  ))}
                </ul>
                <p className="border-t border-line px-4 py-3.5 text-[13px] text-muted sm:px-5">
                  Busca o elige un área para ver todos los exámenes. Enter agrega el primer resultado.
                </p>
              </>
            ) : found.panels.length + found.tests.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-muted">
                Nada coincide con «{query.trim()}». Prueba con otra palabra o agrégalo como otro concepto en el presupuesto.
              </p>
            ) : (
              <>
                {found.panels.length > 0 && (
                  <>
                    <h3 className="px-4 pt-4 text-[12px] font-medium tracking-[0.06em] text-stone uppercase sm:px-5">Perfiles</h3>
                    <ul className="divide-y divide-line">
                      {found.panels.map((panel) => (
                        <CatalogRow key={panel.key} kind="panel" item={panel.key} prices={prices} added={added.has(priceKey("panel", panel.key))} onToggle={toggleItem} />
                      ))}
                    </ul>
                  </>
                )}
                {found.tests.length > 0 && (
                  <>
                    <h3 className="border-t border-line px-4 pt-4 text-[12px] font-medium tracking-[0.06em] text-stone uppercase first:border-t-0 sm:px-5">
                      Pruebas
                    </h3>
                    <ul className="divide-y divide-line">
                      {found.tests.map((test) => (
                        <CatalogRow key={test.key} kind="test" item={test.key} prices={prices} added={added.has(priceKey("test", test.key))} onToggle={toggleItem} />
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </section>
        </div>

        <Summary
          totals={totals}
          bs={bs}
          rateLabel={rateLabel}
          today={today}
          clinic={clinic}
          patient={patient}
          onPatient={setPatient}
          onRemove={remove}
          onOverride={setOverride}
          onAddCustom={addCustom}
          onClear={() => setLines([])}
        />
      </div>

      {inBrowser &&
        createPortal(
          <PrintSheet totals={totals} clinic={clinic} patient={patient} today={today} bolivares={bs !== null ? formatBs(bs) : null} rate={rateLabel} />,
          document.body,
        )}
    </div>
  );
}

function CatalogRow({
  kind,
  item,
  prices,
  added,
  onToggle,
}: {
  kind: PriceKind;
  item: string;
  prices: PriceList;
  added: boolean;
  onToggle: (kind: PriceKind, item: string) => void;
}) {
  const price = itemPrice(prices, { kind, item });
  const title = itemTitle({ kind, item });
  return (
    <li>
      <button
        type="button"
        aria-pressed={added}
        aria-label={`${added ? "Quitar" : "Agregar"} ${title}`}
        onClick={() => onToggle(kind, item)}
        className={`group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors sm:px-5 ${added ? "bg-mint/10" : "hover:bg-cream"}`}
      >
        <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${kind === "panel" ? "bg-frost text-navy" : "bg-sand text-ink"}`}>
          <Icon name={kind === "panel" ? "list" : "flask"} className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-navy">{title}</span>
          <span className="block truncate text-[12px] text-muted">{itemDetail({ kind, item })}</span>
        </span>
        <span className="shrink-0 text-right">
          {price ? (
            <>
              <span className="block font-mono text-sm text-navy">{usd(price.cents)}</span>
              {price.from === "sum" && <span className="block text-[11px] text-stone">suma de pruebas</span>}
            </>
          ) : (
            <span className="text-[12px] text-stone">Sin precio</span>
          )}
        </span>
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-full border transition-colors ${
            added ? "quote-added border-teal bg-teal text-white" : "border-outline bg-white text-navy group-hover:border-navy"
          }`}
        >
          <Icon name={added ? "check" : "plus"} className="size-4" />
        </span>
      </button>
    </li>
  );
}

function PromotionTile({
  promotion,
  prices,
  added,
  onToggle,
}: {
  promotion: Promotion;
  prices: PriceList;
  added: boolean;
  onToggle: () => void;
}) {
  const price = promotionPrice(prices, promotion);
  return (
    <button
      type="button"
      aria-pressed={added}
      onClick={onToggle}
      className={`relative flex h-full w-full flex-col rounded-xl border p-3.5 text-left transition-[border-color,box-shadow,background-color] ${
        added ? "border-teal bg-mint/15 shadow-[0_0_0_1px_var(--color-teal)]" : "border-line bg-white hover:border-navy"
      }`}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-sm font-semibold text-navy">{promotion.name}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {price.percent > 0 && <span className="rounded-full bg-coral px-2 py-0.5 text-[11px] font-semibold text-white">−{price.percent}%</span>}
          {added && (
            <span className="quote-added grid size-5 place-items-center rounded-full bg-teal text-white">
              <Icon name="check" className="size-3.5" />
            </span>
          )}
        </span>
      </span>
      <span className="mt-1 line-clamp-2 text-[12px] text-muted">{promotion.description || promotion.items.map(itemTitle).join(" · ")}</span>
      <span className="mt-auto flex items-baseline gap-2 pt-3">
        {price.cents === null ? <span className="text-[13px] text-stone">Sin precio</span> : <span className="font-mono text-[17px] text-navy">{usd(price.cents)}</span>}
        {price.saving > 0 && price.regular !== null && <span className="font-mono text-[12px] text-stone line-through">{usd(price.regular)}</span>}
      </span>
      <span className="mt-0.5 text-[11px] text-stone">
        {plural(promotion.items.length, "concepto", "conceptos")}
        {promotion.endsOn && ` · hasta el ${formatDay(promotion.endsOn, "short")}`}
      </span>
    </button>
  );
}

// The quote ------------------------------------------------------------------------

function Summary({
  totals,
  bs,
  rateLabel,
  today,
  clinic,
  patient,
  onPatient,
  onRemove,
  onOverride,
  onAddCustom,
  onClear,
}: {
  totals: ReturnType<typeof quote>;
  /** The total in bolívar cents at today's rate; null without a rate. */
  bs: bigint | null;
  rateLabel: string | null;
  today: string;
  clinic: string;
  patient: string;
  onPatient: (value: string) => void;
  onRemove: (id: string) => void;
  onOverride: (id: string, cents: number | null) => void;
  onAddCustom: (label: string, cents: number) => void;
  onClear: () => void;
}) {
  const [copied, setCopied] = useState<"ok" | "error" | null>(null);
  const canShare = useSyncExternalStore(NO_STORE, () => typeof navigator.share === "function", () => false);

  const lines = totals.lines;
  const bolivares = bs !== null ? `${formatBs(bs)} a la tasa BCV de hoy (${rateLabel})` : null;
  const text = () => quoteText({ totals, clinic, patient, day: formatDay(today, "short"), bolivares });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied("ok");
    } catch {
      setCopied("error");
    }
    window.setTimeout(() => setCopied(null), 2200);
  };
  const share = async () => {
    try {
      await navigator.share({ title: "Presupuesto de laboratorio", text: text() });
    } catch {
      // Closing the share sheet is not an error worth showing.
    }
  };

  const empty = lines.length === 0;

  return (
    <aside id="presupuesto" className="min-w-0 scroll-mt-24 lg:sticky lg:top-6">
      <section className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_18px_44px_-32px_rgba(27,42,85,0.45)]">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-serif text-[22px] leading-tight">Presupuesto</h2>
            <p className="mt-0.5 text-[13px] text-muted first-letter:uppercase">{formatDay(today, "full")}</p>
          </div>
          {!empty && (
            <button type="button" onClick={onClear} className="mt-1 text-[13px] font-medium text-stone hover:text-[#b03a36]">
              Vaciar
            </button>
          )}
        </div>

        <div className="px-5 pt-4">
          <input
            value={patient}
            onChange={(e) => onPatient(e.target.value)}
            maxLength={80}
            placeholder="Nombre del paciente (opcional)"
            aria-label="Nombre del paciente"
            className={inputClass}
          />
        </div>

        {empty ? (
          <div className="flex flex-col items-center px-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-frost text-navy">
              <Icon name="flask" className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium text-navy">Aún no hay exámenes</p>
            <p className="mt-1 max-w-[30ch] text-[13px] text-muted">Agrega perfiles, pruebas sueltas o una promoción para ver el total.</p>
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {lines.map((line) => (
              <SummaryLine key={line.line.id} quoted={line} onRemove={onRemove} onOverride={onOverride} />
            ))}
          </ul>
        )}

        <CustomConcept onAdd={onAddCustom} />

        <div className="border-t border-line bg-cream/70 px-5 py-4">
          {totals.savings > 0 && (
            <dl className="mb-3 flex flex-col gap-1.5 text-[13px]">
              <div className="flex justify-between gap-3 text-muted">
                <dt>Subtotal</dt>
                <dd className="font-mono">{usd(totals.subtotal)}</dd>
              </div>
              <div className="flex justify-between gap-3 text-[#135c62]">
                <dt>Ahorro por promociones</dt>
                <dd className="font-mono">−{usd(totals.savings)}</dd>
              </div>
            </dl>
          )}
          <div className="flex items-end justify-between gap-3">
            <span className="text-[12px] tracking-[0.06em] text-stone uppercase">Total</span>
            <span key={totals.total} className="quote-total font-mono text-[28px] leading-none text-navy">
              {usd(totals.total)}
            </span>
          </div>
          <p className="mt-2 text-right text-[13px] text-muted">
            {bs !== null ? (
              <>
                <span className="font-mono text-ink">{formatBs(bs)}</span> · tasa BCV {rateLabel}
              </>
            ) : (
              <span className="text-[#b03a36]">Falta la tasa BCV de hoy para el monto en bolívares.</span>
            )}
          </p>
          {(totals.missing > 0 || totals.repeated > 0) && (
            <ul className="mt-3 flex flex-col gap-1.5 text-[12px] text-[#b03a36]">
              {totals.missing > 0 && (
                <li className="flex gap-1.5">
                  <Icon name="alert" className="mt-px size-3.5 shrink-0" />
                  {totals.missing === 1 ? "Un concepto no tiene precio y no está en el total." : `${totals.missing} conceptos no tienen precio y no están en el total.`}
                </li>
              )}
              {totals.repeated > 0 && (
                <li className="flex gap-1.5">
                  <Icon name="alert" className="mt-px size-3.5 shrink-0" />
                  Hay pruebas repetidas: revisa las marcadas.
                </li>
              )}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-line px-5 py-4">
          <a
            href={empty ? undefined : `https://wa.me/?text=${encodeURIComponent(text())}`}
            target="_blank"
            rel="noreferrer"
            aria-disabled={empty}
            className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal ${empty ? "pointer-events-none opacity-50" : ""}`}
          >
            <Icon name="chat" className="size-4" />
            Enviar por WhatsApp
          </a>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={empty}
              onClick={canShare ? share : copy}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-outline bg-white px-3 text-sm font-medium text-navy hover:border-navy disabled:opacity-50"
            >
              <Icon name={copied === "ok" ? "check" : canShare ? "share" : "copy"} className="size-4" />
              {copied === "ok" ? "Copiado" : copied === "error" ? "No se copió" : canShare ? "Compartir" : "Copiar"}
            </button>
            <button
              type="button"
              disabled={empty}
              onClick={() => window.print()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-outline bg-white px-3 text-sm font-medium text-navy hover:border-navy disabled:opacity-50"
            >
              <Icon name="printer" className="size-4" />
              Imprimir
            </button>
          </div>
        </div>
      </section>

    </aside>
  );
}

function SummaryLine({
  quoted,
  onRemove,
  onOverride,
}: {
  quoted: QuotedLine;
  onRemove: (id: string) => void;
  onOverride: (id: string, cents: number | null) => void;
}) {
  const { line, title, detail, cents, regular, from, repeats } = quoted;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const cancelled = useRef(false);

  const start = () => {
    cancelled.current = false;
    setDraft(cents === null ? "" : centsToInput(BigInt(cents)));
    setInvalid(false);
    setEditing(true);
  };
  const commit = () => {
    if (cancelled.current) return;
    const value = draft.trim();
    if (!value) {
      if (line.type !== "custom") onOverride(line.id, null);
      setEditing(false);
      return;
    }
    const parsed = parseCents(value);
    if (parsed === null || parsed > 9_999_999n) {
      setInvalid(true);
      return;
    }
    onOverride(line.id, Number(parsed));
    setEditing(false);
  };

  return (
    <li className="quote-line px-5 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-navy">
            <span className="min-w-0">{title}</span>
            {line.type === "promo" && <span className="rounded-full bg-coral/10 px-1.5 py-px text-[10.5px] font-semibold tracking-[0.04em] text-[#b03a36] uppercase">Promo</span>}
          </p>
          <p className="truncate text-[12px] text-muted">{detail}</p>
          {repeats && (
            <p className="mt-1 flex items-start gap-1 text-[12px] text-[#b03a36]">
              <Icon name="alert" className="mt-px size-3.5 shrink-0" />
              {repeats.all ? `Ya está en ${repeats.title}` : `Repite ${plural(repeats.count, "prueba", "pruebas")} de ${repeats.title}`}
            </p>
          )}
        </div>

        <div className="shrink-0 text-right">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commit();
              }}
              className="flex items-center gap-1"
            >
              <span className="text-[13px] text-stone">$</span>
              <input
                autoFocus
                inputMode="decimal"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setInvalid(false);
                }}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelled.current = true;
                    setEditing(false);
                  }
                }}
                aria-label={`Precio de ${title} en este presupuesto`}
                aria-invalid={invalid}
                className={`h-8 w-[88px] rounded-md border bg-white px-2 text-right font-mono text-sm text-navy outline-none focus:shadow-[0_0_0_3px_rgba(27,42,85,0.1)] ${
                  invalid ? "border-coral" : "border-outline focus:border-navy"
                }`}
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={start}
              title="Cambiar el precio solo en este presupuesto"
              className="group -mr-1 rounded-md px-1 py-0.5 text-right hover:bg-sand"
            >
              {regular !== null && cents !== null && <span className="block font-mono text-[11px] text-stone line-through">{usd(regular)}</span>}
              {cents === null ? (
                <span className="text-[13px] font-medium text-teal group-hover:text-navy">Poner precio</span>
              ) : (
                <span className="block font-mono text-sm text-navy">{usd(cents)}</span>
              )}
            </button>
          )}
          {!editing && from === "manual" && line.type !== "custom" && (
            <button type="button" onClick={() => onOverride(line.id, null)} className="mt-0.5 block w-full text-right text-[11px] text-teal hover:text-navy">
              ajustado · deshacer
            </button>
          )}
          {!editing && from === "sum" && <span className="block text-[11px] text-stone">suma de pruebas</span>}
        </div>

        <button
          type="button"
          onClick={() => onRemove(line.id)}
          aria-label={`Quitar ${title}`}
          className="-mt-0.5 -mr-2 grid size-7 shrink-0 place-items-center rounded-md text-stone hover:bg-sand hover:text-[#b03a36]"
        >
          <Icon name="x" className="size-4" />
        </button>
      </div>
    </li>
  );
}

/** "Otro concepto": something outside the catalog, with its price, for this quote. */
function CustomConcept({ onAdd }: { onAdd: (label: string, cents: number) => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <div className="px-5 pt-1 pb-4">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-teal hover:text-navy">
          <Icon name="plus" className="size-4" />
          Otro concepto
        </button>
      </div>
    );
  }

  const add = () => {
    const cents = parseCents(price);
    if (label.trim().length < 2) return setError("Escribe qué es.");
    if (cents === null || cents > 9_999_999n) return setError("Escribe el precio en dólares.");
    onAdd(label.trim().slice(0, 80), Number(cents));
    setLabel("");
    setPrice("");
    setError(null);
    setOpen(false);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
      className="mx-5 mb-4 flex flex-col gap-2 rounded-xl border border-line bg-cream/60 p-3"
    >
      <div className="grid grid-cols-[1fr_96px] gap-2">
        <input
          autoFocus
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
          placeholder="Toma de muestra a domicilio"
          aria-label="Concepto"
          className={`${inputClass} h-9`}
        />
        <input
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          inputMode="decimal"
          placeholder="$ 0,00"
          aria-label="Precio en dólares"
          className={`${inputClass} h-9 text-right font-mono`}
        />
      </div>
      {error && <p className="text-[12px] text-[#b03a36]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="h-8 rounded-lg px-3 text-[13px] font-medium text-muted hover:text-navy">
          Cancelar
        </button>
        <button type="submit" className="h-8 rounded-lg bg-navy px-3 text-[13px] font-medium text-white hover:bg-teal">
          Agregar
        </button>
      </div>
    </form>
  );
}

/** What the printer gets: the quote alone, on the clinic's name. */
function PrintSheet({
  totals,
  clinic,
  patient,
  today,
  bolivares,
  rate,
}: {
  totals: ReturnType<typeof quote>;
  clinic: string;
  patient: string;
  today: string;
  bolivares: string | null;
  rate: string | null;
}) {
  return (
    <div id="quote-print" className="hidden text-black print:block">
      <style>{`
        @media print {
          @page { margin: 16mm; }
          body > *:not(#quote-print) { display: none !important; }
          #quote-print { display: block !important; }
        }
      `}</style>
      <p className="font-serif text-[22px]">{clinic}</p>
      <p className="mt-1 text-[13px] tracking-[0.12em] uppercase">Presupuesto de laboratorio</p>
      <p className="mt-4 text-[13px]">
        {formatDay(today, "full")}
        {patient.trim() && ` · Paciente: ${patient.trim()}`}
      </p>
      <table className="mt-6 w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-black/40 text-left">
            <th className="py-2 font-medium">Concepto</th>
            <th className="py-2 text-right font-medium">Precio</th>
          </tr>
        </thead>
        <tbody>
          {totals.lines.map((line) => (
            <tr key={line.line.id} className="border-b border-black/15 align-top">
              <td className="py-2 pr-4">
                {line.title}
                {line.line.type === "promo" && <span className="block text-[11px] text-black/60">{line.detail}</span>}
              </td>
              <td className="py-2 text-right font-mono whitespace-nowrap">
                {line.cents === null ? "Por confirmar" : usd(line.cents)}
                {line.regular !== null && line.cents !== null && <span className="block text-[11px] text-black/50 line-through">{usd(line.regular)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 ml-auto w-64 text-[13px]">
        {totals.savings > 0 && (
          <p className="flex justify-between py-1">
            <span>Ahorro por promociones</span>
            <span className="font-mono">−{usd(totals.savings)}</span>
          </p>
        )}
        <p className="flex justify-between border-t border-black/40 py-2 text-[16px] font-semibold">
          <span>Total</span>
          <span className="font-mono">{usd(totals.total)}</span>
        </p>
        {bolivares && (
          <p className="flex justify-between py-1">
            <span>En bolívares (BCV {rate})</span>
            <span className="font-mono">{bolivares}</span>
          </p>
        )}
      </div>
      <p className="mt-8 text-[11px] text-black/60">
        Precios en dólares, sujetos a cambio. El monto en bolívares se calcula a la tasa BCV del día del pago.
        {totals.missing > 0 && " Los conceptos «por confirmar» no están incluidos en el total."}
      </p>
    </div>
  );
}
