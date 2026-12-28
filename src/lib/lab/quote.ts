// Presupuesto: what a patient's lab exams cost. The price list keeps a
// dollar price per exam ("test") and per profile ("panel") of the catalog;
// promotions are saved groups of them with a price of their own. A quote is
// a list of lines (an exam, a profile, a promotion or a free concept) and
// its total, in dollars and in bolívares at the day's BCV rate.
//
// Shared by the browser (the quote, the editors) and the server (checks and
// reads). Amounts are integer cents, as numbers: a quote never comes near
// the limits of exact integers.

import { CATEGORY, PANEL, PANELS, TEST_LIST, TESTS, panelTests } from "./catalog";
import { CULTURE_NAMES, isAntibiotic } from "./cultures";
import { normalize } from "./search";
import type { CategoryKey, PanelDef, TestDef } from "./types";

export type PriceKind = "test" | "panel";
export type PricedItem = { kind: PriceKind; item: string };

/** "panel:perfil_rutina": an item's key in a price list. */
export const priceKey = (kind: PriceKind, item: string) => `${kind}:${item}`;

/** The price list: priceKey → cents. An item without an entry has no price yet. */
export type PriceList = Readonly<Record<string, number>>;

// What can be sold ---------------------------------------------------------------

// Exams that are only done inside their profile (the parts of an urine or
// stool exam, PT's and PTT's timings) and those computed from others (LDL,
// CHCM, INR…) carry no price of their own: they come with what they belong to.
const SOLD_ONLY_WHOLE = ["orina_completa", "heces", "pt", "ptt", ...Object.keys(CULTURE_NAMES)];
const PARTS = new Set(SOLD_ONLY_WHOLE.flatMap((key) => (PANEL[key] ? panelTests(PANEL[key]) : [])));
// Hb is estimated from the Hto in the report, but it is still an exam a patient orders and pays for.
const SOLD_THOUGH_COMPUTED = new Set(["hemoglobina"]);

/** The exams that can be priced and quoted on their own, in catalog order. */
export const SOLD_TESTS: readonly TestDef[] = TEST_LIST.filter(
  (test) => (!test.derive || SOLD_THOUGH_COMPUTED.has(test.key)) && !PARTS.has(test.key) && !isAntibiotic(test.key),
);
const SOLD = new Set(SOLD_TESTS.map((test) => test.key));

export const isSoldTest = (key: string) => SOLD.has(key);

/**
 * The profiles that can be priced and quoted, in catalog order. A profile of
 * a single exam ("Glicemia", "Fibrinógeno") is that exam, and is priced as it.
 */
export const SOLD_PANELS: readonly PanelDef[] = PANELS.filter((panel) => new Set(panelTests(panel)).size > 1);
const SOLD_PANEL = new Set(SOLD_PANELS.map((panel) => panel.key));

/** Whether a kind and key name something of the catalog that takes a price. */
export const isPricedItem = (kind: unknown, item: unknown): kind is PriceKind =>
  typeof item === "string" && ((kind === "test" && SOLD.has(item)) || (kind === "panel" && SOLD_PANEL.has(item)));

export const itemTitle = ({ kind, item }: PricedItem) =>
  kind === "panel" ? (PANEL[item]?.title ?? item) : (TESTS[item]?.label ?? item);

/** The line under an item's name: its area, and how many exams a profile has. */
export function itemDetail({ kind, item }: PricedItem) {
  if (kind === "panel") {
    const panel = PANEL[item];
    if (!panel) return "";
    if (item in CULTURE_NAMES && panel.description) return panel.description;
    const size = new Set(panelTests(panel)).size;
    return `${CATEGORY[panel.category].short} · ${size} ${size === 1 ? "prueba" : "pruebas"}`;
  }
  const test = TESTS[item];
  return test ? CATEGORY[test.category].short : "";
}

/** The catalog exams an item covers. */
export const itemTests = ({ kind, item }: PricedItem): string[] =>
  kind === "panel" ? (PANEL[item] ? [...new Set(panelTests(PANEL[item]))] : []) : [item];

// Prices -------------------------------------------------------------------------

export type ItemPrice = {
  cents: number;
  /** "list": its own price · "sum": a profile without one, at the sum of its exams. */
  from: "list" | "sum";
};

/**
 * What an item costs: its own price or, for a profile without one, the sum
 * of its exams when every one of them has a price. Null when it has none.
 */
