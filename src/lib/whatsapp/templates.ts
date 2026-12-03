// The WhatsApp templates the clinic sends, as they are submitted to Meta for
// review (Zernio's POST /v1/whatsapp/templates takes Meta's component shapes,
// with lowercase types), and the values each message fills in.
//
// All are UTILITY templates: about a visit the patient booked or the results
// they are waiting for, with no promotion, which is what Meta's utility
// category allows. They never carry the patient's cédula (Meta's policy
// forbids sending ID numbers) nor the service or a result, which could say
// more than the patient wants: lab results travel only inside the PDF,
// which is locked. The message says which key opens it ("tu número de
// cédula"), never the key itself.
//
// The doctors' alert is the exception: it goes to the professional who will
// see the patient, so it names the patient and the services booked with them,
// still without the cédula, the phone or the patient's own notes.
//
// Rejected templates can be corrected and resubmitted under the same name.
// For an approved template, use a new name and keep the old one until the
// replacement is approved.

import { AREA_LABEL, formatDay, formatTime, localDay, type ServiceArea } from "@/lib/crm/clinic";
import { ADDRESS_SHORT, LEGAL_NAME } from "@/lib/site-config";

export const TEMPLATE_LANGUAGE = "es";

/** Messages about a visit (rows of whatsapp_messages). */
export type MessageKind = "confirmation" | "reminder";
/** The messages to leads: the welcome when they accept WhatsApp, and a follow-up after the 24-hour window closed. */
export type LeadTemplateKind = "lead_welcome" | "lead_follow_up";
/** Every template the clinic submits: the visit messages, the lab results, the doctors' alert and the leads' messages. */
export type TemplateKind = MessageKind | "lab_results" | "doctor_alert" | LeadTemplateKind;

/** The three buttons of both templates, in order. Meta allows 25 characters each. */
export const REPLY_BUTTONS = [
  { answer: "confirm", text: "Confirmar asistencia" },
  { answer: "reschedule", text: "Reprogramar" },
  { answer: "cancel", text: "Cancelar cita" },
] as const;

export type ReplyAnswer = (typeof REPLY_BUTTONS)[number]["answer"];

const EXAMPLE = ["Ana", "martes, 18 de noviembre", "8:30 a. m.", "José Carlos Morales · Medicina"];

const lines = (...parts: string[]) => parts.join("\n");

type TemplateDefinition = {
  name: string;
  /** Meta's category. Visit, results and alert messages are UTILITY; the leads' messages promote the clinic, so MARKETING. */
  category?: "UTILITY" | "MARKETING";
  label: string;
  /** What it is for, on the WhatsApp page. */
  description: string;
  body: string;
  /** A PDF travels as the message's header (the lab results). */
  document?: boolean;
  /** The confirmation buttons (visit messages). */
  buttons: boolean;
};

