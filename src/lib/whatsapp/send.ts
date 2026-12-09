import "server-only";
import { saveTemplateStatuses } from "./template-status";

import { deleteOldWhatsAppPdfs } from "@/lib/lab/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { zernioConfig } from "./config";
import { drainOutbox } from "./outbox";
import { doctorAlertParams, TEMPLATE_KINDS, TEMPLATE_LANGUAGE, TEMPLATES, templateParams, type MessageKind } from "./templates";
import { listTemplates, sendTemplate, ZernioError } from "./zernio";

// Sending: the database queues a message (one row, status pending) and this
// module sends it. Every row is claimed first (pending → sending), so the
// booking, the reminder job and a retried webhook never send one twice.
// Everything here uses the service role, so callers check the member first.
// The patients' messages live in whatsapp_messages; the doctors' alerts in
// whatsapp_doctor_alerts, which a trigger on appointment_items fills.

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

export type DeliveryReport = { sent: number; failed: number; skipped: number };

const nowIso = () => new Date().toISOString();

function errorOf(error: unknown) {
  if (error instanceof ZernioError) {
    return { code: error.deliveryCode.slice(0, 40), message: error.message.slice(0, 500) };
  }
  return { code: "error", message: (error instanceof Error ? error.message : String(error)).slice(0, 500) };
}

/**
 * Each clinic's connection, its switches and the templates Meta has approved
 * for its number ("name:language"). A batch may hold messages of several
 * clinics (the reminder job, the daily job): each goes out through its own.
 */
async function sendingContext(admin: Admin) {
  const [{ data: settings }, { data: templates }] = await Promise.all([
    admin
      .from("whatsapp_settings")
      .select("clinic_id, connected, zernio_account_id, send_confirmations, send_reminders, send_doctor_alerts"),
    admin.from("whatsapp_templates").select("clinic_id, name, language, status").eq("status", "APPROVED"),
  ]);
  const approved = new Map<string, Set<string>>();
  for (const t of templates ?? []) {
    if (!approved.has(t.clinic_id)) approved.set(t.clinic_id, new Set());
    approved.get(t.clinic_id)!.add(`${t.name}:${t.language}`);
  }
  const none = new Set<string>();
  return {
    config: zernioConfig(),
    of: (clinicId: string) => ({
      settings: (settings ?? []).find((row) => row.clinic_id === clinicId) ?? null,
      approved: approved.get(clinicId) ?? none,
    }),
  };
}

