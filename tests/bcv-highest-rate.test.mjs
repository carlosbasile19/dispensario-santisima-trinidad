import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// The BCV job on an isolated Postgres with every migration (minus the two
// that need Supabase's storage and pg_cron): a weekend or holiday is charged
// at the highest rate known for it, a business day keeps its own. The BCV
// and its mirror are stand-ins; no production connection or real records.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "test";
const { syncBcvRates } = await import("../src/lib/bcv/sync.ts");
const { toRate } = await import("../src/lib/crm/money.ts");

const db = new PGlite({ extensions: { unaccent } });
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

const fails = (sql, pattern) => assert.rejects(db.query(sql), pattern);

/** The few supabase-js calls the job makes, answered by PGlite. */
function client() {
  const from = (table) => {
    const filters = [];
    const run = () => {
      const where = filters.map(([column, op], i) => `${column} ${op} $${i + 1}`).join(" and ");
      const columns =
        table === "clinics"
          ? "id"
          : "rate_date::text as rate_date, bs_per_usd::float8 as bs_per_usd, source, fecha_valor::text as fecha_valor";
      return all(`select ${columns} from public.${table}${where ? ` where ${where}` : ""}`, filters.map((f) => f[2]));
    };
    const query = {
      select: () => query,
      eq: (column, value) => (filters.push([column, "=", value]), query),
      gte: (column, value) => (filters.push([column, ">=", value]), query),
      abortSignal: () => query,
      maybeSingle: async () => ({ data: (await run())[0] ?? null, error: null }),
      then: (resolve, reject) => run().then((data) => ({ data, error: null })).then(resolve, reject),
    };
    return query;
  };
  const rpc = (name, args) => ({
    abortSignal: () =>
      one(`select public.${name}($1::date, $2::numeric, $3::text, $4::date) as r`, [
        args.rate_day,
        args.bs_per_usd,
        args.rate_source,
        args.valid_since,
      ]).then(
        (row) => ({ data: row.r, error: null }),
        (error) => ({ data: null, error: { message: error.message } }),
      ),
  });
  return { from, rpc };
}

const bcv = (day, rate) => async () => ({ day, rate: toRate(rate), source: "bcv" });
const down = async () => {
  throw new Error("unreachable");
};
const run = (today, deps) => syncBcvRates({ client: client(), today, signal: new AbortController().signal, ...deps });

/** An official rate recorded as the job did before this change. */
const seed = (day, rate, fechaValor = day) =>
  db.query("select public.record_official_rate($1::date, $2, 'bcv', $3::date)", [day, rate, fechaValor]);

async function rates() {
  const rows = await all(
    `select rate_date::text as day, bs_per_usd::float8 as rate, fecha_valor::text as fv
     from public.exchange_rates where clinic_id = (select id from public.clinics where is_primary) order by rate_date`,
  );
  return Object.fromEntries(rows.map((r) => [r.day, `${r.rate} @ ${r.fv}`]));
}

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema extensions;
    create extension unaccent with schema extensions;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, aud text, role text);
    create function auth.uid() returns uuid language sql stable as
      $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    grant usage on schema public, auth, extensions to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql") && !SKIP.some((name) => f.includes(name))).sort();
  assert.ok(files.some((f) => f.includes("bcv_highest_rate")), "the migration is there");
  for (const file of files) await db.exec(await readFile(new URL(file, dir), "utf8"));
});

after(() => db.close());

beforeEach(async () => {
  await db.exec("delete from public.exchange_rates");
  // Thursday 17 and Friday 18 Dec 2026, each with its own fecha valor.
  await seed("2026-12-17", 939.9151);
  await seed("2026-12-18", 940.7704);
});

test("Friday evening: the weekend takes Monday's higher rate, Friday keeps its own", async () => {
  const report = await run("2026-12-18", { bcv: bcv("2026-12-21", 947.4028) });
  assert.equal(report.ok, true, report.errors.join("; "));
  assert.deepEqual(await rates(), {
    "2026-12-17": "939.9151 @ 2026-12-17",
    "2026-12-18": "940.7704 @ 2026-12-18",
    "2026-12-19": "947.4028 @ 2026-12-21",
    "2026-12-21": "947.4028 @ 2026-12-21",
  });

  const saturday = await run("2026-12-19", { bcv: bcv("2026-12-21", 947.4028) });
  assert.equal(saturday.ok, true, saturday.errors.join("; "));
  assert.equal((await rates())["2026-12-20"], "947.4028 @ 2026-12-21", "Sunday too");
});

test("a weekend already carrying Friday's rate moves up to Monday's", async () => {
  // What production held on Saturday 19 Dec before this change.
  await seed("2026-12-19", 940.7704, "2026-12-18");
  await seed("2026-12-20", 940.7704, "2026-12-18");
  await seed("2026-12-21", 947.4028);

  const report = await run("2026-12-19", { bcv: bcv("2026-12-21", 947.4028) });
  assert.equal(report.ok, true, report.errors.join("; "));
  const today = report.recorded.find((r) => r.day === "2026-12-19");
  assert.deepEqual([today.result, today.rate, today.fechaValor], ["updated", "947,40", "2026-12-21"]);
  const after = await rates();
  assert.equal(after["2026-12-19"], "947.4028 @ 2026-12-21");
  assert.equal(after["2026-12-20"], "947.4028 @ 2026-12-21");
});

test("when Monday's rate is lower, the weekend keeps Friday's", async () => {
  await run("2026-12-18", { bcv: bcv("2026-12-21", 935.5) });
  const after = await rates();
  assert.equal(after["2026-12-19"], "940.7704 @ 2026-12-18");
  assert.equal(after["2026-12-21"], "935.5 @ 2026-12-21");
});

test("with the BCV down, the mirror's history gives the same answer", async () => {
  const history = async () => [
    { day: "2026-12-17", rate: toRate(939.9151), source: "dolarapi" },
    { day: "2026-12-18", rate: toRate(940.7704), source: "dolarapi" },
    { day: "2026-12-21", rate: toRate(947.4028), source: "dolarapi" },
  ];
  const report = await run("2026-12-19", { bcv: down, history });
  assert.equal(report.ok, true, report.errors.join("; "));
  assert.equal((await rates())["2026-12-19"], "947.4028 @ 2026-12-21");
});

test("a rate typed by hand is never replaced", async () => {
  await db.query("insert into public.exchange_rates (clinic_id, rate_date, bs_per_usd, source) select id, '2026-12-19', 950, 'manual' from public.clinics");
  const report = await run("2026-12-19", { bcv: bcv("2026-12-21", 947.4028) });
  assert.equal(report.recorded.find((r) => r.day === "2026-12-19").result, "kept_manual");
  assert.equal((await rates())["2026-12-19"], "950 @ null");
});

test("a fecha valor more than 10 days after the day is refused", async () => {
  await fails("select public.record_official_rate('2026-12-01', 900, 'bcv', '2026-12-12')", /at most 10 days after/);
  await fails(
    "insert into public.exchange_rates (clinic_id, rate_date, bs_per_usd, source, fecha_valor) select id, '2026-12-01', 900, 'bcv', '2026-12-12' from public.clinics",
    /exchange_rates_fecha_valor_near/,
  );
});