export const TEMPLATES: Record<TemplateKind, TemplateDefinition> = {
  confirmation: {
    name: "cita_agendada",
    label: "Confirmación de cita",
    description: "Sale al agendar la cita, en línea o en recepción.",
    buttons: true,
    body: lines(
      `Hola, {{1}}. Tu cita en el ${LEGAL_NAME} quedó agendada:`,
      "",
      "🗓️ {{2}}",
      "🕐 {{3}}",
      "🩺 {{4}}",
      "",
      `📍 ${ADDRESS_SHORT}.`,
      "",
      "¿Nos confirmas que asistirás? Si necesitas otro día u hora, toca Reprogramar.",
    ),
  },
  reminder: {
    name: "recordatorio_cita",
    label: "Recordatorio",
    description: "Sale una hora antes de la cita.",
    buttons: true,
    body: lines(
      `Hola, {{1}}. Te recordamos tu próxima cita en el ${LEGAL_NAME}:`,
      "",
      "🗓️ {{2}}",
      "🕐 {{3}}",
      "🩺 {{4}}",
      "",
      `📍 ${ADDRESS_SHORT}.`,
      "",
      "¿Nos confirmas que asistirás?",
    ),
  },
  // Replaces "resultados_laboratorio" (never approved): the PDF now travels
  // locked, so the message has to say which key opens it.
  lab_results: {
    name: "resultados_laboratorio_clave",
    label: "Resultados de laboratorio",
    description: "Lleva el PDF del informe validado, protegido con una clave que el paciente conoce. Sale al validar el informe, o a mano desde Laboratorio.",
    document: true,
    buttons: false,
    body: lines(
      "Hola, {{1}}. Te enviamos el informe de los análisis de laboratorio que solicitaste, correspondientes a la muestra del {{2}}.",
      "",
      "El informe está adjunto en PDF. Para abrirlo, usa {{3}}.",
      "",
      `El informe fue validado por {{4}}, bioanalista del ${LEGAL_NAME}.`,
    ),
  },
  doctor_alert: {
    name: "nueva_cita_medico",
    label: "Aviso al médico",
    description: "Le llega al médico en cuanto se le agenda una cita, en línea o en recepción.",
    buttons: false,
    body: lines(
      `Tienes una nueva cita agendada en el ${LEGAL_NAME}:`,
      "",
      "👤 Paciente: {{1}}",
      "🗓️ Día: {{2}}",
      "🕐 Hora: {{3}}",
      "🩺 Servicio: {{4}}",
      "",
      "Puedes ver los detalles en la agenda de la plataforma.",
    ),
  },
  lead_welcome: {
    name: "bienvenida_lead",
    category: "MARKETING",
    label: "Bienvenida a un lead",
    description: "Sale cuando alguien que pidió información acepta WhatsApp: desde el formulario de la página o desde su ficha en Leads.",
    buttons: false,
    body: lines(
      `Hola, {{1}}. Gracias por tu interés en el ${LEGAL_NAME}.`,
      "",
      "Recibimos tu solicitud de información sobre {{2}}. Por este chat te ayudamos con precios, horarios y tu cita.",
      "",
      "¿En qué te podemos ayudar?",
    ),
  },
  lead_follow_up: {
    name: "seguimiento_lead",
    category: "MARKETING",
    label: "Seguimiento a un lead",
    description: "Se envía a mano desde la ficha del lead cuando pasaron más de 24 horas desde su último mensaje.",
    buttons: false,
    body: lines(
      `Hola, {{1}}. Te escribimos del ${LEGAL_NAME} para dar seguimiento a tu consulta sobre {{2}}.`,
      "",
      "¿Te gustaría agendar una cita? Responde a este mensaje y con gusto te ayudamos.",
    ),
  },
};

export const TEMPLATE_KINDS = Object.keys(TEMPLATES) as TemplateKind[];

export const templateCategory = (kind: TemplateKind) => TEMPLATES[kind].category ?? "UTILITY";

/** The two quick replies of the leads' messages. A tap opens the 24-hour window for free text. */
export const LEAD_BUTTONS = ["Quiero agendar una cita", "Tengo una pregunta"] as const;
const LEAD_FOOTER = "Responde BAJA si no quieres recibir más mensajes.";
const LEAD_EXAMPLE = ["Ana", "consultas de medicina general"];

/** What a lead asked about, as the message says it: {{2}} of the leads' templates. */
export function leadInterestPhrase(area: ServiceArea | null) {
  return area === "medicina"
    ? "consultas de medicina"
    : area === "odontologia"
      ? "odontología"
      : area === "bioanalisis"
        ? "análisis de laboratorio"
        : "nuestros servicios";
}

/** {{1}} first name, {{2}} what they asked about. */
export const leadTemplateParams = ({ firstName, interest }: { firstName: string; interest: ServiceArea | null }) => [
  clean(firstName.split(" ")[0] || firstName, 40) || "hola",
  clean(leadInterestPhrase(interest), 60),
];

/** A template's text with its parameters filled in, as the chat on the lead's page shows it. */
export const renderTemplate = (kind: TemplateKind, params: string[]) =>
  TEMPLATES[kind].body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? "");

/** Undelivered after 12 hours (the phone was off), a message is dropped instead of arriving late. */
export const TEMPLATE_TTL_SECONDS = 12 * 60 * 60;

/**
 * The components Meta reviews for a template. Zernio validates them before
 * passing them on, and its schema wants the types in lowercase ("body",
 * "quick_reply"), unlike Meta's own API and Zernio's template listing.
 */
