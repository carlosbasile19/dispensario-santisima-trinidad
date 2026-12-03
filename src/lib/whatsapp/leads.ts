import "server-only";

import { windowOpen } from "@/lib/crm/leads";
import { createAdminClient } from "@/lib/supabase/admin";
import { zernioConfig } from "./config";
import { leadTemplateParams, renderTemplate, TEMPLATE_LANGUAGE, TEMPLATES, type LeadTemplateKind } from "./templates";
import { sendTemplate, sendText, ZernioError } from "./zernio";

// WhatsApp messages to leads. A template (the welcome, or the follow-up once
// the 24-hour window has closed) can go out to a lead who accepts WhatsApp;
// free text only inside the window that the lead's last message opened.
// Every message is a row of lead_messages, text included, written before the
// send (status sending) so a retried click never sends one twice.
// Everything here uses the service role: callers check the member first.

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

export type LeadSendResult = { ok: true; message: string } | { ok: false; error: string };

const nowIso = () => new Date().toISOString();

function errorOf(error: unknown) {
  if (error instanceof ZernioError) {
    return { code: (error.platformCode ?? error.code ?? String(error.status)).slice(0, 40), message: error.message.slice(0, 500) };
  }
  return { code: "error", message: (error instanceof Error ? error.message : String(error)).slice(0, 500) };
}

/** Meta's answer for a number without WhatsApp, in words the front desk understands. */
const friendly = (code: string, message: string) =>
  code === "131026"
    ? "Ese número no tiene WhatsApp o no puede recibir mensajes."
    : code === "131047" || code === "TEMPLATE_REQUIRED"
      ? "Pasaron más de 24 horas desde su último mensaje: envíale la plantilla de seguimiento."
      : `WhatsApp no aceptó el mensaje: ${message}`;

/** The lead and the WhatsApp connection of the lead's own clinic. */
async function context(admin: Admin, leadId: string) {
  const { data: lead } = await admin
    .from("leads")
    .select("id, clinic_id, first_name, interest, phone_e164, whatsapp_consent, whatsapp_conversation_id, last_inbound_at")
    .eq("id", leadId)
    .maybeSingle();
  const { data: settings } = lead
    ? await admin
        .from("whatsapp_settings")
        .select("connected, zernio_account_id, send_lead_messages")
        .eq("clinic_id", lead.clinic_id)
        .maybeSingle()
    : { data: null };
  const config = zernioConfig();
  const problem = !config
    ? "Zernio no está configurado en el servidor."
    : !settings?.connected || !settings.zernio_account_id
      ? "WhatsApp no está conectado. Un administrador lo conecta en Administración › WhatsApp."
      : !settings.send_lead_messages
        ? "Los mensajes a leads están en pausa (Administración › WhatsApp)."
        : !lead
          ? "No encontramos este lead."
          : !lead.phone_e164
            ? "El lead no tiene un celular válido."
            : lead.whatsapp_consent === false
              ? "El lead no acepta mensajes por WhatsApp (o respondió BAJA)."
              : null;
  return { lead, accountId: settings?.zernio_account_id ?? null, config, problem };
}

/**
 * Sends the welcome or the follow-up template. Needs the lead's consent
 * (true): the template is a business-initiated, marketing message.
 */
