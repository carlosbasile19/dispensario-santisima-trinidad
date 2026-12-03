import "server-only";

import { addDays } from "./clinic";
import { createClient } from "@/lib/supabase/server";
import type { CampaignChannel, CampaignStatus, LeadSource } from "./leads";

// The campaign report (administrators): campaign_report in the leads_crm
// migration does the counting; this reads its JSON.

export type CampaignRow = {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  code: string;
  area: string | null;
  budget_usd: number | null;
  starts_on: string;
  ends_on: string | null;
  spend_usd: number;
  leads: number;
  booked: number;
  patients: number;
  revenue_usd: number;
};

export type SourceRow = { source: LeadSource; leads: number; booked: number; patients: number; revenue_usd: number };

export type CampaignReport = {
  campaigns: CampaignRow[];
  sources: SourceRow[];
  totals: { spend_usd: number; leads: number; booked: number; patients: number; revenue_usd: number; campaign_leads: number };
};

const num = (value: unknown) => (typeof value === "number" ? value : Number(value ?? 0) || 0);

export async function campaignReport(from: string, to: string): Promise<CampaignReport> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("campaign_report", { from_day: from, to_day: to });
  if (error) throw new Error("No se pudo calcular el reporte de campañas.");
  const raw = (data ?? {}) as Record<string, unknown>;
  const campaigns = ((raw.campaigns as Record<string, unknown>[]) ?? []).map((c) => ({
    ...(c as unknown as CampaignRow),
    budget_usd: c.budget_usd === null || c.budget_usd === undefined ? null : num(c.budget_usd),
    spend_usd: num(c.spend_usd),
    leads: num(c.leads),
    booked: num(c.booked),
    patients: num(c.patients),
    revenue_usd: num(c.revenue_usd),
  }));
  const sources = ((raw.sources as Record<string, unknown>[]) ?? []).map((s) => ({
    source: s.source as LeadSource,
    leads: num(s.leads),
    booked: num(s.booked),
    patients: num(s.patients),
    revenue_usd: num(s.revenue_usd),
  }));
  const t = (raw.totals ?? {}) as Record<string, unknown>;
  return {
    campaigns,
    sources,
    totals: {
      spend_usd: num(t.spend_usd),
      leads: num(t.leads),
      booked: num(t.booked),
      patients: num(t.patients),
      revenue_usd: num(t.revenue_usd),
      campaign_leads: num(t.campaign_leads),
    },
  };
}

export const PERIODS = {
  "30": { label: "Últimos 30 días", days: 30 },
  "90": { label: "Últimos 90 días", days: 90 },
  "365": { label: "Últimos 12 meses", days: 365 },
} as const;
export type PeriodKey = keyof typeof PERIODS;
export const isPeriodKey = (value: string): value is PeriodKey => value in PERIODS;

export const periodRange = (key: PeriodKey, today: string) => ({ from: addDays(today, -(PERIODS[key].days - 1)), to: today });

/** Spend ÷ count, "—" with nothing to divide. */
export const costPer = (spend: number, count: number) => (count > 0 ? spend / count : null);
