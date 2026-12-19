import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays, clinicToday } from "@/lib/crm/clinic";
import { formatRate, toRate } from "@/lib/crm/money";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";
import { readBcv, readDolarApiHistory, type OfficialRate } from "./sources";

// Keeps exchange_rates up to date with the BCV, without anyone typing it.
//
// The BCV publishes each afternoon the rate of its next business day (the
// "fecha valor"): Monday's on Friday, and after a holiday the day after it.
// Weekends and holidays have no rate of their own; officially they use the
// rate of the last fecha valor before them. The clinic charges them at the
// highest rate it knows instead: that one, or a later fecha valor the BCV has
// already published when it is higher (on a Saturday, Monday's rate, out
// since Friday afternoon). A business day keeps its own fecha valor: its
// payments are already at that rate, and changing a day's rate recalculates
// every payment of the day.
//
// Each run reads the BCV (or the DolarAPI mirror when the BCV fails) and
// records, through record_official_rate():
//   · the newest fecha valor it finds (often tomorrow's), for that day;
//   · today, and tomorrow when tomorrow is a Saturday or Sunday, with the
//     rate they use.
// The database never replaces a rate a member typed and never lets the
// mirror overwrite the BCV's own figure. Runs are idempotent.

export type SyncReport = {
  ok: boolean;
  today: string;
  /** The newest fecha valor found and where it came from. */
  published: { day: string; rate: string; source: OfficialRate["source"] } | null;
  recorded: { day: string; rate: string; source: OfficialRate["source"]; fechaValor: string; result: string }[];
  errors: string[];
};

/** Days a fecha valor can be carried over (long holidays, Christmas). */
const MAX_CARRY_DAYS = 10;
/** A day-to-day change above this is held back as a likely misread. */
const MAX_DAILY_CHANGE = 0.35;

const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
const asNumber = (rate: bigint) => Number(rate) / 1e8;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a run reads from and writes to. The defaults are the real ones; tests pass their own. */
type SyncDeps = {
  client?: SupabaseClient<Database> | null;
  today?: string;
  signal?: AbortSignal;
  bcv?: (signal?: AbortSignal) => Promise<OfficialRate>;
  history?: (signal?: AbortSignal) => Promise<OfficialRate[]>;
};