export function itemPrice(prices: PriceList, { kind, item }: PricedItem): ItemPrice | null {
  const own = prices[priceKey(kind, item)];
  if (own !== undefined) return { cents: own, from: "list" };
  if (kind !== "panel" || !PANEL[item]) return null;
  const sold = itemTests({ kind, item }).filter(isSoldTest);
  if (!sold.length) return null;
  let cents = 0;
  for (const test of sold) {
    const price = prices[priceKey("test", test)];
    if (price === undefined) return null;
    cents += price;
  }
  return { cents, from: "sum" };
}

/** A profile's exams at their own prices, for the price list ("por separado: $ 18"). */
export function panelSeparately(prices: PriceList, panelKey: string) {
  const sold = itemTests({ kind: "panel", item: panelKey }).filter(isSoldTest);
  const priced = sold.filter((test) => prices[priceKey("test", test)] !== undefined);
  return {
    cents: priced.reduce((sum, test) => sum + prices[priceKey("test", test)], 0),
    priced: priced.length,
    total: sold.length,
  };
}

// Promotions ---------------------------------------------------------------------

export type Promotion = {
  id: string;
  name: string;
  description: string | null;
  items: PricedItem[];
  /** Its own price in cents; null charges the sum of its items. */
  priceCents: number | null;
  /** Last day it is offered, "YYYY-MM-DD", or null. */
  endsOn: string | null;
  active: boolean;
};

/** Whether the promotion can be quoted on a clinic day. */
export const isOffered = (promotion: Pick<Promotion, "active" | "endsOn">, today: string) =>
  promotion.active && (!promotion.endsOn || promotion.endsOn >= today);

export type PromotionPrice = {
  /** What it is charged; null when its own price is missing and some item has none. */
  cents: number | null;
  /** Its items at the price list; null when some item has no price. */
  regular: number | null;
  /** Items without a price. */
  missing: number;
  /** regular − cents, when both are known and the promotion is cheaper. */
  saving: number;
  /** The saving as a whole percentage of the regular price. */
  percent: number;
};

export function promotionPrice(prices: PriceList, promotion: Pick<Promotion, "items" | "priceCents">): PromotionPrice {
  let regular = 0;
  let missing = 0;
  for (const item of promotion.items) {
    const price = itemPrice(prices, item);
    if (price) regular += price.cents;
    else missing += 1;
  }
  const known = missing === 0 ? regular : null;
  const cents = promotion.priceCents ?? known;
  const saving = known !== null && cents !== null && cents < known ? known - cents : 0;
  return { cents, regular: known, missing, saving, percent: saving && known ? Math.round((saving * 100) / known) : 0 };
}

/** Reads a promotion's stored items, keeping only what the catalog still has. */
export function parseItems(raw: unknown): PricedItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: PricedItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const { kind, item } = entry as Record<string, unknown>;
    if (!isPricedItem(kind, item) || seen.has(priceKey(kind, item as string))) continue;
    seen.add(priceKey(kind, item as string));
    items.push({ kind, item: item as string });
  }
  return items;
}

// A quote ------------------------------------------------------------------------

export type QuoteLine =
  | { id: string; type: "item"; kind: PriceKind; item: string; override: number | null }
  | { id: string; type: "promo"; promo: string; override: number | null }
  | { id: string; type: "custom"; label: string; override: number };

export type QuotedLine = {
  line: QuoteLine;
  title: string;
  detail: string;
  /** What the line adds to the total; null when it has no price. */
  cents: number | null;
  /** The price before a promotion, when the promotion saves something. */
  regular: number | null;
  /** Where the price comes from. */
  from: "list" | "sum" | "promo" | "manual" | null;
  /** Exams repeated from earlier lines: the first such line, and how many. */
  repeats: { title: string; count: number; all: boolean } | null;
};

export type QuoteTotals = {
  lines: QuotedLine[];
  /** The lines at their regular prices (before promotions). */
  subtotal: number;
  /** What the promotions take off. */
  savings: number;
  total: number;
  /** Lines without a price (left out of the total). */
  missing: number;
  /** Lines that repeat exams of an earlier line. */
  repeated: number;
};

