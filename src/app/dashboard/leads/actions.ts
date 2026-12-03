"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { isBookingPhone, normalizePhone } from "@/lib/booking/phone";
import { isIsoDate, isServiceArea, isUuid } from "@/lib/crm/clinic";
import { dbErrorMessage, type FormState } from "@/lib/crm/form-state";
import { isLeadSource, MOVABLE_STAGES, type LeadStage } from "@/lib/crm/leads";
import { getViewer } from "@/lib/crm/viewer";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { sendLeadTemplate, sendLeadText } from "@/lib/whatsapp/leads";

// Leads (front desk and administrators). Every action checks the member;
// RLS checks again. WhatsApp sends go through the service role in
// src/lib/whatsapp/leads.ts, after the check.

const NO_ACCESS = "Tu perfil no puede trabajar los leads.";

const text = (formData: FormData, name: string, max: number) => {
  const value = String(formData.get(name) ?? "").trim().replace(/\s+/g, " ");
  return value ? value.slice(0, max) : null;
};

async function leadsViewer() {
  const viewer = await getViewer();
  return viewer.permissions.leads ? viewer : null;
}

/**
 * Whether the member sees this lead (RLS: a lead of their own clinic). The
 * WhatsApp sends run with the service role, which reaches every clinic's
 * leads, so each one asks this first.
 */
async function seesLead(leadId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("leads").select("id").eq("id", leadId).maybeSingle();
  return Boolean(data);
}

/**
 * The welcome goes out on its own when a lead accepts WhatsApp ("When they
 * opt in we text them"), unless something already went out to them today.
 */
async function welcomeIfNew(leadId: string, sentBy: string) {
  const admin = createAdminClient();
  if (!admin || !(await seesLead(leadId))) return null;
  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { count } = await admin
    .from("lead_messages")
    .select("id", { count: "exact", head: true })
    .eq("lead_id", leadId)
    .eq("direction", "out")
    .gte("created_at", since);
  if (count) return null;
  return sendLeadTemplate(leadId, "lead_welcome", sentBy, admin);
}

const welcomeNote = (result: Awaited<ReturnType<typeof welcomeIfNew>>) =>
  !result ? "" : result.ok ? " Le enviamos la bienvenida por WhatsApp." : ` La bienvenida por WhatsApp no salió: ${result.error}`;

/** Creates a lead, or updates one when the form carries an id. */
export async function saveLead(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };

  const id = formData.get("id");
  const firstName = text(formData, "first_name", 80);
  if (!firstName) return { error: "Escribe al menos el nombre." };

  const rawPhone = text(formData, "phone", 30);
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) return { error: "Revisa el teléfono: 04xx-xxxxxxx, o con el código del país si es del exterior (+…)." };

  const email = text(formData, "email", 120)?.toLowerCase() ?? null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Revisa el correo." };

  const source = formData.get("source");
  const interest = formData.get("interest");
  const campaign = formData.get("campaign_id");
  const owner = formData.get("owner_id");
  const followUp = formData.get("follow_up_on");
  const consentValue = formData.get("whatsapp_consent");
  const consent = consentValue === "yes" ? true : consentValue === "no" ? false : null;
  if (consent && !isBookingPhone(phone)) return { error: "Para escribirle por WhatsApp hace falta un celular." };

  const lead = {
    first_name: firstName,
    last_name: text(formData, "last_name", 80),
    phone,
    email,
    source: isLeadSource(source) ? source : "other",
    interest: isServiceArea(interest) ? interest : null,
    campaign_id: isUuid(campaign) ? campaign : null,
    owner_id: isUuid(owner) ? owner : null,
    follow_up_on: isIsoDate(followUp) ? followUp : null,
    message: String(formData.get("message") ?? "").trim().slice(0, 1000) || null,
    whatsapp_consent: consent,
  };

  const supabase = await createClient();
  const duplicate = "Ya hay un lead abierto con ese celular. Búscalo en Leads.";

  if (isUuid(id)) {
    const { data: before } = await supabase.from("leads").select("whatsapp_consent").eq("id", id).maybeSingle();
    const { error } = await supabase.from("leads").update(lead).eq("id", id);
    if (error) return { error: error.code === "23505" ? duplicate : dbErrorMessage(error) };
    const welcome = consent && before?.whatsapp_consent !== true ? await welcomeIfNew(id, viewer.id) : null;
    refresh();
    return { message: `Datos guardados.${welcomeNote(welcome)}` };
  }

  const { data, error } = await supabase.from("leads").insert({ ...lead, owner_id: lead.owner_id ?? viewer.id }).select("id").single();
  if (error || !data) return { error: error?.code === "23505" ? duplicate : dbErrorMessage(error) };
  if (consent) await welcomeIfNew(data.id, viewer.id);
  redirect(`/dashboard/leads/${data.id}`);
}