export async function syncBcvRates(deps: SyncDeps = {}): Promise<SyncReport> {
  const signal = deps.signal ?? AbortSignal.timeout(45_000);
  const today = deps.today ?? (await clinicToday());
  const report: SyncReport = { ok: false, today, published: null, recorded: [], errors: [] };
  const admin = deps.client === undefined ? createAdminClient() : deps.client;
  if (!admin) {
    report.errors.push("SUPABASE_SECRET_KEY is not set on the server.");
    return report;
  }

  // Fecha valor → official rate, from what is stored and what is read now.
  // Every clinic holds the same official rates (record_official_rate writes
  // them all): the main clinic's rows are the ones read back.
  const known = new Map<string, OfficialRate>();
  const { data: main } = await admin.from("clinics").select("id").eq("is_primary", true).abortSignal(signal).maybeSingle();
  const { data: stored, error: readError } = await admin
    .from("exchange_rates")
    .select("rate_date, bs_per_usd, source, fecha_valor")
    .eq("clinic_id", main?.id ?? "00000000-0000-0000-0000-000000000000")
    .gte("rate_date", addDays(today, -MAX_CARRY_DAYS - 5))
    .abortSignal(signal);
  if (readError) {
    report.errors.push(`Could not read stored rates: ${readError.message}`);
    return report;
  }
  for (const row of stored ?? []) {
    if (row.source !== "manual" && row.fecha_valor === row.rate_date) {
      known.set(row.rate_date, { day: row.rate_date, rate: toRate(row.bs_per_usd), source: row.source as OfficialRate["source"] });
    }
  }

  let published: OfficialRate | null = null;
  try {
    published = await (deps.bcv ?? readBcv)(signal);
    known.set(published.day, published);
  } catch (error) {
    report.errors.push(`BCV: ${message(error)}`);
  }

  const targets = [today];
  const tomorrow = addDays(today, 1);
  if (isWeekend(tomorrow)) targets.push(tomorrow);

  /** The official rate of a day: the latest fecha valor on or before it. */
  const rateFor = (day: string) => {
    let best: OfficialRate | null = null;
    for (const official of known.values()) {
      if (official.day <= day && official.day >= addDays(day, -MAX_CARRY_DAYS) && (!best || official.day > best.day)) best = official;
    }
    return best;
  };

  /**
   * The rate the clinic uses on a day. A day without its own fecha valor
   * takes the highest of the one it carries and any later one already
   * published; on a tie, the one it carries.
   */
  const rateToUse = (day: string) => {
    const carried = rateFor(day);
    if (!carried || carried.day === day) return carried;
    let best = carried;
    for (const official of known.values()) {
      if (official.day > day && official.day <= addDays(day, MAX_CARRY_DAYS) && official.rate > best.rate) best = official;
    }
    return best;
  };

  // The mirror fills in when the BCV failed, or when a day needs an older
  // fecha valor that was never stored (the job did not run that day).
  if (!signal.aborted && (!published || targets.some((day) => !rateFor(day)))) {
    try {
      const history = await (deps.history ?? readDolarApiHistory)(signal);
      for (const official of history) {
        if (official.day >= addDays(today, -MAX_CARRY_DAYS - 5) && !known.has(official.day)) known.set(official.day, official);
      }
      if (!published) published = history.at(-1) ?? null;
    } catch (error) {
      report.errors.push(`DolarAPI: ${message(error)}`);
    }
  }

  if (!published || signal.aborted) return report;
  report.published = { day: published.day, rate: formatRate(published.rate), source: published.source };

  // Guard against a misread page: compare with the fecha valor before it.
  const previous = rateFor(addDays(published.day, -1));
  if (previous) {
    const change = Math.abs(asNumber(published.rate) / asNumber(previous.rate) - 1);
    if (change > MAX_DAILY_CHANGE) {
      report.errors.push(
        `The rate read (${formatRate(published.rate)}) differs ${Math.round(change * 100)}% from the one before (${formatRate(previous.rate)}); not recorded, check it by hand.`,
      );
      return report;
    }
  }

  const plan = new Map<string, OfficialRate>([[published.day, published]]);
  for (const day of targets) {
    const official = rateToUse(day);
    if (official) plan.set(day, official);
    else report.errors.push(`No official rate found for ${day}.`);
  }

  for (const [day, official] of [...plan].sort(([a], [b]) => a.localeCompare(b))) {
    if (signal.aborted) break;
    const { data, error } = await admin.rpc("record_official_rate", {
      rate_day: day,
      bs_per_usd: asNumber(official.rate),
      rate_source: official.source,
      valid_since: official.day,
    }).abortSignal(signal);
    if (error) report.errors.push(`Could not record ${day}: ${error.message}`);
    else report.recorded.push({ day, rate: formatRate(official.rate), source: official.source, fechaValor: official.day, result: data });
  }

  report.ok = report.recorded.some((r) => r.day === today);
  return report;
}

let lastOnDemand = 0;
let onDemand: Promise<boolean> | null = null;

/**
 * Runs the sync when a page needs today's rate and it is missing, at most
 * once every few minutes per server, and gives up after a few seconds so a
 * slow BCV never holds the page. Answers whether today's rate was recorded.
 */
export async function syncTodayOnDemand() {
  if (onDemand) return onDemand;
  if (!process.env.SUPABASE_SECRET_KEY || Date.now() - lastOnDemand < 3 * 60_000) return false;
  lastOnDemand = Date.now();
  onDemand = syncBcvRates({ signal: AbortSignal.timeout(9_000) })
    .then((report) => report.ok, () => false)
    .finally(() => { onDemand = null; });
  return onDemand;
}
