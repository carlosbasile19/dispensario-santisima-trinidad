// Vocabulary of the leads CRM and the ad campaigns, shared by server and
// client code. The values match the check constraints of the leads_crm
// migration.

import type { IconName } from "@/components/crm/icons";

type Tone = "neutral" | "navy" | "teal" | "solid" | "coral" | "outline";

export const LEAD_STAGES = ["new", "contacted", "qualified", "booked", "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const isLeadStage = (value: unknown): value is LeadStage =>
  typeof value === "string" && (LEAD_STAGES as readonly string[]).includes(value);

/** The pipeline. "won" is reached by converting the lead into a patient, never by moving it. */
export const STAGE_INFO: Record<LeadStage, { label: string; hint: string; tone: Tone; dot: string }> = {
  new: { label: "Nuevo", hint: "Llegó y nadie le ha escrito", tone: "navy", dot: "bg-navy" },
  contacted: { label: "Contactado", hint: "Ya le escribimos o llamamos", tone: "neutral", dot: "bg-stone" },
  qualified: { label: "Interesado", hint: "Quiere atenderse, falta la cita", tone: "teal", dot: "bg-teal" },
  booked: { label: "Cita agendada", hint: "Tiene una cita en la agenda", tone: "teal", dot: "bg-mint" },
  won: { label: "Paciente", hint: "Se registró como paciente", tone: "solid", dot: "bg-[#135c62]" },
  lost: { label: "Perdido", hint: "No siguió adelante", tone: "outline", dot: "bg-coral" },
};

/** Stages a member can move a lead to by hand. */
export const MOVABLE_STAGES: readonly LeadStage[] = ["new", "contacted", "qualified", "booked", "lost"];
/** The open part of the pipeline. */
export const OPEN_STAGES: readonly LeadStage[] = ["new", "contacted", "qualified", "booked"];

export const LEAD_SOURCES = ["instagram", "facebook", "google", "tiktok", "whatsapp", "referral", "web", "walk_in", "phone", "other"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const isLeadSource = (value: unknown): value is LeadSource =>
  typeof value === "string" && (LEAD_SOURCES as readonly string[]).includes(value);

export const SOURCE_INFO: Record<LeadSource, { label: string; icon: IconName; chip: string }> = {
  instagram: { label: "Instagram", icon: "camera", chip: "bg-[#fbe7f1] text-[#9b2c63]" },
  facebook: { label: "Facebook", icon: "megaphone", chip: "bg-[#e5edfb] text-[#2b4f9e]" },
  google: { label: "Google", icon: "search", chip: "bg-[#fdf0d9] text-[#8a5a0b]" },
  tiktok: { label: "TikTok", icon: "play", chip: "bg-[#e9e7f6] text-[#3f3685]" },
  whatsapp: { label: "WhatsApp", icon: "chat", chip: "bg-mint/30 text-[#135c62]" },
  referral: { label: "Referido", icon: "patients", chip: "bg-[#efe6dc] text-[#7a4f22]" },
  web: { label: "Página web", icon: "globe", chip: "bg-frost text-navy" },
  walk_in: { label: "Vino al centro", icon: "building", chip: "bg-sand text-ink" },
  phone: { label: "Llamada", icon: "phone", chip: "bg-sand text-ink" },
  other: { label: "Otro", icon: "tag", chip: "bg-sand text-ink" },
};

/** Where an ad runs: the sources that are ad channels. */
export const CAMPAIGN_CHANNELS = ["instagram", "facebook", "google", "tiktok", "whatsapp", "referral", "web", "other"] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];
export const isCampaignChannel = (value: unknown): value is CampaignChannel =>
  typeof value === "string" && (CAMPAIGN_CHANNELS as readonly string[]).includes(value);

export const CAMPAIGN_STATUSES = ["active", "paused", "ended"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const isCampaignStatus = (value: unknown): value is CampaignStatus =>
  typeof value === "string" && (CAMPAIGN_STATUSES as readonly string[]).includes(value);
export const CAMPAIGN_STATUS_INFO: Record<CampaignStatus, { label: string; tone: Tone }> = {
  active: { label: "Activa", tone: "teal" },
  paused: { label: "En pausa", tone: "neutral" },
  ended: { label: "Terminada", tone: "outline" },
};

/** "Ecografía noviembre 2026" → "ecografia-noviembre-2026": the ?c= of the form link. */
export function campaignCode(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}
export const isCampaignCode = (value: string) => /^[a-z0-9][a-z0-9-]{1,39}$/.test(value);

/** The 24 hours after a lead's last message, in which WhatsApp allows free text. */
export const WINDOW_MS = 24 * 60 * 60_000;
export const windowOpen = (lastInboundAt: string | null, now = Date.now()) =>
  lastInboundAt !== null && now - Date.parse(lastInboundAt) < WINDOW_MS;

/** "hace 5 min", "hace 3 h", "hace 2 d". */
export function ago(timestamp: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(timestamp)) / 60_000));
  if (minutes < 1) return "ahora";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 45) return `hace ${days} d`;
  return `hace ${Math.round(days / 30)} meses`;
}

export const leadName = (lead: { first_name: string; last_name: string | null }) =>
  `${lead.first_name} ${lead.last_name ?? ""}`.trim();

/** Percent with no decimals, "—" when there is nothing to divide. */
export const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : "—");