/** Sends the queued messages with these ids. Rows that are not pending are left alone. */
export async function deliverMessages(ids: string[], admin: Admin | null = createAdminClient()): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, failed: 0, skipped: 0 };
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length || !admin) return report;

  const [{ config, of }, { data: outbox, error }] = await Promise.all([
    sendingContext(admin),
    admin.rpc("whatsapp_outbox", { messages: unique }),
  ]);
  if (error) {
    console.error("whatsapp_outbox failed", error.code, error.message);
    return report;
  }

  const rows = (outbox ?? []).filter((row) => row.status === "pending");
  await drainOutbox(rows, async (row) => {
    const { data: claimed } = await admin
      .from("whatsapp_messages")
      .update({ status: "sending" })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed?.length) return;

    const { settings, approved } = of(row.clinic_id);
    const kind = row.kind as MessageKind;
    const template = TEMPLATES[kind];
    const startsAt = Date.parse(row.starts_at);
    const skip = !config
      ? "Zernio no está configurado en el servidor."
      : !settings?.connected || !settings.zernio_account_id
        ? "WhatsApp no está conectado."
        : kind === "confirmation" && !settings.send_confirmations
          ? "Las confirmaciones están desactivadas."
          : kind === "reminder" && !settings.send_reminders
            ? "Los recordatorios están desactivados."
            : !row.consent
              ? "El paciente no acepta mensajes por WhatsApp."
              : !["scheduled", "confirmed"].includes(row.visit_status)
                ? "La cita ya no está pendiente."
                : Date.parse(row.visit_starts_at) !== startsAt
                  ? "La cita cambió de hora."
                  : startsAt <= Date.now()
                    ? "La cita ya pasó."
                    : !template || !approved.has(`${template.name}:${TEMPLATE_LANGUAGE}`)
                      ? `La plantilla «${template?.name ?? kind}» aún no está aprobada por Meta.`
                      : null;
    if (skip || !config || !settings?.zernio_account_id) {
      await admin.from("whatsapp_messages").update({ status: "skipped", error: skip }).eq("id", row.id);
      report.skipped++;
      return;
    }

    try {
      const result = await sendTemplate(config.apiKey, {
        accountId: settings.zernio_account_id,
        idempotencyKey: `visit-${row.id}`,
        toE164: row.to_phone,
        name: template.name,
        language: TEMPLATE_LANGUAGE,
        params: templateParams({
          firstName: row.first_name,
          startsAt: row.starts_at,
          professional: row.professional,
          area: row.area,
        }),
      });
      await admin
        .from("whatsapp_messages")
        .update({
          status: "sent",
          sent_at: nowIso(),
          wamid: result.messageId || null,
          conversation_id: result.conversationId || null,
          template_name: template.name,
          template_language: TEMPLATE_LANGUAGE,
        })
        .eq("id", row.id)
        .eq("status", "sending");
      report.sent++;
    } catch (failure) {
      const { code, message } = errorOf(failure);
      console.error("WhatsApp send failed", row.id, code, message);
      await admin
        .from("whatsapp_messages")
        .update({ status: "failed", failed_at: nowIso(), error_code: code, error: message, template_name: template.name, template_language: TEMPLATE_LANGUAGE })
        .eq("id", row.id);
      report.failed++;
    }
  });
  return report;
}

/**
 * Queues and sends a visit's booking confirmation, when the patient accepts
 * WhatsApp. With `retry` (the visit page's button), a confirmation that
 * failed or was not sent for the visit's current time is tried again.
 * Answers what happened, or null when there was nothing to send.
 */
export async function sendBookingConfirmation(
  appointmentId: string,
  { retry = false }: { retry?: boolean } = {},
  admin: Admin | null = createAdminClient(),
) {
  if (!admin) return null;
  if (retry) {
    const { data: visit } = await admin.from("appointments").select("starts_at").eq("id", appointmentId).maybeSingle();
    if (visit) {
      await admin
        .from("whatsapp_messages")
        .update({ status: "pending", error: null, error_code: null, failed_at: null })
        .eq("appointment_id", appointmentId)
        .eq("kind", "confirmation")
        .eq("starts_at", visit.starts_at)
        .in("status", ["failed", "skipped"]);
    }
  }
  const { data: id, error } = await admin.rpc("whatsapp_queue_confirmation", { appointment: appointmentId });
  if (error) {
    console.error("whatsapp_queue_confirmation failed", error.code, error.message);
    return null;
  }
  let ids = id ? [id] : [];
  if (!ids.length && retry) {
    const { data: pending } = await admin
      .from("whatsapp_messages")
      .select("id")
      .eq("appointment_id", appointmentId)
      .eq("kind", "confirmation")
      .eq("status", "pending");
    ids = (pending ?? []).map((row) => row.id);
  }
  return ids.length ? deliverMessages(ids, admin) : null;
}

/**
 * After an online booking: records the patient's answer to "receive it by
 * WhatsApp" and sends the confirmation of the visit just booked.
 */
export async function afterOnlineBooking(booking: {
  /** The calendar the visit was booked on: it says which clinic's patient this is. */
  calendarId: string;
  documentType: string;
  documentNumber: string;
  day: string;
  time: string;
  optIn: boolean;
}) {
  const admin = createAdminClient();
  if (!admin) return;
  const { data: id, error } = await admin.rpc("whatsapp_queue_online_booking", {
    calendar: booking.calendarId,
    document_type: booking.documentType,
    document_number: booking.documentNumber,
    local_day: booking.day,
    local_time: booking.time,
    opt_in: booking.optIn,
  });
  if (error) {
    console.error("whatsapp_queue_online_booking failed", error.code, error.message);
    return;
  }
  if (id) await deliverMessages([id], admin);
}