export async function sendLeadTemplate(
  leadId: string,
  kind: LeadTemplateKind,
  sentBy: string | null,
  admin: Admin | null = createAdminClient(),
): Promise<LeadSendResult> {
  if (!admin) return { ok: false, error: "Falta la clave del servidor de la base de datos." };
  const { lead, accountId, config, problem } = await context(admin, leadId);
  if (problem || !lead || !config || !accountId || !lead.phone_e164) return { ok: false, error: problem ?? "No se pudo enviar." };
  if (lead.whatsapp_consent !== true) {
    return { ok: false, error: "Primero pregúntale si acepta mensajes por WhatsApp y márcalo en su ficha." };
  }

  const template = TEMPLATES[kind];
  const { data: approved } = await admin
    .from("whatsapp_templates")
    .select("status")
    .eq("clinic_id", lead.clinic_id)
    .eq("name", template.name)
    .eq("language", TEMPLATE_LANGUAGE)
    .maybeSingle();
  if (approved?.status !== "APPROVED") {
    return { ok: false, error: `La plantilla «${template.label}» aún no está aprobada por Meta (Administración › WhatsApp).` };
  }

  const params = leadTemplateParams({ firstName: lead.first_name, interest: lead.interest });
  const { data: row, error } = await admin
    .from("lead_messages")
    .insert({ lead_id: lead.id, direction: "out", body: renderTemplate(kind, params), template_name: template.name, status: "sending", sent_by: sentBy })
    .select("id")
    .single();
  if (error || !row) return { ok: false, error: "No se pudo registrar el mensaje." };

  try {
    const result = await sendTemplate(config.apiKey, { accountId, toE164: lead.phone_e164, name: template.name, language: TEMPLATE_LANGUAGE, params });
    await Promise.all([
      admin
        .from("lead_messages")
        .update({ status: "sent", sent_at: nowIso(), wamid: result.messageId || null, conversation_id: result.conversationId || null })
        .eq("id", row.id)
        .eq("status", "sending"),
      result.conversationId
        ? admin.from("leads").update({ whatsapp_conversation_id: result.conversationId }).eq("id", lead.id)
        : null,
      // Writing to a new lead is contacting them.
      admin.from("leads").update({ stage: "contacted" }).eq("id", lead.id).eq("stage", "new"),
    ]);
    return { ok: true, message: `${template.label} enviada por WhatsApp.` };
  } catch (failure) {
    const { code, message } = errorOf(failure);
    console.error("WhatsApp lead template failed", row.id, code, message);
    await admin.from("lead_messages").update({ status: "failed", failed_at: nowIso(), error_code: code, error: message }).eq("id", row.id);
    return { ok: false, error: friendly(code, message) };
  }
}

/** Sends free text inside the 24-hour window the lead's last message opened. */
export async function sendLeadText(
  leadId: string,
  text: string,
  sentBy: string | null,
  admin: Admin | null = createAdminClient(),
): Promise<LeadSendResult> {
  if (!admin) return { ok: false, error: "Falta la clave del servidor de la base de datos." };
  const body = text.trim().slice(0, 4096);
  if (!body) return { ok: false, error: "Escribe el mensaje." };
  const { lead, accountId, config, problem } = await context(admin, leadId);
  if (problem || !lead || !config || !accountId) return { ok: false, error: problem ?? "No se pudo enviar." };
  if (!lead.whatsapp_conversation_id || !windowOpen(lead.last_inbound_at)) {
    return { ok: false, error: "Pasaron más de 24 horas desde su último mensaje: WhatsApp solo permite enviarle una plantilla." };
  }

  const { data: row, error } = await admin
    .from("lead_messages")
    .insert({ lead_id: lead.id, direction: "out", body, status: "sending", sent_by: sentBy, conversation_id: lead.whatsapp_conversation_id })
    .select("id")
    .single();
  if (error || !row) return { ok: false, error: "No se pudo registrar el mensaje." };

  try {
    const result = await sendText(config.apiKey, {
      accountId,
      conversationId: lead.whatsapp_conversation_id,
      text: body,
      idempotencyKey: `lead-${row.id}`,
    });
    await Promise.all([
      admin
        .from("lead_messages")
        .update({ status: "sent", sent_at: nowIso(), wamid: result.messageId || null })
        .eq("id", row.id)
        .eq("status", "sending"),
      admin.from("leads").update({ stage: "contacted" }).eq("id", lead.id).eq("stage", "new"),
    ]);
    return { ok: true, message: "Enviado." };
  } catch (failure) {
    const { code, message } = errorOf(failure);
    console.error("WhatsApp lead text failed", row.id, code, message);
    await admin.from("lead_messages").update({ status: "failed", failed_at: nowIso(), error_code: code, error: message }).eq("id", row.id);
    return { ok: false, error: friendly(code, message) };
  }
}
