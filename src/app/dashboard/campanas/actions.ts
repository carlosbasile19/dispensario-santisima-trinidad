"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { isIsoDate, isServiceArea, isUuid } from "@/lib/crm/clinic";
import { dbErrorMessage, type FormState } from "@/lib/crm/form-state";
import { campaignCode, isCampaignChannel, isCampaignCode, isCampaignStatus } from "@/lib/crm/leads";
import { parseCents, centsToInput } from "@/lib/crm/money";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";

// Campañas (administrators). RLS checks again: ad_campaigns and ad_spend are
// written only by administrators.

const NO_ACCESS = "Solo un administrador puede gestionar las campañas.";

const text = (formData: FormData, name: string, max: number) => {
  const value = String(formData.get(name) ?? "").trim().replace(/\s+/g, " ");
  return value ? value.slice(0, max) : null;
};

export async function saveCampaign(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return { error: NO_ACCESS };

  const id = formData.get("id");
  const name = text(formData, "name", 120);
  if (!name) return { error: "Ponle un nombre a la campaña." };
  const channel = formData.get("channel");
  if (!isCampaignChannel(channel)) return { error: "Elige dónde sale el anuncio." };
  const status = formData.get("status");
  const area = formData.get("area");
  const startsOn = formData.get("starts_on");
  const endsOn = formData.get("ends_on");
  if (!isIsoDate(startsOn)) return { error: "Elige el día en que empieza." };
  if (endsOn && (!isIsoDate(endsOn) || endsOn < startsOn)) return { error: "El día en que termina va después del inicio." };

  const typedCode = campaignCode(String(formData.get("code") ?? "")) || campaignCode(name);
  if (!isCampaignCode(typedCode)) return { error: "El código del enlace lleva letras, números y guiones (al menos 2)." };

  const rawBudget = String(formData.get("budget_usd") ?? "").trim();
  const budget = rawBudget ? parseCents(rawBudget) : null;
  if (rawBudget && budget === null) return { error: "Revisa el presupuesto: un monto en dólares." };

  const campaign = {
    name,
    channel,
    status: isCampaignStatus(status) ? status : "active",
    area: isServiceArea(area) ? area : null,
    starts_on: startsOn,
    ends_on: isIsoDate(endsOn) ? endsOn : null,
    budget_usd: budget === null ? null : Number(centsToInput(budget)),
    code: typedCode,
    notes: String(formData.get("notes") ?? "").trim().slice(0, 1000) || null,
  };

  const supabase = await createClient();
  const taken = "Otra campaña ya usa ese código de enlace. Elige otro.";
  if (isUuid(id)) {
    const { error } = await supabase.from("ad_campaigns").update(campaign).eq("id", id);
    if (error) return { error: error.code === "23505" ? taken : dbErrorMessage(error) };
    refresh();
    return { message: "Campaña guardada." };
  }
  const { data, error } = await supabase.from("ad_campaigns").insert(campaign).select("id").single();
  if (error || !data) return { error: error?.code === "23505" ? taken : dbErrorMessage(error) };
  redirect(`/dashboard/campanas/${data.id}`);
}

/** What a campaign cost on a day (or a week, entered on its last day). */
export async function addSpend(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return { error: NO_ACCESS };
  const campaign = formData.get("campaign");
  if (!isUuid(campaign)) return { error: "Campaña no válida." };
  const day = formData.get("spent_on");
  if (!isIsoDate(day)) return { error: "Elige el día." };
  const cents = parseCents(String(formData.get("amount_usd") ?? ""));
  if (!cents || cents <= 0n) return { error: "Escribe el monto en dólares." };

  const supabase = await createClient();
  const { error } = await supabase.from("ad_spend").insert({
    campaign_id: campaign,
    spent_on: day,
    amount_usd: Number(centsToInput(cents)),
    note: text(formData, "note", 300),
  });
  if (error) return { error: dbErrorMessage(error) };
  refresh();
  return { message: "Gasto registrado." };
}

export async function deleteSpend(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return { error: NO_ACCESS };
  const spend = formData.get("spend");
  if (!isUuid(spend)) return { error: "Gasto no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("ad_spend").delete().eq("id", spend);
  if (error) return { error: dbErrorMessage(error, "No se pudo borrar.") };
  refresh();
  return { message: "Gasto borrado." };
}

/** Removes a campaign and its spend. Its leads stay, without a campaign. */
export async function deleteCampaign(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return { error: NO_ACCESS };
  const campaign = formData.get("campaign");
  if (!isUuid(campaign)) return { error: "Campaña no válida." };
  const supabase = await createClient();
  const { error } = await supabase.from("ad_campaigns").delete().eq("id", campaign);
  if (error) return { error: dbErrorMessage(error, "No se pudo borrar.") };
  redirect("/dashboard/campanas");
}