/**
 * Sends the doctors' alerts waiting to go out. The database queues one when
 * a professional with a number is put on an upcoming visit
 * (whatsapp_queue_doctor_alert); every booking calls this right after, and
 * the daily job picks up whatever the last day left behind. Rows that are not
 * pending are left alone.
 */
export async function deliverDoctorAlerts(admin: Admin | null = createAdminClient()): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, failed: 0, skipped: 0 };
  if (!admin) return report;

  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { data: pending, error: pendingError } = await admin
    .from("whatsapp_doctor_alerts")
    .select("id")
    .eq("status", "pending")
    .gte("created_at", since)
    .order("created_at")
    .limit(50);
  if (pendingError) {
    console.error("whatsapp_doctor_alerts failed", pendingError.code, pendingError.message);
    return report;
  }
  if (!pending?.length) return report;

  const [{ config, of }, { data: outbox, error }] = await Promise.all([
    sendingContext(admin),
    admin.rpc("whatsapp_doctor_alert_outbox", { alerts: pending.map((row) => row.id) }),
  ]);
  if (error) {
    console.error("whatsapp_doctor_alert_outbox failed", error.code, error.message);
    return report;
  }

  const template = TEMPLATES.doctor_alert;
  const rows = (outbox ?? []).filter((row) => row.status === "pending");
  await drainOutbox(rows, async (row) => {
    const { data: claimed } = await admin
      .from("whatsapp_doctor_alerts")
      .update({ status: "sending" })
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed?.length) return;

    const { settings, approved } = of(row.clinic_id);
    const skip = !config
      ? "Zernio no está configurado en el servidor."
      : !settings?.connected || !settings.zernio_account_id
        ? "WhatsApp no está conectado."
        : !settings.send_doctor_alerts
          ? "Los avisos a médicos están desactivados."
          : !row.phone
            ? "El médico ya no tiene un número para avisos."
            : !row.on_visit
              ? "El médico ya no está en la cita."
              : !["scheduled", "confirmed"].includes(row.visit_status)
                ? "La cita ya no está pendiente."
                : Date.parse(row.visit_starts_at) <= Date.now()
                  ? "La cita ya pasó."
                  : !approved.has(`${template.name}:${TEMPLATE_LANGUAGE}`)
                    ? `La plantilla «${template.name}» aún no está aprobada por Meta.`
                    : null;
    if (skip || !config || !settings?.zernio_account_id || !row.phone) {
      await admin.from("whatsapp_doctor_alerts").update({ status: "skipped", error: skip }).eq("id", row.id);
      report.skipped++;
      return;
    }

    try {
      const result = await sendTemplate(config.apiKey, {
        accountId: settings.zernio_account_id,
        idempotencyKey: `doctor-${row.id}`,
        toE164: row.phone,
        name: template.name,
        language: TEMPLATE_LANGUAGE,
        params: doctorAlertParams({
          firstName: row.first_name,
          lastName: row.last_name,
          startsAt: row.visit_starts_at,
          services: row.services,
        }),
      });
      await admin
        .from("whatsapp_doctor_alerts")
        .update({
          status: "sent",
          sent_at: nowIso(),
          // What actually went out: the number and the visit time as they are now.
          to_phone: row.phone,
          starts_at: row.visit_starts_at,
          wamid: result.messageId || null,
          conversation_id: result.conversationId || null,
          template_name: template.name,
          template_language: TEMPLATE_LANGUAGE,
        })
        .eq("id", row.id)
        .eq("status", "sending");
      report.sent++;
    } catch (failure) {
      const { code, message } = errorOf(failure);
      console.error("WhatsApp doctor alert failed", row.id, code, message);
      await admin
        .from("whatsapp_doctor_alerts")
        .update({ status: "failed", failed_at: nowIso(), error_code: code, error: message, template_name: template.name, template_language: TEMPLATE_LANGUAGE })
        .eq("id", row.id);
      report.failed++;
    }
  });
  return report;
}

