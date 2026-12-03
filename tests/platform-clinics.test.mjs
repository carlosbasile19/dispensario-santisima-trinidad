import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// The platform layer on an isolated Postgres with every migration (minus the
// two that need Supabase's storage and pg_cron): two clinics side by side,
// and what each one's members, the platform administrator and the public
// pages can reach. No production connection or real records are used.
const db = new PGlite({ extensions: { unaccent } });
const id = (n) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

// Main clinic (A): the accounts that existed before the platform layer.
const OWNER = id(1); // becomes the platform administrator
const ADMIN_A = id(2);
const STAFF_A = id(3);
const DOCTOR_A = id(4);
// Partner clinic (B), created through the platform.
const ADMIN_B = id(11);
const STAFF_B = id(12);
const DOCTOR_B = id(13);
const STRANGER = id(20); // an account with no clinic

let A;
let B;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());

async function fails(sql, params, pattern) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(sql, params), pattern);
  await db.exec("rollback to savepoint expected_failure");
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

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

/** Like `as`, but what `fn` writes stays. */
async function commitAs(user, fn) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user })]);
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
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
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql") && !SKIP.some((name) => f.includes(name))).sort();
  const platform = files.findIndex((f) => f.includes("platform_clinics"));
  assert.ok(platform > 0, "the platform migration is there");

  // The platform as it was: one clinic, with members and records.
  for (const file of files.slice(0, platform)) await db.exec(await readFile(new URL(file, dir), "utf8"));
  await db.exec(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'carlos@cmisantisimatrinidad.com'), ('${ADMIN_A}', 'admin-a@test'),
      ('${STAFF_A}', 'staff-a@test'), ('${DOCTOR_A}', 'doctor-a@test');
    update public.profiles set role = 'admin' where id in ('${OWNER}', '${ADMIN_A}');
    update public.profiles set role = 'staff' where id = '${STAFF_A}';
    update public.profiles set role = 'doctor', full_name = 'Dra. Ana A' where id = '${DOCTOR_A}';
    insert into public.exchange_rates (rate_date, bs_per_usd, source, fecha_valor, official_bs_per_usd)
      values ('${TODAY}', 100, 'bcv', '${TODAY}', 100);
    insert into public.services (id, area, name, price_usd) values ('${id(100)}', 'medicina', 'Consulta', 30);
    insert into public.patients (id, first_name, last_name, id_type, id_number, phone)
      values ('${id(200)}', 'Pedro', 'Pérez', 'V', '12345678', '0414-1112233');
    insert into public.appointments (id, patient_id, starts_at) values ('${id(300)}', '${id(200)}', now() + interval '2 days');
    insert into public.appointment_items (appointment_id, service_id, professional_id) values ('${id(300)}', '${id(100)}', '${DOCTOR_A}');
    insert into public.payments (appointment_id, method, amount_usd) values ('${id(300)}', 'cash_usd', 10);
    insert into public.calendars (id, professional_id, slug) values ('${id(400)}', '${DOCTOR_A}', 'dra-ana');
    insert into public.calendar_services (calendar_id, service_id) values ('${id(400)}', '${id(100)}');
    insert into public.calendar_hours (calendar_id, weekday, starts, ends) select '${id(400)}', d, '07:30', '12:00' from generate_series(0, 6) d;
    insert into public.lab_reports (id, patient_id, sections) values ('${id(500)}', '${id(200)}', '[{"title":"Hematología","rows":[{"value":"12"}]}]');
    insert into public.suppliers (id, name) values ('${id(600)}', 'Insumos CA');
    insert into public.ad_campaigns (id, name, channel, code) values ('${id(700)}', 'Chequeo', 'instagram', 'chequeo');
    insert into public.leads (id, first_name, phone) values ('${id(800)}', 'Lía', '0424-5556677');
    update public.whatsapp_settings set connected = true, zernio_account_id = 'acc-a';
  `);
  const before = await one("select updated_at from public.patients where id = $1", [id(200)]);

  // The platform layer arrives.
  for (const file of files.slice(platform)) await db.exec(await readFile(new URL(file, dir), "utf8"));

  A = (await one("select id from public.clinics where is_primary")).id;
  const after = await one("select clinic_id, updated_at from public.patients where id = $1", [id(200)]);
  assert.equal(after.clinic_id, A, "existing records belong to the main clinic");
  assert.deepEqual(after.updated_at, before.updated_at, "and were not touched otherwise");
  assert.equal((await one("select count(*)::int n from public.profiles where clinic_id = $1", [A])).n, 4);
  assert.deepEqual((await all("select user_id from public.platform_admins")).map((r) => r.user_id), [OWNER]);

  await db.exec(`
    insert into auth.users (id, email) values
      ('${ADMIN_B}', 'admin-b@test'), ('${STAFF_B}', 'staff-b@test'), ('${DOCTOR_B}', 'doctor-b@test'), ('${STRANGER}', 'nobody@test');
  `);
  // The platform administrator creates the partner clinic, without a laboratory.
  B = await commitAs(OWNER, async () => {
    const clinic = await one(
      "insert into public.clinics (slug, name, specialty, features) values ('dr-plastico', 'Dr. Plástico', 'Cirugía plástica', $1) returning id",
      [["booking", "accounting", "leads", "campaigns", "whatsapp"]],
    );
    return clinic.id;
  });
  await db.exec(`
    update public.profiles set clinic_id = '${B}', role = 'admin' where id = '${ADMIN_B}';
    update public.profiles set clinic_id = '${B}', role = 'staff' where id = '${STAFF_B}';
    update public.profiles set clinic_id = '${B}', role = 'doctor', full_name = 'Dr. Beto B' where id = '${DOCTOR_B}';
  `);
});

after(() => db.close());

test("a new clinic starts with its WhatsApp switches and the recent official rates", async () => {
  assert.equal((await one("select connected from public.whatsapp_settings where clinic_id = $1", [B])).connected, false);
  const rate = await one("select bs_per_usd::float8 as rate, source from public.exchange_rates where clinic_id = $1 and rate_date = $2", [B, TODAY]);
  assert.deepEqual(rate, { rate: 100, source: "bcv" });
});

test("members work in their own clinic and reach nothing of the other", async () => {
  // The partner clinic builds its own records.
  const made = await commitAs(ADMIN_B, async () => {
    assert.equal((await one("select public.current_clinic_id() as c")).c, B);
    const service = await one("insert into public.services (area, name, price_usd) values ('medicina', 'Consulta', 80) returning id, clinic_id");
    assert.equal(service.clinic_id, B, "the same service name is free in another clinic");
    // The same cédula as clinic A's patient: a different person's record here.
    const patient = await one(
      "insert into public.patients (first_name, last_name, id_type, id_number) values ('Pedro', 'Pérez', 'V', '12345678') returning id, clinic_id",
    );
    assert.equal(patient.clinic_id, B);
    const visit = await one(
      "select public.create_appointment($1, $2, '10:00', 30, null, $3) as id",
      [patient.id, TODAY, JSON.stringify([{ service_id: service.id, professional_id: DOCTOR_B }])],
    );
    const item = await one("select clinic_id, price_usd::float8 as price from public.appointment_items where appointment_id = $1", [visit.id]);
    assert.deepEqual(item, { clinic_id: B, price: 80 });
    await db.query("insert into public.payments (appointment_id, method, amount_usd) values ($1, 'zelle', 50)", [visit.id]);
    return { service: service.id, patient: patient.id, visit: visit.id };
  });

  await as(STAFF_B, async () => {
    assert.deepEqual((await all("select id from public.patients")).map((r) => r.id), [made.patient]);
    assert.equal((await all("select * from public.appointments")).length, 1);
    assert.equal((await all("select * from public.appointment_items")).length, 1);
    assert.equal((await all("select * from public.payments")).length, 1);
    assert.equal((await all("select * from public.services")).length, 1);
    assert.equal((await all("select * from public.search_patients_page('perez')")).length, 1);
    assert.deepEqual((await all("select full_name from public.clinic_professionals()")).map((r) => r.full_name), ["Dr. Beto B"]);
    // Nothing of clinic A can be changed or pointed at.
    assert.equal((await db.query("update public.patients set notes = 'x' where id = $1", [id(200)])).affectedRows, 0);
    await fails("insert into public.appointments (patient_id, starts_at) values ($1, now())", [id(200)], /row-level security/);
    await fails(
      "insert into public.appointment_items (appointment_id, service_id) values ($1, $2)",
      [made.visit, id(100)],
      /Unknown service/,
    );
    await fails(
      "insert into public.appointment_items (appointment_id, service_id, professional_id) values ($1, $2, $3)",
      [made.visit, made.service, DOCTOR_A],
      /professional must be a doctor/,
    );
    await fails("insert into public.payments (appointment_id, method, amount_usd) values ($1, 'zelle', 1)", [id(300)], /row-level security|no BCV rate/);
  });

  await as(STAFF_A, async () => {
    assert.deepEqual((await all("select id from public.patients")).map((r) => r.id), [id(200)]);
    assert.equal((await all("select * from public.payments")).length, 1);
    assert.deepEqual((await all("select full_name from public.clinic_professionals()")).map((r) => r.full_name), ["Dra. Ana A"]);
  });

  await as(ADMIN_B, async () => {
    // An administrator sees and manages only their own clinic's members.
    assert.deepEqual((await all("select id from public.profiles order by id")).map((r) => r.id), [ADMIN_B, STAFF_B, DOCTOR_B]);
    await fails("select public.set_member_role($1, 'admin')", [STAFF_A], /not in this clinic/);
    await fails("select public.void_payment((select id from public.payments where clinic_id = $1), 'x')", [A], /not found/);
    assert.equal((await all("select * from public.clinics")).length, 1, "and only their own clinic");
    assert.equal((await db.query("update public.clinics set features = features || 'lab'::text where id = $1", [B])).affectedRows, 0);
    await fails("select public.platform_overview()", [], /Only platform administrators/);
  });

  await as(STRANGER, async () => {
    assert.equal((await one("select public.current_app_role() as r")).r, null);
    assert.equal((await all("select * from public.patients")).length, 0);
    assert.equal((await all("select * from public.clinics")).length, 0);
  });
});

test("a day's rate is each clinic's own", async () => {
  await as(ADMIN_B, async () => {
    await db.query("select public.set_exchange_rate($1, 200)", [TODAY]);
    const mine = await one("select amount_bs::float8 as bs, rate::float8 as rate from public.payments");
    assert.deepEqual(mine, { bs: 10000, rate: 200 }, "the clinic's payments follow its rate");
    await db.exec("reset role");
    const other = await one("select rate::float8 as rate from public.payments where clinic_id = $1", [A]);
    assert.equal(other.rate, 100, "the other clinic's payments keep theirs");
    // The scheduled job writes every clinic and never replaces a rate typed by hand.
    assert.equal((await one("select public.record_official_rate($1, 150, 'bcv', $1) as r", [TODAY])).r, "updated");
    const rates = await all("select clinic_id, bs_per_usd::float8 as rate, official_bs_per_usd::float8 as official from public.exchange_rates where rate_date = $1", [TODAY]);
    assert.deepEqual(rates.find((r) => r.clinic_id === A), { clinic_id: A, rate: 150, official: 150 });
    assert.deepEqual(rates.find((r) => r.clinic_id === B), { clinic_id: B, rate: 200, official: 150 });
  });
});

test("a feature that is off answers nothing and takes nothing", async () => {
  await as(ADMIN_B, async () => {
    assert.equal((await one("select public.clinic_feature_on('lab') as on")).on, false);
    assert.equal((await all("select * from public.lab_reports")).length, 0);
    const patient = (await one("select id from public.patients")).id;
    await fails("insert into public.lab_reports (patient_id) values ($1)", [patient], /row-level security/);
    await fails(
      "insert into public.lab_settings (signer_name) values ('Lcda. Nadie')",
      [],
      /row-level security/,
    );
    // Leads are on for this clinic.
    const lead = await one("insert into public.leads (first_name, phone) values ('Rosa', '0424-5556677') returning clinic_id");
    assert.equal(lead.clinic_id, B, "the same mobile can be a lead of each clinic");
  });
  await as(ADMIN_A, async () => {
    assert.equal((await all("select * from public.lab_reports")).length, 1);
    assert.equal(Number((await one("select number from public.lab_reports")).number), 1);
    const second = await one("insert into public.lab_reports (patient_id) values ($1) returning number", [id(200)]);
    assert.equal(Number(second.number), 2, "reports are numbered within the clinic");
    assert.ok(await one("select public.finalize_lab_report($1) as at", [id(500)]));
  });
  // Switching the laboratory on for the partner clinic opens it, with its own numbering.
  await as(OWNER, async () => {
    await db.query("update public.clinics set features = features || 'lab'::text where id = $1", [B]);
    await db.query("update public.platform_admins set active_clinic_id = $1 where user_id = $2", [B, OWNER]);
    assert.equal((await one("select public.current_clinic_id() as c")).c, B);
    assert.equal((await one("select public.current_app_role() as r")).r, "admin");
    const patient = (await one("select id from public.patients")).id;
    const report = await one("insert into public.lab_reports (patient_id) values ($1) returning number, clinic_id", [patient]);
    assert.deepEqual([Number(report.number), report.clinic_id], [1, B]);
    await fails("select public.finalize_lab_report($1)", [id(500)], /Unknown report/);
  });
});

test("the platform administrator sees every clinic and works inside one at a time", async () => {
  await as(OWNER, async () => {
    assert.equal((await all("select * from public.clinics")).length, 2);
    assert.equal((await one("select public.current_clinic_id() as c")).c, A, "their own clinic by default");
    assert.deepEqual((await all("select id from public.patients")).map((r) => r.id), [id(200)]);
    const overview = (await one("select public.platform_overview() as o")).o;
    const a = overview.find((c) => c.id === A);
    const b = overview.find((c) => c.id === B);
    assert.deepEqual([a.members, a.doctors, a.patients, a.collected_month_usd], [4, 1, 1, 10]);
    assert.deepEqual([b.members, b.doctors, b.patients, b.collected_month_usd], [3, 1, 1, 50]);

    await db.query("update public.platform_admins set active_clinic_id = $1 where user_id = $2", [B, OWNER]);
    assert.equal((await all("select * from public.patients")).length, 1);
    assert.notEqual((await one("select id from public.patients")).id, id(200));
    // Nobody removes themselves, and the platform keeps one administrator.
    assert.equal((await db.query("delete from public.platform_admins where user_id = $1", [OWNER])).affectedRows, 0);
    // A clinic cannot be made the main one, and the main one cannot be suspended.
    await fails("insert into public.clinics (slug, name, is_primary) values ('otra', 'Otra', true)", [], /permission denied|row-level security/);
    await fails("update public.clinics set status = 'suspended' where id = $1", [A], /clinics_primary_is_active/);
  });
  await db.exec("begin");
  try {
    await fails("delete from public.platform_admins", [], /at least one administrator/);
  } finally {
    await db.exec("rollback");
  }
});

test("a suspended clinic shuts its members out, not the platform", async () => {
  await db.exec("begin");
  try {
    await db.query("update public.clinics set status = 'suspended' where id = $1", [B]);
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ADMIN_B })]);
    await db.exec("set local role authenticated");
    assert.equal((await one("select public.current_app_role() as r")).r, null);
    assert.equal((await all("select * from public.patients")).length, 0);
    await db.exec("reset role");
    assert.equal((await one("select public.booking_directory('dr-plastico') as d")).d.length, 0);
  } finally {
    await db.exec("rollback");
  }
});

test("online booking lands in the calendar's clinic", async () => {
  const calendarB = await commitAs(ADMIN_B, async () => {
    const service = (await one("select id from public.services")).id;
    const calendar = await one("select public.create_calendar($1, 'Dra. Ana', 'Cirugía', $2) as id", [
      DOCTOR_B,
      JSON.stringify([{ service_id: service, minutes: 30 }]),
    ]);
    const row = await one("select slug, clinic_id from public.calendars where id = $1", [calendar.id]);
    assert.deepEqual(row, { slug: "dra-ana-2", clinic_id: B }, "a link taken in another clinic is not reused");
    await db.query("select public.save_calendar_hours($1, $2)", [
      calendar.id,
      JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, starts: "07:30", ends: "12:00" }))),
    ]);
    // A service of another clinic cannot be offered.
    await fails("select public.save_calendar_services($1, $2)", [calendar.id, JSON.stringify([{ service_id: id(100), minutes: 30 }])], /Unknown service_id/);
    return { id: calendar.id, service };
  });

  const page = (await one("select public.booking_calendar('dra-ana-2') as c")).c;
  assert.equal(page.clinic.name, "Dr. Plástico");
  const [day, times] = Object.entries(page.services[0].slots).at(-1);
  assert.deepEqual((await one("select public.booking_directory() as d")).d.map((c) => c.slug), ["dra-ana"]);
  assert.deepEqual((await one("select public.booking_directory('dr-plastico') as d")).d.map((c) => c.slug), ["dra-ana-2"]);

  // Clinic A's patient has this cédula; in clinic B it is somebody new.
  const unknown = await one("select public.book_online($1, $2, $3, $4, 'V', '87654321') as r", [calendarB.id, calendarB.service, day, times[0]]);
  assert.equal(unknown.r.status, "needs_details");
  const booked = await one(
    "select public.book_online($1, $2, $3, $4, 'V', '87654321', 'Nora', 'Núñez', 'nora@test.com', '0412-9998877') as r",
    [calendarB.id, calendarB.service, day, times[0]],
  );
  assert.equal(booked.r.status, "booked");
  const patient = await one("select id, clinic_id from public.patients where id_number = '87654321'");
  assert.equal(patient.clinic_id, B);
  const visit = await one("select clinic_id from public.appointments where patient_id = $1", [patient.id]);
  assert.equal(visit.clinic_id, B);
  // The WhatsApp opt-in after booking finds the patient through the calendar.
  await db.query("select public.whatsapp_queue_online_booking($1, 'V', '87654321', $2, $3, true)", [calendarB.id, day, times[0]]);
  assert.equal((await one("select whatsapp_consent from public.patients where id = $1", [patient.id])).whatsapp_consent, true);
  assert.equal((await one("select whatsapp_consent from public.patients where id = $1", [id(200)])).whatsapp_consent, null);

  // With online booking switched off, the page and the booking close.
  await db.exec("begin");
  try {
    await db.query("update public.clinics set features = array_remove(features, 'booking') where id = $1", [B]);
    assert.equal((await one("select public.booking_calendar('dra-ana-2') as c")).c, null);
    const closed = await one("select public.book_online($1, $2, $3, $4, 'V', '87654321') as r", [calendarB.id, calendarB.service, day, times[1]]);
    assert.equal(closed.r.status, "closed");
  } finally {
    await db.exec("rollback");
  }
});

test("leads and WhatsApp stay with the clinic the link or the number belongs to", async () => {
  const campaignB = await commitAs(ADMIN_B, async () => {
    const campaign = await one("insert into public.ad_campaigns (name, channel, code) values ('Rinoplastia', 'instagram', 'rino') returning id, clinic_id");
    assert.equal(campaign.clinic_id, B);
    // A lead cannot be credited to another clinic's campaign.
    await fails("insert into public.leads (first_name, campaign_id) values ('Z', $1)", [id(700)], /Unknown campaign_id/);
    return campaign.id;
  });

  const main = (await one("select public.capture_lead('Ana', 'Pérez', '0414-1234567') as r")).r;
  assert.equal(main.clinic, A, "the form without a campaign belongs to the main clinic");
  const partner = (await one("select public.capture_lead('Ana', 'Pérez', '0414-1234567', null, null, null, 'rino') as r")).r;
  assert.deepEqual([partner.status, partner.clinic], ["created", B], "the campaign's code names its clinic");
  assert.equal((await one("select campaign_id from public.leads where id = $1", [partner.lead])).campaign_id, campaignB);
  const named = (await one("select public.capture_lead('Luis', null, '0412-5550000', null, null, null, null, null, false, null, 'dr-plastico') as r")).r;
  assert.equal(named.clinic, B);

  // A WhatsApp message goes to the lead of the clinic whose number received it.
  const got = (await one("select public.lead_receive_message($1, '584141234567', 'Hola', 'wamid.b1') as r", [B])).r;
  assert.equal(got.lead, partner.lead);
  assert.equal((await one("select count(*)::int n from public.lead_messages where lead_id = $1", [main.lead])).n, 0);

  // Confirmations and reminders use each clinic's own connection.
  const visitB = (await one("select a.id from public.appointments a where a.clinic_id = $1 order by a.starts_at desc limit 1", [B])).id;
  assert.equal((await one("select public.whatsapp_queue_confirmation($1) as id", [visitB])).id, null, "clinic B has no number connected");
  await db.query("update public.whatsapp_settings set connected = true, zernio_account_id = 'acc-b' where clinic_id = $1", [B]);
  const queued = (await one("select public.whatsapp_queue_confirmation($1) as id", [visitB])).id;
  assert.ok(queued);
  const outbox = await one("select clinic_id, first_name from public.whatsapp_outbox($1)", [[queued]]);
  assert.deepEqual(outbox, { clinic_id: B, first_name: "Nora" });
  await db.query("update public.whatsapp_messages set status = 'sent', wamid = 'wamid.c1' where id = $1", [queued]);
  assert.equal((await one("select public.whatsapp_reply_target($1, null, '+584129998877') as t", [B])).t.message, queued);
  assert.equal((await one("select public.whatsapp_reply_target($1, null, '+584129998877') as t", [A])).t.message, null);

  await as(STAFF_A, async () => {
    assert.equal((await all("select * from public.leads where clinic_id = $1", [B])).length, 0);
    assert.equal((await all("select * from public.whatsapp_messages")).length, 0);
    await fails("select public.convert_lead($1, $2)", [partner.lead, id(200)], /Unknown lead or patient/);
  });
});
