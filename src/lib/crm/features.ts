// The features a clinic can have switched on or off, set by the platform
// administrators (Plataforma → the clinic → Funciones). The sidebar, the
// guard of every feature's pages and the switches themselves read from here.
// The database holds the same list (clinics.features) and answers nothing
// from a feature's tables while it is off.

import type { IconName } from "@/components/crm/icons";

export const FEATURES = ["booking", "lab", "lab_dictation", "accounting", "leads", "campaigns", "whatsapp"] as const;
export type Feature = (typeof FEATURES)[number];

export const isFeature = (value: unknown): value is Feature =>
  typeof value === "string" && (FEATURES as readonly string[]).includes(value);

export const FEATURE_INFO: Record<
  Feature,
  { label: string; description: string; icon: IconName; group: string; /** Only works with this one on. */ requires?: Feature }
> = {
  booking: {
    label: "Calendarios y reserva en línea",
    description: "El calendario de cada médico, sus horarios y la página pública donde los pacientes agendan solos.",
    icon: "slots",
    group: "Clínica",
  },
  lab: {
    label: "Laboratorio",
    description: "Informes de resultados de bioanálisis: carga, validación, PDF y entrega al paciente.",
    icon: "flask",
    group: "Clínica",
  },
  lab_dictation: {
    label: "Dictado de resultados con IA",
    description: "El bioanalista dicta los resultados y la plataforma los ordena en el informe.",
    icon: "mic",
    group: "Clínica",
    requires: "lab",
  },
  leads: {
    label: "Leads",
    description: "El embudo de personas interesadas, el formulario público y su conversación de WhatsApp.",
    icon: "funnel",
    group: "Crecimiento",
  },
  campaigns: {
    label: "Campañas",
    description: "Los anuncios, lo que cuestan y cuántos leads y pacientes trajo cada uno.",
    icon: "megaphone",
    group: "Crecimiento",
    requires: "leads",
  },
  accounting: {
    label: "Gastos y reportes",
    description: "Gastos, proveedores y los reportes de ingresos. Los cobros y las tarifas están siempre disponibles.",
    icon: "ledger",
    group: "Administración",
  },
  whatsapp: {
    label: "WhatsApp",
    description: "Confirmaciones, recordatorios, avisos a los médicos y resultados desde el número de la clínica.",
    icon: "chat",
    group: "Administración",
  },
};

/** What every clinic has, whatever its switches say. */
export const CORE_MODULES: { label: string; icon: IconName }[] = [
  { label: "Agenda", icon: "calendar" },
  { label: "Pacientes", icon: "patients" },
  { label: "Cobros y tarifas", icon: "cash" },
  { label: "Miembros y permisos", icon: "team" },
];

/** The switches in the order they are shown, by group. */
export const FEATURE_GROUPS = ["Clínica", "Crecimiento", "Administración"].map((group) => ({
  group,
  features: FEATURES.filter((feature) => FEATURE_INFO[feature].group === group),
}));

/**
 * A list as the database may hold it: known features only, and none whose
 * requirement is off (dictation without the laboratory, campaigns without leads).
 */
export function cleanFeatures(values: Iterable<unknown>): Feature[] {
  const chosen = new Set([...values].filter(isFeature));
  return FEATURES.filter((feature) => {
    const requires = FEATURE_INFO[feature].requires;
    return chosen.has(feature) && (!requires || chosen.has(requires));
  });
}

/**
 * Features that only the main clinic can have for now, and why. They carry
 * the main clinic's identity in a way a second clinic cannot share yet:
 * lab reports print its letterhead, and WhatsApp runs on one Zernio profile,
 * which holds a single number. The platform keeps their switches off for
 * partner clinics until each can bring its own.
 */
export const MAIN_CLINIC_ONLY: Partial<Record<Feature, string>> = {
  lab: "Por ahora solo en la clínica principal: los informes se imprimen con su membrete y su firma.",
  lab_dictation: "Por ahora solo en la clínica principal, junto con el laboratorio.",
  whatsapp: "Por ahora solo en la clínica principal: cada clínica necesita su propio perfil de Zernio para conectar su número.",
};

/** The features a clinic may have on: all of them for the main clinic. */
export const allowedFeatures = (isPrimary: boolean): Feature[] =>
  FEATURES.filter((feature) => isPrimary || !(feature in MAIN_CLINIC_ONLY));

/** Whether a clinic can connect and use a WhatsApp number today. */
export const canUseWhatsApp = (clinic: { isPrimary: boolean; features: readonly Feature[] }) =>
  clinic.isPrimary && clinic.features.includes("whatsapp");