/** Brings Meta's review status of a clinic's templates into whatsapp_templates. */
export async function syncTemplateStatuses(admin: Admin, apiKey: string, clinicId: string, accountId: string) {
  const remote = await listTemplates(apiKey, accountId);
  const ours = new Set(TEMPLATE_KINDS.map((kind) => TEMPLATES[kind].name));
  await saveTemplateStatuses(admin, clinicId, remote.filter((t) => ours.has(t.name) && t.language));
  return remote;
}

/**
 * Every five minutes (/api/cron/whatsapp/reminders, called by pg_cron):
 * queues the reminders of the visits that start within the hour and sends
 * them, with any reminder of the last hour still pending (a run cut short).
 * Cheap when there is nothing to send: two small queries.
 */
export async function runHourBeforeReminders() {
  const admin = createAdminClient();
  if (!admin || !zernioConfig()) return { ok: false as const, reason: "not_configured" };

  const { data: queued, error } = await admin.rpc("whatsapp_queue_reminders");
  if (error) {
    console.error("whatsapp_queue_reminders failed", error.code, error.message);
    return { ok: false as const, reason: "queue_failed" };
  }
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const { data: pending } = await admin
    .from("whatsapp_messages")
    .select("id")
    .eq("kind", "reminder")
    .eq("status", "pending")
    .gte("created_at", since);
  const report = await deliverMessages([...(queued ?? []), ...(pending ?? []).map((row) => row.id)], admin);
  return { ok: true as const, queued: queued?.length ?? 0, ...report };
}

/**
 * The daily job (/api/cron/whatsapp): refreshes the templates' status, marks
 * sends cut off mid-way, sends any doctors' alert or message left pending
 * from the last day, and forgets old webhook event ids and lab PDF copies.
 * The reminders go out one hour before each visit (runHourBeforeReminders).
 */
export async function runDailyWhatsAppJob() {
  const admin = createAdminClient();
  const config = zernioConfig();
  if (!admin || !config) return { ok: false as const, reason: "not_configured" };

  // Every clinic with a number connected; each has its own templates at Meta.
  const { data: connections } = await admin
    .from("whatsapp_settings")
    .select("clinic_id, zernio_account_id")
    .eq("connected", true)
    .not("zernio_account_id", "is", null);
  if (!connections?.length) return { ok: true as const, reason: "not_connected" };

  for (const connection of connections) {
    try {
      await syncTemplateStatuses(admin, config.apiKey, connection.clinic_id, connection.zernio_account_id!);
    } catch (error) {
      console.error("WhatsApp template sync failed", connection.clinic_id, errorOf(error));
    }
  }

  // A send cut off mid-way (the function was stopped) is not retried blindly: it may have gone out.
  const stuckBefore = new Date(Date.now() - 15 * 60_000).toISOString();
  const interrupted = { status: "failed", failed_at: nowIso(), error_code: "interrupted", error: "El envío se interrumpió; no se sabe si salió." };
  await Promise.all([
    admin.from("whatsapp_messages").update(interrupted).eq("status", "sending").lt("created_at", stuckBefore),
    admin.from("whatsapp_doctor_alerts").update(interrupted).eq("status", "sending").lt("created_at", stuckBefore),
    admin.from("lab_report_deliveries").update(interrupted).eq("channel", "whatsapp").eq("status", "sending").lt("created_at", stuckBefore),
  ]);

  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { data: pending } = await admin.from("whatsapp_messages").select("id").eq("status", "pending").gte("created_at", since);
  const forgetBefore = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
  const [report, alerts] = await Promise.all([
    // A visit already past is skipped (deliverMessages checks the time).
    deliverMessages((pending ?? []).map((row) => row.id), admin),
    // Normally sent seconds after booking; this catches any left in the queue.
    deliverDoctorAlerts(admin),
    admin.from("whatsapp_webhook_events").delete().lt("received_at", forgetBefore),
    deleteOldWhatsAppPdfs(admin).catch((error) => {
      console.error("lab PDF cleanup failed", error instanceof Error ? error.message : error);
    }),
  ]);

  return { ok: true as const, ...report, alerts };
}
