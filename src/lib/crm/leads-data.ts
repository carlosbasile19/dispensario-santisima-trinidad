import "server-only";

import { getViewer } from "./viewer";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";
import type { LeadSource, LeadStage } from "./leads";

// Reads of the leads CRM. RLS limits leads to the front desk and
// administrators, and campaign spend to administrators.

export type LeadCard = Pick<
  Tables<"leads">,
  | "id"
  | "first_name"
  | "last_name"
  | "phone_e164"
  | "interest"
  | "source"
  | "stage"
  | "follow_up_on"
  | "whatsapp_consent"
  | "last_inbound_at"
  | "last_activity_at"
  | "created_at"
  | "converted_at"
  | "patient_id"
> & { campaign: { id: string; name: string } | null; owner: { id: string; full_name: string | null } | null };

const CARD = `id, first_name, last_name, phone_e164, interest, source, stage, follow_up_on, whatsapp_consent,
  last_inbound_at, last_activity_at, created_at, converted_at, patient_id,
  campaign:ad_campaigns(id, name), owner:profiles!leads_owner_id_fkey(id, full_name)`;

export type LeadFilters = { q: string; source: LeadSource | ""; campaign: string; stage: LeadStage | "" };

/**
 * The leads for the board and the list: every open one, and those won or
 * lost in the last 30 days. Narrowed by search, source, campaign and stage.
 */
export async function listLeads(filters: LeadFilters, { limit = 400 }: { limit?: number } = {}) {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
  let query = supabase
    .from("leads")
    .select(CARD)
    .or(`stage.in.(new,contacted,qualified,booked),last_activity_at.gte."${since}"`)
    .order("last_activity_at", { ascending: false })
    .limit(limit);
  if (filters.source) query = query.eq("source", filters.source);
  if (filters.campaign) query = query.eq("campaign_id", filters.campaign);
  if (filters.stage) query = query.eq("stage", filters.stage);
  const q = filters.q.replace(/[%,()*\\"]/g, " ").trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    const parts = [`first_name.ilike.*${q}*`, `last_name.ilike.*${q}*`, `email.ilike.*${q}*`];
    if (digits.length >= 4) parts.push(`phone_e164.like.*${digits.replace(/^0/, "")}*`);
    query = query.or(parts.join(","));
  }
  const { data, error } = await query;
  if (error) throw new Error("No se pudieron cargar los leads.");
  return (data ?? []) as unknown as LeadCard[];
}

/** The figures over the board. */
export async function leadSummary(today: string) {
  const supabase = await createClient();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
  const count = { count: "exact" as const, head: true };
  const [week, waiting, followUps, monthLeads, monthWon] = await Promise.all([
    supabase.from("leads").select("id", count).gte("created_at", weekAgo),
    supabase.from("leads").select("id", count).eq("stage", "new"),
    supabase.from("leads").select("id", count).in("stage", ["new", "contacted", "qualified", "booked"]).lte("follow_up_on", today),
    supabase.from("leads").select("id", count).gte("created_at", monthAgo),
    supabase.from("leads").select("id", count).gte("created_at", monthAgo).not("patient_id", "is", null),
  ]);
  return {
    week: week.count ?? 0,
    waiting: waiting.count ?? 0,
    followUps: followUps.count ?? 0,
    monthLeads: monthLeads.count ?? 0,
    monthWon: monthWon.count ?? 0,
  };
}

/** Campaign names for the pickers (front desk and administrators). */
export async function campaignOptions() {
  const supabase = await createClient();
  const { data } = await supabase.from("ad_campaigns").select("id, name, channel, status").order("starts_on", { ascending: false }).limit(200);
  return data ?? [];
}

/**
 * Front desk and administrators of the clinic: who can own a lead. Named by
 * clinic because a platform administrator may read every clinic's accounts.
 */
export async function leadOwners() {
  const viewer = await getViewer();
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, email, avatar_url")
    .eq("clinic_id", viewer.clinic.id)
    .in("role", ["staff", "admin"])
    .order("full_name");
  return (data ?? []).map((p) => ({ id: p.id, name: p.full_name?.trim() || p.email || "Miembro", avatarUrl: p.avatar_url }));
}

export type LeadRecord = Tables<"leads"> & {
  campaign: { id: string; name: string; channel: string } | null;
  owner: { id: string; full_name: string | null } | null;
  patient: { id: string; first_name: string; last_name: string } | null;
};

export async function getLead(id: string) {
  const supabase = await createClient();
  const [{ data: lead, error }, { data: messages }, { data: activities }] = await Promise.all([
    supabase
      .from("leads")
      .select(
        "*, campaign:ad_campaigns(id, name, channel), owner:profiles!leads_owner_id_fkey(id, full_name), patient:patients(id, first_name, last_name)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("lead_messages")
      .select("id, direction, body, template_name, status, error, created_at, sent_by, sender:profiles!lead_messages_sent_by_fkey(full_name)")
      .eq("lead_id", id)
      .order("created_at", { ascending: true })
      .limit(300),
    supabase
      .from("lead_activities")
      .select("id, kind, body, from_stage, to_stage, created_at, author:profiles!lead_activities_author_id_fkey(full_name)")
      .eq("lead_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (error) throw new Error("No se pudo cargar el lead.");
  if (!lead) return null;
  return {
    lead: lead as unknown as LeadRecord,
    messages: (messages ?? []) as unknown as LeadMessage[],
    activities: (activities ?? []) as unknown as LeadActivity[],
  };
}

export type LeadMessage = Pick<Tables<"lead_messages">, "id" | "direction" | "body" | "template_name" | "status" | "error" | "created_at" | "sent_by"> & {
  sender: { full_name: string | null } | null;
};

export type LeadActivity = Pick<Tables<"lead_activities">, "id" | "kind" | "body" | "from_stage" | "to_stage" | "created_at"> & {
  author: { full_name: string | null } | null;
};

/** A patient already registered with the lead's mobile: the lead is linked to them instead of registering a new one. */
export async function patientWithPhone(phoneE164: string | null) {
  if (!phoneE164) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("patients").select("id, first_name, last_name").eq("phone_e164", phoneE164).limit(1).maybeSingle();
  return data;
}

/** The lead a patient came from, for the patient's page. */
export async function leadOfPatient(patientId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("leads")
    .select("id, source, converted_at, campaign:ad_campaigns(name)")
    .eq("patient_id", patientId)
    .order("converted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as unknown as { id: string; source: LeadSource; converted_at: string | null; campaign: { name: string } | null } | null;
}
