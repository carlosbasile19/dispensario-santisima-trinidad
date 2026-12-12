import "server-only";
import { cache } from "react";

import { toCents } from "@/lib/crm/money";
import { createClient } from "@/lib/supabase/server";
import { isPricedItem, parseItems, priceKey, type PriceList, type Promotion } from "./quote";

// Reads of the Presupuesto: the price list and the promotions, as the
// signed-in member (every member of the clinic reads them; RLS keeps each
// clinic to its own).

/** The price list, priceKey → cents. Entries the catalog no longer has are left out. */
export const getLabPrices = cache(async (): Promise<PriceList> => {
  const supabase = await createClient();
  const { data } = await supabase.from("lab_prices").select("kind, item, price_usd").limit(5000);
  const prices: Record<string, number> = {};
  for (const row of data ?? []) {
    if (isPricedItem(row.kind, row.item)) prices[priceKey(row.kind, row.item)] = Number(toCents(row.price_usd));
  }
  return prices;
});

/** When the price list last changed, for the editor's hint. */
export const getLabPricesUpdatedAt = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.from("lab_prices").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle();
  return data?.updated_at ?? null;
});

/** Every promotion of the clinic, offered or not, by name. */
export const getLabPromotions = cache(async (): Promise<Promotion[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("lab_promotions")
    .select("id, name, description, items, price_usd, ends_on, active")
    .order("name")
    .limit(500);
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    items: parseItems(row.items),
    priceCents: row.price_usd === null ? null : Number(toCents(row.price_usd)),
    endsOn: row.ends_on,
    active: row.active,
  }));
});