export function quote(lines: readonly QuoteLine[], prices: PriceList, promotions: readonly Promotion[]): QuoteTotals {
  const byId = new Map(promotions.map((promotion) => [promotion.id, promotion]));
  const seen: { title: string; tests: Set<string> }[] = [];
  const quoted: QuotedLine[] = [];

  for (const line of lines) {
    let title: string;
    let detail = "";
    let cents: number | null = null;
    let regular: number | null = null;
    let from: QuotedLine["from"] = null;
    let tests: string[] = [];

    if (line.type === "item") {
      const item = { kind: line.kind, item: line.item };
      title = itemTitle(item);
      detail = itemDetail(item);
      tests = itemTests(item);
      const price = itemPrice(prices, item);
      if (price) ({ cents, from } = price);
    } else if (line.type === "promo") {
      const promotion = byId.get(line.promo);
      title = promotion?.name ?? "Promoción";
      detail = promotion ? promotion.items.map(itemTitle).join(" · ") : "Ya no existe";
      tests = promotion ? [...new Set(promotion.items.flatMap(itemTests))] : [];
      if (promotion) {
        const price = promotionPrice(prices, promotion);
        cents = price.cents;
        from = cents === null ? null : "promo";
        if (price.saving) regular = price.regular;
      }
    } else {
      title = line.label;
      detail = "Otro concepto";
    }

    if (line.override !== null) {
      cents = line.override;
      from = "manual";
      regular = null;
    }

    let repeats: QuotedLine["repeats"] = null;
    if (tests.length) {
      const repeated = tests.filter((test) => seen.some((earlier) => earlier.tests.has(test)));
      if (repeated.length) {
        const first = seen.find((earlier) => repeated.some((test) => earlier.tests.has(test)))!;
        repeats = { title: first.title, count: repeated.length, all: repeated.length === tests.length };
      }
      seen.push({ title, tests: new Set(tests) });
    }

    quoted.push({ line, title, detail, cents, regular, from, repeats });
  }

  const total = quoted.reduce((sum, line) => sum + (line.cents ?? 0), 0);
  const savings = quoted.reduce((sum, line) => sum + (line.regular !== null && line.cents !== null ? line.regular - line.cents : 0), 0);
  return {
    lines: quoted,
    subtotal: total + savings,
    savings,
    total,
    missing: quoted.filter((line) => line.cents === null).length,
    repeated: quoted.filter((line) => line.repeats).length,
  };
}

// Finding what to add ------------------------------------------------------------

const matches = (haystack: string, words: string[]) => {
  const text = normalize(haystack);
  return words.every((word) => text.includes(word));
};

/** Profiles and sellable exams matching a search, optionally within one area. */
export function searchSellable(query: string, category: CategoryKey | "all" = "all") {
  const words = normalize(query).split(" ").filter(Boolean);
  const inCategory = (item: { category: CategoryKey }) => category === "all" || item.category === category;
  const panelText = (panel: PanelDef) => `${panel.title} ${panel.description ?? ""} ${panel.keywords ?? ""} ${CATEGORY[panel.category].title}`;
  const testText = (test: TestDef) => `${test.label} ${test.keywords ?? ""} ${CATEGORY[test.category].title}`;
  return {
    panels: SOLD_PANELS.filter((panel) => inCategory(panel) && matches(panelText(panel), words)),
    tests: SOLD_TESTS.filter((test) => inCategory(test) && matches(testText(test), words)),
  };
}

// Sharing ------------------------------------------------------------------------

const usd = (cents: number) =>
  `$ ${new Intl.NumberFormat("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)}`;

/**
 * The quote as a WhatsApp message (*bold* is WhatsApp's). Lines without a
 * price are listed as "por confirmar".
 */
export function quoteText({
  totals,
  clinic,
  patient,
  day,
  bolivares,
}: {
  totals: QuoteTotals;
  clinic: string;
  patient: string;
  /** "12/12/2026" */
  day: string;
  /** "Bs. 10.487,25 a la tasa BCV de hoy (233,05)", or null without a rate. */
  bolivares: string | null;
}) {
  const lines = [`*Presupuesto de laboratorio*`, clinic, day];
  if (patient.trim()) lines.push(`Paciente: ${patient.trim()}`);
  lines.push("");
  for (const line of totals.lines) {
    const price = line.cents === null ? "por confirmar" : usd(line.cents);
    const before = line.regular !== null && line.cents !== null ? ` (antes ${usd(line.regular)})` : "";
    lines.push(`• ${line.title}: ${price}${before}`);
  }
  lines.push("");
  if (totals.savings) lines.push(`Ahorro por promociones: ${usd(totals.savings)}`);
  lines.push(`*Total: ${usd(totals.total)}*`);
  if (bolivares) lines.push(bolivares);
  if (totals.missing) lines.push(`${totals.missing === 1 ? "Un examen" : `${totals.missing} exámenes`} por confirmar, no incluido en el total.`);
  lines.push("", "Precios en dólares, sujetos a cambio.");
  return lines.join("\n");
}
