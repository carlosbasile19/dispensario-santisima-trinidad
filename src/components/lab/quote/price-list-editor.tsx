"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import { saveLabPrices, type PriceChange } from "@/app/dashboard/laboratorio/presupuesto/actions";
import { Icon } from "@/components/crm/icons";
import { CATEGORIES } from "@/lib/lab/catalog";
import { centsToInput, formatUsd, parseCents } from "@/lib/crm/money";
import { normalize } from "@/lib/lab/search";
import { SOLD_PANELS, SOLD_TESTS, itemDetail, itemTitle, panelSeparately, priceKey, type PriceKind, type PriceList } from "@/lib/lab/quote";
import type { CategoryKey } from "@/lib/lab/types";

// The price list as a price book: one card per area, its profiles first and
// then its exams, each with its price in dollars. What is typed stays in the
// page until "Guardar precios" saves every change at once; an emptied price
// takes the item's price away. Enter jumps to the next price.

type Row = { kind: PriceKind; item: string; key: string; title: string; detail: string; search: string };

const ROWS: Row[] = CATEGORIES.flatMap((category) => {
  const make = (kind: PriceKind, item: string, extra: string): Row => {
    const title = itemTitle({ kind, item });
    return { kind, item, key: priceKey(kind, item), title, detail: itemDetail({ kind, item }), search: normalize(`${title} ${extra} ${category.title}`) };
  };
  return [
    ...SOLD_PANELS.filter((panel) => panel.category === category.key).map((panel) => make("panel", panel.key, `${panel.description ?? ""} ${panel.keywords ?? ""}`)),
    ...SOLD_TESTS.filter((test) => test.category === category.key).map((test) => make("test", test.key, test.keywords ?? "")),
  ];
});
const CATEGORY_OF = new Map(
  [...SOLD_PANELS.map((p) => [priceKey("panel", p.key), p.category] as const), ...SOLD_TESTS.map((t) => [priceKey("test", t.key), t.category] as const)],
);

const CHIP = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors";
const MAX_CENTS = 9_999_999n;

const shown = (cents: number | undefined) => (cents === undefined ? "" : centsToInput(BigInt(cents)));
/** A typed price as cents; null when empty; undefined when it is not a price. */
const read = (text: string): number | null | undefined => {
  if (!text.trim()) return null;
  const cents = parseCents(text);
  return cents === null || cents > MAX_CENTS ? undefined : Number(cents);
};

