import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// Edad: a patient gives their birth date or their age, and the lab report
// prints the age either way. An isolated Postgres with every migration (minus
// the two that need Supabase's storage and pg_cron) checks what the database
// keeps; then the helpers the forms and documents share. No production
// connection or real records are used.
const db = new PGlite({ extensions: { unaccent } });
const id = (n) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

const ADMIN = id(1);
const STAFF = id(2);
const BEFORE = id(100);
let clinic;

const one = async (sql, params) => (await db.query(sql, params)).rows[0];

async function fails(sql, params, pattern) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(sql, params), pattern);
  await db.exec("rollback to savepoint expected_failure");
}

/** Runs `fn` as a signed-in member; what it writes stays. */
async function as(user, fn) {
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

const day = (date) => date.toISOString().slice(0, 10);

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
  const age = files.findIndex((f) => f.endsWith("_patient_age.sql"));
  assert.ok(age >= 0, "the Edad migration exists");

  for (const file of files.slice(0, age)) await db.exec(await readFile(new URL(file, dir), "utf8"));
  clinic = (await one("select id from public.clinics where is_primary")).id;
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@test'), ('${STAFF}', 'staff@test');
    update public.profiles set clinic_id = '${clinic}', role = 'admin' where id = '${ADMIN}';
    update public.profiles set clinic_id = '${clinic}', role = 'staff' where id = '${STAFF}';
    insert into public.patients (id, clinic_id, first_name, last_name, id_type, id_number, sex)
      values ('${BEFORE}', '${clinic}', 'Juana', 'Pérez', 'V', '15123457', 'F');
    update public.lab_settings set signer_name = 'Lcdo. Heriberto', signer_title = 'Licenciado en Bioanálisis' where clinic_id = '${clinic}';
    insert into public.lab_settings (clinic_id, signer_name, signer_title) values ('${clinic}', 'Lcdo. Heriberto', 'Licenciado en Bioanálisis') on conflict (clinic_id) do nothing;
  `);
  const before = await one("select updated_at from public.patients where id = $1", [BEFORE]);

  for (const file of files.slice(age)) await db.exec(await readFile(new URL(file, dir), "utf8"));
  const after = await one("select birth_date, estimated_birth_date, updated_at from public.patients where id = $1", [BEFORE]);
  assert.equal(after.estimated_birth_date, null, "records from before keep what they had");
  assert.deepEqual(after.updated_at, before.updated_at, "and are not touched");
});

after(() => db.close());

test("the front desk keeps an age, and a patient has a birth date or an estimate, never both", async () => {
  const patient = await as(STAFF, () =>
    one(
      "insert into public.patients (first_name, last_name, id_type, id_number, sex, estimated_birth_date) values ('Pedro', 'Gómez', 'V', '9876543', 'M', '1981-12-21') returning id, estimated_birth_date",
    ),
  );
  assert.equal(day(patient.estimated_birth_date), "1981-12-21");

  await as(STAFF, async () => {
    await fails("update public.patients set birth_date = '1981-05-02' where id = $1", [patient.id], /patients_one_birth_date/);
    await fails("update public.patients set estimated_birth_date = '1899-12-31' where id = $1", [patient.id], /patients_estimated_birth_date_check/);
    // A real birth date replaces the estimate, as the form sends it.
    const row = await one("update public.patients set birth_date = '1981-05-02', estimated_birth_date = null where id = $1 returning birth_date, estimated_birth_date", [patient.id]);
    assert.equal(day(row.birth_date), "1981-05-02");
    assert.equal(row.estimated_birth_date, null);
    await one("update public.patients set birth_date = null, estimated_birth_date = '1981-12-21' where id = $1 returning id", [patient.id]);
  });

  await as(STAFF, async () => {
    const listed = await one("select birth_date, estimated_birth_date from public.search_patients_page('pedro', 0, 51)");
    assert.equal(listed.birth_date, null);
    assert.equal(day(listed.estimated_birth_date), "1981-12-21", "the Pacientes list has it for its age column");
    const searched = await one("select estimated_birth_date from public.search_patients('9876543', 5)");
    assert.equal(day(searched.estimated_birth_date), "1981-12-21");
  });
});

test("a validated report keeps the age the patient gave; other copies are as before", async () => {
  const pedro = (await one("select id from public.patients where first_name = 'Pedro'")).id;
  const sections = JSON.stringify([{ id: "s", category: "quimica", title: "Química", note: "", rows: [{ id: "r", label: "Glicemia", value: "90", test: "glicemia" }] }]);
  const [withAge, withNeither] = await as(ADMIN, async () => {
    const a = await one("insert into public.lab_reports (patient_id, sections) values ($1, $2) returning id", [pedro, sections]);
    const b = await one("insert into public.lab_reports (patient_id, sections) values ($1, $2) returning id", [BEFORE, sections]);
    await db.query("select public.finalize_lab_report($1)", [a.id]);
    await db.query("select public.finalize_lab_report($1)", [b.id]);
    return [a.id, b.id];
  });
  const snapshot = (await one("select patient_snapshot from public.lab_reports where id = $1", [withAge])).patient_snapshot;
  assert.deepEqual(snapshot, {
    first_name: "Pedro",
    last_name: "Gómez",
    id_type: "V",
    id_number: "9876543",
    birth_date: null,
    estimated_birth_date: "1981-12-21",
    sex: "M",
  });
  const version = (await one("select patient_snapshot from public.lab_report_versions where report_id = $1", [withAge])).patient_snapshot;
  assert.deepEqual(version, snapshot);
  const plain = (await one("select patient_snapshot from public.lab_reports where id = $1", [withNeither])).patient_snapshot;
  assert.deepEqual(Object.keys(plain).sort(), ["birth_date", "first_name", "id_number", "id_type", "last_name", "sex"]);
});

test("Reportes counts a patient who gave an age in their age band", async () => {
  const pedro = (await one("select id from public.patients where first_name = 'Pedro'")).id;
  const visitDay = (await one("select public.clinic_today() as d")).d;
  await db.query("insert into public.appointments (clinic_id, patient_id, starts_at) values ($1, $2, ($3::date + time '10:00') at time zone 'America/Caracas')", [
    clinic,
    pedro,
    day(visitDay),
  ]);
  await db.query("insert into public.appointments (clinic_id, patient_id, starts_at) values ($1, $2, ($3::date + time '11:00') at time zone 'America/Caracas')", [
    clinic,
    BEFORE,
    day(visitDay),
  ]);
  const report = await as(ADMIN, () => one("select public.accounting_report($1, $1, 'day') as r", [day(visitDay)]));
  const ages = report.r.ages;
  const years = Number(day(visitDay).slice(0, 4)) - 1981 - (day(visitDay).slice(5) < "12-21" ? 1 : 0);
  const band = [12, 18, 30, 45, 60].filter((edge) => years >= edge).length;
  assert.equal(ages[band], 1, `Pedro (${years}) in his band`);
  assert.equal(ages[6], 1, "Juana, with neither, is counted apart");
});

// The helpers ---------------------------------------------------------------------------------

const { ageFields, ageFrom, birthDateFromAge, readBirthOrAge, yearsLabel } = await import("../src/lib/crm/age.ts");
const { formatAge, patientFacts } = await import("../src/lib/lab/reference.ts");
const { pdfKey } = await import("../src/lib/lab/pdf-key.ts");

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

test("an age becomes the birth date it implies on the day it is given", () => {
  assert.equal(birthDateFromAge(45, "years", "2026-12-21"), "1981-12-21");
  assert.equal(birthDateFromAge(8, "months", "2026-12-21"), "2026-04-21");
  assert.equal(birthDateFromAge(1, "months", "2026-03-31"), "2026-02-28", "the month's last day");
  assert.equal(birthDateFromAge(1, "years", "2028-02-29"), "2027-02-28");
  assert.equal(birthDateFromAge(0, "months", "2026-12-21"), "2026-12-21");
  assert.equal(birthDateFromAge(14, "months", "2026-01-15"), "2024-11-15", "across a year");

  // It reads the same age on that day, and grows from it.
  assert.equal(formatAge("1981-12-21", "2026-12-21"), "45 años");
  assert.equal(formatAge("1981-12-21", "2027-12-20"), "45 años");
  assert.equal(formatAge("1981-12-21", "2027-12-21"), "46 años");
  assert.equal(formatAge("2026-04-21", "2026-12-21"), "8 meses");
});

test("the form shows a stored age back as it was typed", () => {
  assert.deepEqual(ageFields("1981-12-21", "2026-12-21"), { value: 45, unit: "years" });
  assert.deepEqual(ageFields("2026-04-21", "2026-12-21"), { value: 8, unit: "months" });
  assert.deepEqual(ageFields("2025-12-21", "2026-12-21"), { value: 1, unit: "years" }, "a round year");
  assert.deepEqual(ageFields("2025-06-21", "2026-12-21"), { value: 18, unit: "months" });
  assert.deepEqual(ageFields("2024-12-21", "2026-12-21"), { value: 2, unit: "years" });
  assert.equal(ageFields("2027-01-01", "2026-12-21"), null);
});

test("the forms need the birth date or the age, and a birth date wins", () => {
  const today = "2026-12-21";
  assert.deepEqual(readBirthOrAge(form({ birth_date: "1980-05-02" }), today), { birth_date: "1980-05-02", estimated_birth_date: null });
  assert.deepEqual(readBirthOrAge(form({ birth_date: "1980-05-02", age: "45", age_unit: "years" }), today), {
    birth_date: "1980-05-02",
    estimated_birth_date: null,
  });
  assert.deepEqual(readBirthOrAge(form({ age: "45", age_unit: "years" }), today), { birth_date: null, estimated_birth_date: "1981-12-21" });
  assert.deepEqual(readBirthOrAge(form({ age: "3", age_unit: "months" }), today), { birth_date: null, estimated_birth_date: "2026-09-21" });

  assert.match(readBirthOrAge(form({}), today).error, /fecha de nacimiento o la edad/);
  assert.match(readBirthOrAge(form({ birth_date: "", age: "" , age_unit: "years" }), today).error, /fecha de nacimiento o la edad/);
  assert.match(readBirthOrAge(form({ birth_date: "2027-01-01" }), today).error, /fecha de nacimiento/);
  assert.match(readBirthOrAge(form({ birth_date: "2026-02-30" }), today).error, /fecha de nacimiento/);
  assert.match(readBirthOrAge(form({ age: "0", age_unit: "years" }), today).error, /en meses/);
  assert.match(readBirthOrAge(form({ age: "61", age_unit: "months" }), today).error, /en años/);
  assert.match(readBirthOrAge(form({ age: "131", age_unit: "years" }), today).error, /Revisa la edad/);
  assert.match(readBirthOrAge(form({ age: "4.5", age_unit: "years" }), today).error, /Revisa la edad/);
  assert.match(readBirthOrAge(form({ age: "45", age_unit: "semanas" }), today).error, /Revisa la edad/);
});

test("saving a record with its age unchanged never moves the estimate", () => {
  // Given as 45 on 2026-03-01: on 2026-12-21 the form still shows 45.
  const stored = "1981-03-01";
  assert.deepEqual(readBirthOrAge(form({ age: "45", age_unit: "years", age_from: stored }), "2026-12-21"), {
    birth_date: null,
    estimated_birth_date: stored,
  });
  // A new age is counted from today.
  assert.deepEqual(readBirthOrAge(form({ age: "50", age_unit: "years", age_from: stored }), "2026-12-21"), {
    birth_date: null,
    estimated_birth_date: "1976-12-21",
  });
  // A birth date replaces the estimate.
  assert.deepEqual(readBirthOrAge(form({ birth_date: "1981-04-10", age_from: stored }), "2026-12-21"), {
    birth_date: "1981-04-10",
    estimated_birth_date: null,
  });
});

test("the informe prints the age from either, and the reference intervals use it", () => {
  const withAge = { first_name: "Pedro", last_name: "Gómez", id_type: null, id_number: null, birth_date: null, estimated_birth_date: "2016-12-21", sex: "M" };
  assert.equal(ageFrom(withAge), "2016-12-21");
  assert.equal(formatAge(ageFrom(withAge), "2026-12-21"), "10 años");
  assert.deepEqual(patientFacts(withAge, "2026-12-21"), { sex: "M", age: 10 });
  assert.equal(yearsLabel(withAge, "2026-12-21"), "10 años");
  assert.equal(yearsLabel({ birth_date: null, estimated_birth_date: "2025-12-01" }, "2026-12-21"), "1 año");
  assert.equal(yearsLabel({ birth_date: null, estimated_birth_date: null }, "2026-12-21"), null);

  // A birth date, when there is one, decides.
  const both = { ...withAge, birth_date: "1990-01-01" };
  assert.equal(formatAge(ageFrom(both), "2026-12-21"), "36 años");
  // Records from before Edad.
  assert.deepEqual(patientFacts({ sex: "F", birth_date: "1990-01-01" }, "2026-12-21"), { sex: "F", age: 36 });
  assert.deepEqual(patientFacts({ sex: "F", birth_date: null }, "2026-12-21"), { sex: "F", age: null });
});

test("an age is never the PDF's key", () => {
  assert.equal(pdfKey({ id_type: null, id_number: null, birth_date: null, estimated_birth_date: "1981-12-21" }), null);
  assert.equal(pdfKey({ id_type: null, id_number: null, birth_date: "2019-07-04", estimated_birth_date: null }).password, "04072019");
});
