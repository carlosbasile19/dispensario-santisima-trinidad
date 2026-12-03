"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";

import { isBookingPhone, normalizePhone } from "@/lib/booking/phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendLeadTemplate } from "@/lib/whatsapp/leads";

// The public form /informacion: someone who saw an ad asks for information.
// capture_lead (service role only) creates the lead, or updates the open one
// with the same mobile, and rate-limits by a keyed hash of the IP. When they
// accept WhatsApp, the welcome goes out right after the answer.

export type InfoRequest = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  interest: string;
  message: string;
  consent: boolean;
  campaign: string;
  utmSource: string;
  /** The partner clinic whose form this is (its slug); the main clinic's form sends none. */
  clinic?: string;
  /** A field people never see: bots fill it. */
  website: string;
};

export type InfoResult = { ok: true; whatsapp: boolean } | { ok: false; field?: "name" | "phone" | "email"; message: string };

const field = (value: unknown, max: number) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "");

async function clientHash(secret: string) {
  const h = await headers();
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return ip ? createHmac("sha256", secret).update(`lead:${ip}`).digest("hex") : undefined;
}

export async function requestInformation(request: InfoRequest): Promise<InfoResult> {
  const firstName = field(request?.firstName, 80);
  if (!firstName) return { ok: false, field: "name", message: "Escribe tu nombre." };
  const phone = normalizePhone(field(request?.phone, 30));
  if (!isBookingPhone(phone)) {
    return { ok: false, field: "phone", message: "Escribe un número de celular: 04xx-xxxxxxx, o con el código del país si es del exterior (+…)." };
  }
  const email = field(request?.email, 120).toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, field: "email", message: "Revisa el correo electrónico." };
  const consent = request?.consent === true;

  // A bot filled the hidden field: answer as if it worked, store nothing.
  if (field(request?.website, 200)) return { ok: true, whatsapp: consent };

  const admin = createAdminClient();
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!admin || !secret) return { ok: false, message: "No pudimos enviar tu solicitud. Escríbenos por WhatsApp." };

  const { data, error } = await admin.rpc("capture_lead", {
    first_name: firstName,
    last_name: field(request?.lastName, 80),
    phone,
    email: email || undefined,
    interest: field(request?.interest, 20) || undefined,
    message: typeof request?.message === "string" ? request.message.trim().slice(0, 1000) : undefined,
    campaign_code: field(request?.campaign, 40) || undefined,
    utm_source: field(request?.utmSource, 40) || undefined,
    consent,
    client: await clientHash(secret),
    clinic_slug: field(request?.clinic, 40) || undefined,
  });
  if (error) {
    console.error("capture_lead failed", error.code, error.message);
    return { ok: false, message: "No pudimos enviar tu solicitud. Inténtalo de nuevo en unos segundos." };
  }
  const result = (data ?? {}) as { status?: string; lead?: string; welcome?: boolean };
  switch (result.status) {
    case "created":
    case "updated":
      break;
    case "closed":
      return { ok: false, message: "Este formulario no está recibiendo solicitudes en este momento." };
    case "rate_limited":
      return { ok: false, message: "Hubo demasiados intentos seguidos. Espera unos minutos o escríbenos por WhatsApp." };
    case "invalid_phone":
      return { ok: false, field: "phone", message: "Escribe un número de celular válido." };
    case "invalid_email":
      return { ok: false, field: "email", message: "Revisa el correo electrónico." };
    default:
      return { ok: false, message: "Revisa los datos e inténtalo de nuevo." };
  }

  const lead = result.lead;
  if (result.welcome && lead) {
    after(async () => {
      const sent = await sendLeadTemplate(lead, "lead_welcome", null, admin);
      if (!sent.ok) console.warn("Lead welcome not sent", lead, sent.error);
    });
  }
  return { ok: true, whatsapp: consent };
}
