import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// Leads on an isolated Postgres with every migration
// (minus the two that need Supabase's storage and pg_cron). No production
// connection or real records are used.
const db = new PGlite({ extensions: { unaccent } });
const id = (n) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(1);
const STAFF = id(2);
const DOCTOR = id(3);
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

/** A statement that must fail, inside a savepoint so the transaction goes on. */
async function fails(sql, params, pattern) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(sql, params), pattern);
  await db.exec("rollback to savepoint expected_failure");
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];

/**
 * Seeds rows the way a member of the clinic would leave them: with the
 * administrator's session, so clinic_id defaults to their clinic. (The
 * service role has no clinic of its own and must name one.)
 */
async function seed(sql) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: ADMIN })]);
  try {
    await db.exec(sql);
  } finally {
    await db.query("select set_config('request.jwt.claims', '', false)");
  }
}

/** Runs `fn` as a signed-in member inside a transaction that is rolled back. */
async function as(user, fn) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user })]);
    await db.exec("set local role authenticated");
    return await fn();
  } finally {
    await db.exec("rollback");
  }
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
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (SKIP.some((name) => file.includes(name))) continue;
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'a@test'), ('${STAFF}', 's@test'), ('${DOCTOR}', 'd@test');
    update public.profiles set clinic_id = (select id from public.clinics where is_primary);
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.profiles set role = 'staff' where id = '${STAFF}';
    update public.profiles set role = 'doctor' where id = '${DOCTOR}';
    update public.whatsapp_settings set connected = true, zernio_account_id = 'acc';
  `);
  await seed(`
    insert into public.ad_campaigns (id, name, channel, code, starts_on) values ('${id(50)}', 'Ecografía noviembre', 'instagram', 'eco-nov', '2026-11-01');
  `);
  const profiles = await one("select count(*)::int as n from public.profiles where role is not null");
  assert.equal(profiles.n, 3, "the auth trigger creates the profiles");
});

after(() => db.close());

test("the public form creates a lead credited to the campaign, and the same mobile updates it", async () => {
  const first = await one(
    "select public.capture_lead('Ana', 'Pérez', '0414-1234567', null, 'medicina', 'Quiero una consulta', 'eco-nov', null, true, 'c1') as r",
  );
  assert.equal(first.r.status, "created");
  assert.equal(first.r.welcome, true);
  const lead = await one("select * from public.leads where id = $1", [first.r.lead]);
  assert.equal(lead.phone_e164, "+584141234567");
  assert.equal(lead.source, "instagram");
  assert.equal(lead.campaign_id, id(50));
  assert.equal(lead.whatsapp_consent, true);
  assert.ok(lead.whatsapp_consent_at);

  const again = await one(
    "select public.capture_lead('Ana', null, '+58 414 123 4567', 'ana@test.com', 'odontologia', null, null, 'ig', false, 'c1') as r",
  );
  assert.equal(again.r.status, "updated");
  assert.equal(again.r.lead, first.r.lead);
  const updated = await one("select interest, email, whatsapp_consent from public.leads where id = $1", [first.r.lead]);
  assert.deepEqual(updated, { interest: "odontologia", email: "ana@test.com", whatsapp_consent: true });

  const kinds = await db.query("select kind from public.lead_activities where lead_id = $1 order by created_at, kind", [first.r.lead]);
  assert.deepEqual(kinds.rows.map((r) => r.kind).sort(), ["created", "form", "form"]);
});

test("the public form refuses landlines, a bad email, and too many tries", async () => {
  assert.equal((await one("select public.capture_lead('X', null, '0285-6321234', null, null, null, null, null, false, 'c2') as r")).r.status, "invalid_phone");
  assert.equal((await one("select public.capture_lead('X', null, '0412-7654321', 'nope', null, null, null, null, false, 'c2') as r")).r.status, "invalid_email");
  for (let i = 0; i < 3; i++) await one("select public.capture_lead('', null, '', null, null, null, null, null, false, 'c2')");
  assert.equal((await one("select public.capture_lead('Y', null, '0412-7654321', null, null, null, null, null, false, 'c2') as r")).r.status, "rate_limited");
  // utm_source without a campaign names the channel.
  const tiktok = await one("select public.capture_lead('Luis', null, '0412-5550000', null, null, null, 'unknown', 'tiktok', false, 'c3') as r");
  assert.equal((await one("select source, campaign_id, whatsapp_consent from public.leads where id = $1", [tiktok.r.lead])).source, "tiktok");
});

test("RLS: the front desk works leads, a doctor sees none, only admins see spend", async () => {
  await as(STAFF, async () => {
    const lead = await one("insert into public.leads (first_name, phone, source) values ('Rosa', '0424-1112233', 'walk_in') returning id");
    await db.query("update public.leads set stage = 'contacted' where id = $1", [lead.id]);
    await db.query("insert into public.lead_activities (lead_id, kind, body) values ($1, 'note', 'Llamar el lunes')", [lead.id]);
    const log = await db.query("select kind, from_stage, to_stage, author_id from public.lead_activities where lead_id = $1 order by created_at", [lead.id]);
    assert.deepEqual(log.rows.map((r) => r.kind).sort(), ["created", "note", "stage"]);
    assert.ok(log.rows.every((r) => r.author_id === STAFF));
    // A duplicate open lead for the same mobile is refused.
    await fails("insert into public.leads (first_name, phone) values ('Rosa 2', '04241112233')", [], /leads_open_phone_key/);
    // Won only through a conversion.
    await fails("update public.leads set stage = 'won' where id = $1", [lead.id], /leads_won_is_converted/);
    // Campaign money is the administrators'.
    assert.equal((await db.query("select * from public.ad_spend")).rows.length, 0);
    await fails(`insert into public.ad_spend (campaign_id, spent_on, amount_usd) values ('${id(50)}', '2026-11-03', 20)`, [], /row-level security/);
    await fails("select public.campaign_report('2026-11-01', '2026-11-30')", [], /Not allowed/);
    // Messages are written by the server only.
    await fails("insert into public.lead_messages (lead_id, direction, body) values ($1, 'out', 'hola')", [lead.id], /permission denied/);
  });
  await as(DOCTOR, async () => {
    assert.equal((await db.query("select * from public.leads")).rows.length, 0);
    await fails("insert into public.leads (first_name) values ('Z')", [], /row-level security/);
  });
});

test("WhatsApp: messages from a lead are kept, strangers only with capture on, BAJA opts out", async () => {
  const ana = await one("select id from public.leads where phone_e164 = '+584141234567'");
  const got = await one("select public.lead_receive_message((select id from public.clinics where is_primary), '584141234567', 'Hola, ¿qué precio tiene?', 'wamid.1', 'conv-1', 'Ana P') as r");
  assert.equal(got.r.lead, ana.id);
  const dup = await one("select public.lead_receive_message((select id from public.clinics where is_primary), '584141234567', 'Hola, ¿qué precio tiene?', 'wamid.1', 'conv-1') as r");
  assert.equal(dup.r.duplicate, true);
  const lead = await one("select whatsapp_conversation_id, last_inbound_at from public.leads where id = $1", [ana.id]);
  assert.equal(lead.whatsapp_conversation_id, "conv-1");
  assert.ok(lead.last_inbound_at);
  assert.equal((await one("select count(*)::int as n from public.lead_messages where lead_id = $1", [ana.id])).n, 1);

  assert.equal((await one("select public.lead_receive_message((select id from public.clinics where is_primary), '+584120001111', 'hola', 'wamid.2', 'conv-2', 'Desconocido') as r")).r, null);
  await db.exec("update public.whatsapp_settings set capture_whatsapp_leads = true");
  const captured = await one("select public.lead_receive_message((select id from public.clinics where is_primary), '+584120001111', 'hola', 'wamid.3', 'conv-2', 'Carlos  Ruiz') as r");
  assert.equal(captured.r.created, true);
  const stranger = await one("select first_name, source, whatsapp_consent from public.leads where id = $1", [captured.r.lead]);
  assert.deepEqual(stranger, { first_name: "Carlos Ruiz", source: "whatsapp", whatsapp_consent: true });

  await one("select public.lead_receive_message((select id from public.clinics where is_primary), '+584120001111', ' baja ', 'wamid.4', 'conv-2')");
  assert.equal((await one("select whatsapp_consent from public.leads where id = $1", [captured.r.lead])).whatsapp_consent, false);
  await db.exec("update public.whatsapp_settings set capture_whatsapp_leads = false");
});

test("outgoing status moves forward only", async () => {
  const ana = await one("select id from public.leads where phone_e164 = '+584141234567'");
  await db.query("insert into public.lead_messages (lead_id, direction, body, status, wamid) values ($1, 'out', 'Hola Ana', 'sent', 'wamid.out')", [ana.id]);
  await one("select public.lead_message_record_status('wamid.out', 'read', now())");
  await one("select public.lead_message_record_status('wamid.out', 'delivered', now())");
  const row = await one("select status, read_at, delivered_at from public.lead_messages where wamid = 'wamid.out'");
  assert.equal(row.status, "read");
  assert.ok(row.read_at && row.delivered_at);
  // An incoming message is never touched by a status.
  assert.equal((await one("select public.lead_message_record_status('wamid.1', 'read', now()) as r")).r, null);
});

test("a patient registered with the lead's mobile converts the lead; convert_lead links another", async () => {
  const ana = await one("select id from public.leads where phone_e164 = '+584141234567'");
  const patient = await as(STAFF, async () => {
    const p = await one("insert into public.patients (first_name, last_name, phone) values ('Ana', 'Pérez', '0414-1234567') returning id, whatsapp_consent");
    const lead = await one("select stage, patient_id, converted_at from public.leads where id = $1", [ana.id]);
    assert.equal(lead.stage, "won");
    assert.equal(lead.patient_id, p.id);
    // The lead's WhatsApp yes carries over to a patient who was never asked.
    assert.equal((await one("select whatsapp_consent from public.patients where id = $1", [p.id])).whatsapp_consent, true);
    const log = await one("select kind, author_id from public.lead_activities where lead_id = $1 and kind = 'converted'", [ana.id]);
    assert.equal(log.author_id, STAFF);
    await fails("update public.leads set stage = 'lost' where id = $1", [ana.id], /lead_converted|stays won/);

    const rosa = await one("insert into public.leads (first_name, phone) values ('Rosa', '0426-9998877') returning id");
    const other = await one("insert into public.patients (first_name, last_name, phone) values ('Rosa', 'Gil', '0412-3334455') returning id");
    assert.equal((await one("select public.convert_lead($1, $2) as r", [rosa.id, other.id])).r, "converted");
    assert.equal((await one("select public.convert_lead($1, $2) as r", [rosa.id, other.id])).r, "already");
    return p;
  });
  assert.ok(patient.id);
  await as(DOCTOR, async () => {
    await fails("select public.convert_lead($1, $2)", [ana.id, id(99)], /Not allowed/);
  });
});

test("campaign_report: spend, leads, patients and what they paid after converting", async () => {
  await seed(`
    insert into public.services (id, area, name, price_usd) values ('${id(60)}', 'medicina', 'Consulta test', 30);
    insert into public.leads (id, first_name, phone, source, campaign_id, created_at)
      values ('${id(70)}', 'Eva', '0416-1010101', 'instagram', '${id(50)}', '2026-11-05T15:00:00Z'),
             ('${id(71)}', 'Leo', '0416-2020202', 'instagram', '${id(50)}', '2026-11-06T15:00:00Z'),
             ('${id(72)}', 'Mia', '0416-3030303', 'referral', null, '2026-11-07T15:00:00Z');
    insert into public.ad_spend (campaign_id, spent_on, amount_usd) values ('${id(50)}', '2026-11-02', 40), ('${id(50)}', '2026-12-01', 99);
    insert into public.exchange_rates (rate_date, bs_per_usd) values ('2026-11-08', 200), ('2026-11-20', 200);
  `);
  // Eva becomes a patient on the 10th and pays $30 on the 20th; a payment before converting does not count.
  await seed(`
    insert into public.patients (id, first_name, last_name, phone) values ('${id(80)}', 'Eva', 'Ríos', '0416-1010101');
    update public.leads set converted_at = '2026-11-10T15:00:00Z' where id = '${id(70)}';
    insert into public.appointments (id, patient_id, starts_at, duration_minutes) values ('${id(90)}', '${id(80)}', '2026-11-20T14:00:00Z', 30), ('${id(91)}', '${id(80)}', '2026-11-08T14:00:00Z', 30);
    insert into public.appointment_items (appointment_id, service_id, price_usd) values ('${id(90)}', '${id(60)}', 30), ('${id(91)}', '${id(60)}', 30);
    insert into public.payments (appointment_id, paid_on, method, currency, amount_usd, amount_bs, rate) values
      ('${id(90)}', '2026-11-20', 'zelle', 'USD', 30, 6000, 200),
      ('${id(91)}', '2026-11-08', 'zelle', 'USD', 30, 6000, 200);
  `);
  const report = await as(ADMIN, async () => (await one("select public.campaign_report('2026-11-01', '2026-11-30') as r")).r);
  const campaign = report.campaigns.find((c) => c.id === id(50));
  assert.equal(Number(campaign.spend_usd), 40);
  // Eva and Leo; Ana came from the campaign today, outside the period.
  assert.equal(campaign.leads, 2);
  assert.equal(campaign.patients, 1);
  assert.equal(Number(campaign.revenue_usd), 30);
  const referral = report.sources.find((s) => s.source === "referral");
  assert.equal(referral.leads, 1);
  assert.equal(Number(report.totals.spend_usd), 40);
});