export function templateComponents(kind: TemplateKind, { samplePdfUrl }: { samplePdfUrl?: string } = {}) {
  if (kind === "lab_results") {
    return [
      // Zernio downloads the sample (a report of a fictitious patient) and uploads it to Meta for the review.
      { type: "header", format: "document", example: { header_handle: [samplePdfUrl ?? ""] } },
      { type: "body", text: TEMPLATES[kind].body, example: { body_text: [LAB_EXAMPLE] } },
      { type: "footer", text: "Documento correspondiente a tu solicitud de laboratorio." },
    ];
  }
  if (kind === "lead_welcome" || kind === "lead_follow_up") {
    return [
      { type: "body", text: TEMPLATES[kind].body, example: { body_text: [LEAD_EXAMPLE] } },
      { type: "footer", text: LEAD_FOOTER },
      { type: "buttons", buttons: LEAD_BUTTONS.map((text) => ({ type: "quick_reply", text })) },
    ];
  }
  if (kind === "doctor_alert") {
    return [
      { type: "body", text: TEMPLATES[kind].body, example: { body_text: [DOCTOR_EXAMPLE] } },
      // With Coexistence a doctor's reply lands in the front desk's WhatsApp Business app.
      { type: "footer", text: "Si respondes a este chat, le llega a recepción." },
    ];
  }
  return [
    { type: "body", text: TEMPLATES[kind].body, example: { body_text: [EXAMPLE] } },
    { type: "footer", text: "Responde a este chat si tienes alguna pregunta." },
    { type: "buttons", buttons: REPLY_BUTTONS.map((button) => ({ type: "quick_reply", text: button.text })) },
  ];
}

const LAB_EXAMPLE = ["Ana", "martes, 18 de noviembre", "tu número de cédula, solo los números", "el Lcdo. Heriberto M. Arteaga R."];

/**
 * {{1}} first name, {{2}} day of the sample, {{3}} which key opens the PDF
 * ("tu número de cédula, solo los números": never the key itself), {{4}}
 * the bioanalyst who validated the report.
 */
export function labResultsParams({
  firstName,
  sampledDay,
  keyHint,
  signer,
}: {
  firstName: string;
  sampledDay: string;
  keyHint: string;
  signer: string;
}) {
  const name = signer.trim();
  const article = /^(Lcda|Dra)\b/i.test(name) ? "la" : "el";
  return [
    clean(firstName.split(" ")[0] || firstName, 40) || "paciente",
    clean(formatDay(sampledDay, "long")),
    clean(keyHint, 120),
    clean(`${article} ${name}`, 80),
  ];
}

const DOCTOR_EXAMPLE = ["Ana Pérez", "martes, 18 de noviembre", "8:30 a. m.", "Consulta de medicina general"];

/** What the alert to a doctor needs to know about the visit. */
export type DoctorAlertFacts = {
  firstName: string;
  lastName: string;
  startsAt: string;
  /** The doctor's services on the visit, "Consulta general · Ecosonograma". */
  services: string | null;
};

/** {{1}} the patient's name, {{2}} day, {{3}} time, {{4}} the doctor's services on the visit. */
export function doctorAlertParams(visit: DoctorAlertFacts) {
  return [
    clean(`${visit.firstName} ${visit.lastName}`, 60) || "Paciente",
    clean(formatDay(localDay(visit.startsAt), "long")),
    clean(formatTime(visit.startsAt)),
    clean(visit.services || "Consulta", 80),
  ];
}

/** What a message needs to know about the visit. */
export type VisitFacts = {
  firstName: string;
  startsAt: string;
  professional: string | null;
  area: ServiceArea | null;
};

/** Meta refuses parameters with line breaks, tabs or long runs of spaces. */
const clean = (value: string, max = 60) => value.replace(/\s+/g, " ").trim().slice(0, max);

/** {{1}} first name, {{2}} day, {{3}} time, {{4}} who sees the patient (or the area). */
export function templateParams(visit: VisitFacts) {
  const firstName = clean(visit.firstName.split(" ")[0] || visit.firstName, 40) || "paciente";
  const who = [visit.professional, visit.area ? AREA_LABEL[visit.area] : null].filter(Boolean).join(" · ");
  return [
    firstName,
    clean(formatDay(localDay(visit.startsAt), "long")),
    clean(formatTime(visit.startsAt)),
    clean(who || "Centro Médico Integral Santísima Trinidad", 80),
  ];
}

const strip = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const ANSWERS: Record<string, ReplyAnswer> = {
  ...Object.fromEntries(REPLY_BUTTONS.map((button) => [strip(button.text), button.answer])),
  confirmar: "confirm",
  cancelar: "cancel",
};

/** The answer a button tap (or the button's exact words typed back) stands for. */
export const answerFor = (text: string | null | undefined): ReplyAnswer | null => (text ? (ANSWERS[strip(text)] ?? null) : null);