/** Moves a lead along the pipeline (the board's drag and drop, the stage bar). */
export async function moveLead(leadId: string, stage: LeadStage, lostReason?: string): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  if (!isUuid(leadId)) return { error: "Lead no válido." };
  if (stage === "won") return { error: "Para pasarlo a paciente, regístralo con «Convertir en paciente»." };
  if (!MOVABLE_STAGES.includes(stage)) return { error: "Etapa no válida." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("leads")
    .update({ stage, lost_reason: stage === "lost" ? lostReason?.trim().slice(0, 300) || null : null })
    .eq("id", leadId);
  if (error) {
    return { error: error.hint === "lead_converted" ? "Este lead ya es paciente: no cambia de etapa." : dbErrorMessage(error) };
  }
  refresh();
  return { message: "Etapa actualizada." };
}

export async function markLeadLost(_prev: FormState, formData: FormData): Promise<FormState> {
  return moveLead(String(formData.get("lead") ?? ""), "lost", String(formData.get("reason") ?? ""));
}

export async function addLeadNote(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  const lead = formData.get("lead");
  if (!isUuid(lead)) return { error: "Lead no válido." };
  const body = String(formData.get("body") ?? "").trim().slice(0, 2000);
  if (!body) return { error: "Escribe la nota." };
  const kind = formData.get("kind") === "call" ? "call" : "note";

  const supabase = await createClient();
  const { error } = await supabase.from("lead_activities").insert({ lead_id: lead, kind, body });
  if (error) return { error: dbErrorMessage(error) };

  const followUp = formData.get("follow_up_on");
  if (isIsoDate(followUp)) await supabase.from("leads").update({ follow_up_on: followUp }).eq("id", lead);
  // A call to a new lead is contacting them.
  if (kind === "call") await supabase.from("leads").update({ stage: "contacted" }).eq("id", lead).eq("stage", "new");
  refresh();
  return { message: kind === "call" ? "Llamada registrada." : "Nota guardada." };
}

/** Records the lead's answer to "may we write to you on WhatsApp?". A yes sends the welcome. */
export async function setLeadConsent(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  const lead = formData.get("lead");
  if (!isUuid(lead)) return { error: "Lead no válido." };
  const consent = formData.get("consent") === "yes";

  const supabase = await createClient();
  const { data: current } = await supabase.from("leads").select("phone_e164, whatsapp_consent").eq("id", lead).maybeSingle();
  if (!current) return { error: "No encontramos este lead." };
  if (consent && !isBookingPhone(current.phone_e164)) return { error: "Para escribirle por WhatsApp hace falta un celular. Agrégalo en «Editar»." };
  const { error } = await supabase.from("leads").update({ whatsapp_consent: consent }).eq("id", lead);
  if (error) return { error: dbErrorMessage(error) };
  const welcome = consent && current.whatsapp_consent !== true ? await welcomeIfNew(lead, viewer.id) : null;
  refresh();
  return { message: consent ? `Acepta WhatsApp.${welcomeNote(welcome)}` : "Anotado: no acepta WhatsApp." };
}

/** Free text inside the 24-hour window, from the chat on the lead's page. */
export async function sendLeadMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  const lead = formData.get("lead");
  if (!isUuid(lead) || !(await seesLead(lead))) return { error: "Lead no válido." };
  const result = await sendLeadText(lead, String(formData.get("body") ?? ""), viewer.id);
  refresh();
  return result.ok ? { message: result.message } : { error: result.error };
}

/** The welcome or the follow-up template, from the chat on the lead's page. */
export async function sendLeadTemplateMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  const lead = formData.get("lead");
  if (!isUuid(lead) || !(await seesLead(lead))) return { error: "Lead no válido." };
  const kind = formData.get("template") === "lead_welcome" ? "lead_welcome" : "lead_follow_up";
  const result = await sendLeadTemplate(lead, kind, viewer.id);
  refresh();
  return result.ok ? { message: result.message } : { error: result.error };
}

/** Links the lead to a patient already registered (same mobile): it becomes won. */
export async function linkLeadToPatient(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await leadsViewer();
  if (!viewer) return { error: NO_ACCESS };
  const lead = formData.get("lead");
  const patient = formData.get("patient");
  if (!isUuid(lead) || !isUuid(patient)) return { error: "Datos no válidos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("convert_lead", { lead, patient });
  if (error) return { error: error.hint === "lead_converted" ? "Este lead ya está unido a otro paciente." : dbErrorMessage(error, "No se pudo unir.") };
  refresh();
  return { message: "Unido al paciente." };
}

/** Administrators: removes a lead and its conversation (a duplicate, a test). */
export async function deleteLead(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.campaigns) return { error: "Solo un administrador puede borrar leads." };
  const lead = formData.get("lead");
  if (!isUuid(lead)) return { error: "Lead no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("leads").delete().eq("id", lead);
  if (error) return { error: dbErrorMessage(error, "No se pudo borrar.") };
  redirect("/dashboard/leads");
}