export function PriceListEditor({ prices, updatedAt }: { prices: PriceList; updatedAt: string | null }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryKey | "all">("all");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [saving, startSaving] = useTransition();
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);

  const changes = useMemo(() => {
    const list: (PriceChange & { invalid: boolean })[] = [];
    for (const [key, text] of Object.entries(drafts)) {
      const value = read(text);
      if (value === (prices[key] ?? null)) continue;
      const [kind, item] = key.split(":") as [PriceKind, string];
      list.push({ kind, item, price: text.trim(), invalid: value === undefined });
    }
    return list;
  }, [drafts, prices]);
  const invalid = changes.filter((change) => change.invalid).length;
  const dirty = changes.length > 0;

  // Leaving with unsaved prices asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const priced = ROWS.filter((row) => prices[row.key] !== undefined).length;
  const words = normalize(query).split(" ").filter(Boolean);
  const visible = ROWS.filter(
    (row) =>
      (category === "all" || CATEGORY_OF.get(row.key) === category) &&
      (!onlyMissing || prices[row.key] === undefined || row.key in drafts) &&
      words.every((word) => row.search.includes(word)),
  );
  const groups = CATEGORIES.map((c) => ({ category: c, rows: visible.filter((row) => CATEGORY_OF.get(row.key) === c.key) })).filter((g) => g.rows.length);

  const save = () => {
    if (invalid) {
      setAnswer({ ok: false, text: "Revisa los precios marcados en rojo: un número de hasta dos decimales." });
      return;
    }
    startSaving(async () => {
      const result = await saveLabPrices(changes.map(({ kind, item, price }) => ({ kind, item, price })));
      if (result.ok) {
        setDrafts({});
        setAnswer({ ok: true, text: result.message });
        window.setTimeout(() => setAnswer((current) => (current?.ok ? null : current)), 3500);
      } else {
        setAnswer({ ok: false, text: result.error });
      }
    });
  };

  const focusNext = (from: HTMLInputElement) => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>("input[data-price]")];
    const next = inputs[inputs.indexOf(from) + 1];
    if (next) {
      next.focus();
      next.select();
    } else from.blur();
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      <section className="rounded-xl border border-line bg-white">
        <div className="flex flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-ink">
              <span className="font-medium text-navy">{priced}</span> de {ROWS.length} con precio
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sand" aria-hidden="true">
              <div className="h-full rounded-full bg-teal transition-[width] duration-500" style={{ width: `${(priced / ROWS.length) * 100}%` }} />
            </div>
            {updatedAt && (
              <p className="mt-2 text-[12px] text-stone">
                Último cambio: {new Intl.DateTimeFormat("es-VE", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Caracas" }).format(new Date(updatedAt))}
              </p>
            )}
          </div>
          <label className="relative block sm:w-[300px]">
            <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar un examen o perfil"
              aria-label="Buscar en la lista de precios"
              className="h-10 w-full rounded-lg border border-outline bg-white pr-3 pl-9 text-sm text-navy outline-none placeholder:text-stone focus:border-navy focus:shadow-[0_0_0_3px_rgba(27,42,85,0.1)]"
            />
          </label>
        </div>
        <div className="-mx-px flex gap-1.5 overflow-x-auto border-t border-line px-4 py-3 sm:px-5" role="toolbar" aria-label="Filtros">
          <button
            type="button"
            aria-pressed={onlyMissing}
            onClick={() => setOnlyMissing((value) => !value)}
            className={`${CHIP} ${onlyMissing ? "border-coral bg-coral/10 text-[#b03a36]" : "border-outline bg-white text-ink hover:border-navy"}`}
          >
            <Icon name="alert" className="size-3.5" />
            Sin precio
            <span className="text-[11px] opacity-70">{ROWS.length - priced}</span>
          </button>
          <span className="mx-1 w-px shrink-0 bg-line" aria-hidden="true" />
          <button
            type="button"
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
            className={`${CHIP} ${category === "all" ? "border-navy bg-navy text-white" : "border-outline bg-white text-ink hover:border-navy"}`}
          >
            Todas las áreas
          </button>
          {CATEGORIES.filter((c) => ROWS.some((row) => CATEGORY_OF.get(row.key) === c.key)).map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={category === c.key}
              onClick={() => setCategory(c.key)}
              className={`${CHIP} ${category === c.key ? "border-navy bg-navy text-white" : "border-outline bg-white text-ink hover:border-navy"}`}
            >
              {c.short}
            </button>
          ))}
        </div>
      </section>

      {groups.length === 0 ? (
        <p className="rounded-xl border border-line bg-white px-5 py-12 text-center text-sm text-muted">
          {onlyMissing && !query ? "Todo tiene precio." : "Nada coincide con esa búsqueda."}
        </p>
      ) : (
        groups.map(({ category: c, rows }) => {
          const panels = rows.filter((row) => row.kind === "panel").length;
          return (
            <section key={c.key} className="overflow-hidden rounded-xl border border-line bg-white">
              <header className="flex items-baseline justify-between gap-3 border-b border-line bg-cream/60 px-4 py-3 sm:px-5">
                <h2 className="text-[15px] font-semibold">{c.title}</h2>
                <p className="text-[12px] text-stone">
                  {panels > 0 && `${panels} ${panels === 1 ? "perfil" : "perfiles"} · `}
                  {rows.length - panels} {rows.length - panels === 1 ? "prueba" : "pruebas"}
                </p>
              </header>
              <ul className="divide-y divide-line">
                {rows.map((row) => {
                  const text = drafts[row.key] ?? shown(prices[row.key]);
                  const value = read(text);
                  const changed = row.key in drafts && value !== (prices[row.key] ?? null);
                  const bad = value === undefined;
                  const separately = row.kind === "panel" ? panelSeparately(prices, row.item) : null;
                  return (
                    <li
                      key={row.key}
                      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5 ${changed ? "bg-mint/10 shadow-[inset_3px_0_0_var(--color-teal)]" : ""}`}
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm text-navy">
                          <span className="truncate font-medium">{row.title}</span>
                          {row.kind === "panel" && <span className="shrink-0 rounded-full bg-frost px-2 py-px text-[11px] font-medium text-navy">Perfil</span>}
                        </p>
                        {separately && (
                          <p className="truncate text-[12px] text-muted">
                            {row.detail.replace(/^[^·]+· /, "")}
                            {separately.priced > 0 &&
                              (prices[row.key] === undefined && separately.priced === separately.total
                                ? ` · sin precio propio cuesta la suma, ${formatUsd(BigInt(separately.cents))}`
                                : ` · por separado ${formatUsd(BigInt(separately.cents))}${
                                    separately.priced < separately.total ? ` (${separately.priced} de ${separately.total} pruebas con precio)` : ""
                                  }`)}
                          </p>
                        )}
                      </div>
                      <label className="relative block w-[124px]">
                        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] text-stone">$</span>
                        <input
                          data-price
                          value={text}
                          inputMode="decimal"
                          placeholder="—"
                          onChange={(e) => {
                            const next = e.target.value;
                            setAnswer(null);
                            setDrafts((current) => ({ ...current, [row.key]: next }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              focusNext(e.currentTarget);
                            }
                          }}
                          aria-label={`Precio de ${row.title} en dólares`}
                          aria-invalid={bad}
                          className={`h-9 w-full rounded-lg border bg-white pr-3 pl-7 text-right font-mono text-sm text-navy outline-none transition-[border-color,box-shadow] placeholder:text-stone/70 focus:shadow-[0_0_0_3px_rgba(27,42,85,0.1)] ${
                            bad ? "border-coral focus:border-coral" : changed ? "border-teal" : "border-outline hover:border-navy/50 focus:border-navy"
                          }`}
                        />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}

      {(dirty || answer) && (
        <div className="dictation-toast fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-[640px] flex-col gap-3 rounded-2xl border border-line bg-white px-4 py-3 shadow-[0_18px_44px_-18px_rgba(27,42,85,0.55)] sm:flex-row sm:items-center md:bottom-6 md:left-[calc(92px+1rem)] lg:left-[calc(248px+1rem)]">
          <p role="status" className={`min-w-0 flex-1 text-sm ${answer && !answer.ok ? "text-[#b03a36]" : answer?.ok && !dirty ? "text-[#135c62]" : "text-ink"}`}>
            {answer && (!answer.ok || !dirty) ? (
              answer.text
            ) : (
              <>
                <span className="font-medium text-navy">{changes.length}</span> {changes.length === 1 ? "cambio sin guardar" : "cambios sin guardar"}
                {invalid > 0 && <span className="text-[#b03a36]"> · {invalid} con error</span>}
              </>
            )}
          </p>
          <div className="flex gap-2">
            {dirty ? (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setDrafts({});
                    setAnswer(null);
                  }}
                  className="h-10 flex-1 rounded-lg border border-outline bg-white px-4 text-sm font-medium text-navy hover:border-navy disabled:opacity-60 sm:flex-none"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={save}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-teal disabled:opacity-60 sm:flex-none"
                >
                  <Icon name="check" className="size-4" />
                  {saving ? "Guardando…" : "Guardar precios"}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setAnswer(null)} aria-label="Cerrar" className="grid size-9 place-items-center rounded-lg text-stone hover:bg-sand hover:text-navy">
                <Icon name="x" className="size-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
