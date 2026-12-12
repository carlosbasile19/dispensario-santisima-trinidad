"use server";

import { refresh } from "next/cache";

import { isIsoDate, isUuid } from "@/lib/crm/clinic";
import { dbErrorMessage, type FormState } from "@/lib/crm/form-state";
import { centsToInput, parseCents } from "@/lib/crm/money";
import { getViewer } from "@/lib/crm/viewer";
import { isPricedItem, parseItems, type PriceKind } from "@/lib/lab/quote";
import { createClient } from "@/lib/supabase/server";

// Presupuesto. Every member prepares quotes; only administrators change the
// price list and the promotions (permissions.accounting). RLS and
// set_lab_prices() check again.

const NO_PRICES = "Solo un administrador cambia los precios y las promociones del laboratorio.";
const MAX_CENTS = 9_999_999n;

const quoteError = (error: { code?: string; hint?: string | null; message?: string } | null, fallback?: string) =>
  error?.hint === "invalid_prices"
    ? "Revisa los precios: números de hasta dos decimales, menores de 100.000."
    : error?.code === "23505"
      ? "Ya hay una promoción con ese nombre."
      : error?.code === "23514"
        ? "Revisa los datos de la promoción."
        : dbErrorMessage(error, fallback);

/** A price as typed ("25", "25,50"), as the database takes it; null when empty; undefined when not a price. */
function priceInput(value: unknown): string | null | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const cents = parseCents(text);
  if (cents === null || cents > MAX_CENTS) return undefined;
  return centsToInput(cents);
}

export type PriceChange = { kind: PriceKind; item: string; price: string };
export type SavePricesResult = { ok: true; message: string } | { ok: false; error: string };

/** Saves an edit of the price list in one go. An empty price takes the item's price away. */
export async function saveLabPrices(changes: PriceChange[]): Promise<SavePricesResult> {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return { ok: false, error: NO_PRICES };
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, error: "No hay cambios que guardar." };
  if (changes.length > 2000) return { ok: false, error: "Demasiados cambios a la vez." };

  const rows: { kind: PriceKind; item: string; price_usd: number | null }[] = [];
  for (const change of changes) {
    if (!change || !isPricedItem(change.kind, change.item)) return { ok: false, error: "Uno de los exámenes ya no está en el catálogo. Recarga la página." };
    const price = priceInput(change.price);
    if (price === undefined) return { ok: false, error: `Revisa el precio «${String(change.price)}»: un número de hasta dos decimales.` };
    rows.push({ kind: change.kind, item: change.item, price_usd: price === null ? null : Number(price) });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_lab_prices", { changes: rows });
  if (error) return { ok: false, error: quoteError(error, "No se pudieron guardar los precios.") };
  refresh();
  const count = rows.length;
  return { ok: true, message: count === 1 ? "Precio guardado." : `${count} precios guardados.` };
}

/** Creates a promotion, or changes one when the form carries its id. */
export async function savePromotion(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return { error: NO_PRICES };

  const id = formData.get("id");
  const name = String(formData.get("name") ?? "").trim().replace(/\s+/g, " ");
  const description = String(formData.get("description") ?? "").trim().slice(0, 200);
  const endsOn = String(formData.get("ends_on") ?? "").trim();
  const price = priceInput(formData.get("price"));
  let rawItems: unknown;
  try {
    rawItems = JSON.parse(String(formData.get("items") ?? "[]"));
  } catch {
    rawItems = [];
  }
  const items = parseItems(rawItems);

  if (name.length < 2 || name.length > 80) return { error: "Escribe el nombre de la promoción (2 a 80 letras)." };
  if (!items.length) return { error: "Agrega al menos un examen o perfil." };
  if (items.length > 60) return { error: "Una promoción lleva hasta 60 exámenes y perfiles." };
  if (Array.isArray(rawItems) && items.length < rawItems.length && rawItems.some((entry) => !isPricedItem(entry?.kind, entry?.item))) {
    return { error: "Uno de los exámenes ya no está en el catálogo. Quítalo y vuelve a guardar." };
  }
  if (price === undefined) return { error: "Revisa el precio de la promoción: un número de hasta dos decimales." };
  if (endsOn && !isIsoDate(endsOn)) return { error: "Revisa la fecha de fin." };

  const promotion = {
    name,
    description: description || null,
    items,
    price_usd: price === null ? null : Number(price),
    ends_on: endsOn || null,
    active: formData.get("active") === "on",
  };
  const supabase = await createClient();
  if (isUuid(id)) {
    const { data, error } = await supabase.from("lab_promotions").update(promotion).eq("id", id).select("id");
    if (error) return { error: quoteError(error) };
    if (!data?.length) return { error: "Esa promoción ya no existe." };
  } else {
    const { error } = await supabase.from("lab_promotions").insert(promotion);
    if (error) return { error: quoteError(error) };
  }
  refresh();
  return { message: isUuid(id) ? "Promoción guardada." : "Promoción creada." };
}

/** Offers a promotion again, or stops offering it, without deleting it. */
export async function setPromotionActive(id: string, active: boolean): Promise<SavePricesResult> {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return { ok: false, error: NO_PRICES };
  if (!isUuid(id) || typeof active !== "boolean") return { ok: false, error: "Promoción no válida." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("lab_promotions").update({ active }).eq("id", id).select("id");
  if (error) return { ok: false, error: quoteError(error) };
  if (!data?.length) return { ok: false, error: "Esa promoción ya no existe." };
  refresh();
  return { ok: true, message: active ? "La promoción se ofrece de nuevo." : "Promoción pausada." };
}

export async function deletePromotion(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.accounting) return { error: NO_PRICES };
  const id = formData.get("id");
  if (!isUuid(id)) return { error: "Promoción no válida." };
  const supabase = await createClient();
  const { error } = await supabase.from("lab_promotions").delete().eq("id", id);
  if (error) return { error: quoteError(error, "No se pudo eliminar.") };
  refresh();
  return { message: "Promoción eliminada." };
}
