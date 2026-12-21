import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// Mascotas on an isolated Postgres with every migration (minus the two that
// need Supabase's storage and pg_cron): a pet registered by the front desk,
// found by its owner, validated in the laboratory and announced on WhatsApp
// to its owner. Then the pure helpers the lab's documents use. No production
// connection or real records are used.
const db = new PGlite({ extensions: { unaccent } });
const id = (n) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

const ADMIN = id(1);
const STAFF = id(2);
const DOCTOR = id(3);
const PERSON = id(100);
let clinic;

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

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

const PET = {
  first_name: "Max",
  species: "perro",
  breed: "Poodle",
  sex: "M",
  birth_date: "2025-03-10",
  owner_first_name: "Juan Carlos",
  owner_last_name: "Pérez",
  owner_id_type: "V",
  owner_id_number: "15123456",
  phone: "0414-1112233",
};

const insertPet = (pet) => {
  const columns = Object.keys(pet);
  return one(
    `insert into public.patients (kind, last_name, ${columns.join(", ")}) values ('pet', 'x', ${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning *`,
    Object.values(pet),
  );
};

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
  const pets = files.findIndex((f) => f.endsWith("_pets.sql"));
  assert.ok(pets >= 0, "the pets migration exists");

  // A person registered before Mascotas existed.
  for (const file of files.slice(0, pets)) await db.exec(await readFile(new URL(file, dir), "utf8"));
  clinic = (await one("select id from public.clinics where is_primary")).id;
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@test'), ('${STAFF}', 'staff@test'), ('${DOCTOR}', 'doctor@test');
    update public.profiles set clinic_id = '${clinic}', role = 'admin' where id = '${ADMIN}';
    update public.profiles set clinic_id = '${clinic}', role = 'staff' where id = '${STAFF}';
    update public.profiles set clinic_id = '${clinic}', role = 'doctor', full_name = 'Dra. Ana' where id = '${DOCTOR}';
    insert into public.patients (id, clinic_id, first_name, last_name, id_type, id_number, phone, sex)
      values ('${PERSON}', '${clinic}', 'Juana', 'Pérez', 'V', '15123457', '0414-2223344', 'F');
  `);
  const person = await one("select updated_at from public.patients where id = $1", [PERSON]);

  await db.exec(await readFile(new URL(files[pets], dir), "utf8"));
  const after = await one("select kind, updated_at from public.patients where id = $1", [PERSON]);
  assert.equal(after.kind, "person", "everyone so far is a person");
  assert.deepEqual(after.updated_at, person.updated_at, "and was not touched otherwise");
  // The migrations after it, so the tests run on today's schema.
  for (const file of files.slice(pets + 1)) await db.exec(await readFile(new URL(file, dir), "utf8"));
});

after(() => db.close());

test("the front desk registers a pet; its last name is always its owner's", async () => {
  const pet = await as(STAFF, () => insertPet(PET));
  assert.equal(pet.kind, "pet");
  assert.equal(pet.clinic_id, clinic);
  assert.equal(pet.last_name, "Pérez", "the owner's last name, whatever the form sent");
  assert.equal(pet.phone_e164, "+584141112233", "the owner's mobile, for WhatsApp");

  const moved = await as(STAFF, () =>
    one("update public.patients set owner_last_name = 'Pérez Gómez', breed = 'Mestizo' where id = $1 returning last_name, breed", [pet.id]),
  );
  assert.deepEqual(moved, { last_name: "Pérez Gómez", breed: "Mestizo" });
  await as(STAFF, () => one("update public.patients set last_name = 'Otro' where id = $1 returning last_name", [pet.id])).then((row) =>
    assert.equal(row.last_name, "Pérez Gómez"),
  );
  await as(STAFF, () => one("update public.patients set owner_last_name = 'Pérez', breed = 'Poodle' where id = $1 returning id", [pet.id]));
});

test("a pet and a person each keep only their own fields", async () => {
  await as(ADMIN, async () => {
    await fails("insert into public.patients (kind, first_name, last_name, owner_first_name, owner_last_name) values ('pet', 'Luna', 'x', 'Ana', 'Ruiz')", [], /patients_kind_fields/);
    await fails("insert into public.patients (kind, first_name, last_name, species) values ('pet', 'Luna', 'x', 'gato')", [], /null value|patients_kind_fields/);
    await fails(
      "insert into public.patients (kind, first_name, last_name, species, owner_first_name, owner_last_name, id_type, id_number) values ('pet', 'Luna', 'x', 'gato', 'Ana', 'Ruiz', 'V', '12345678')",
      [],
      /patients_kind_fields/,
    );
    await fails("insert into public.patients (first_name, last_name, species) values ('Ana', 'Ruiz', 'gato')", [], /patients_kind_fields/);
    await fails(
      "insert into public.patients (kind, first_name, last_name, species, owner_first_name, owner_last_name) values ('pet', 'Luna', 'x', 'dinosaurio', 'Ana', 'Ruiz')",
      [],
      /patients_species_check/,
    );
    await fails(
      "insert into public.patients (kind, first_name, last_name, species, owner_first_name, owner_last_name, owner_id_type) values ('pet', 'Luna', 'x', 'gato', 'Ana', 'Ruiz', 'V')",
      [],
      /patients_owner_document_complete/,
    );
    // Two pets of one owner share the owner's cédula; a person's stays unique.
    const second = await insertPet({ ...PET, first_name: "Luna", species: "gato", breed: null });
    assert.equal(second.owner_id_number, PET.owner_id_number);
    // The kind is chosen once.
    await fails("update public.patients set kind = 'person' where id = $1", [second.id], /permission denied/);
  });
  // Not even the service role turns a pet into a person.
  await assert.rejects(db.query("update public.patients set kind = 'person' where first_name = 'Luna'"), /cannot change between person and pet/);
});

test("searching finds a pet by its name, its owner's name or the owner's cédula", async () => {
  await as(STAFF, async () => {
    const names = async (sql, params) => (await all(sql, params)).map((r) => r.first_name).sort();
    assert.deepEqual(await names("select first_name from public.search_patients('juan carlos', 20)"), ["Luna", "Max"]);
    assert.deepEqual(await names("select first_name from public.search_patients('max perez', 20)"), ["Max"]);
    assert.deepEqual(await names("select first_name from public.search_patients('V-15.123.456', 20)"), ["Luna", "Max"]);
    assert.deepEqual(await names("select first_name from public.search_patients('perez', 20)"), ["Juana", "Luna", "Max"]);

    // Pacientes lists people (also when called as before the change), Mascotas the pets.
    assert.deepEqual(await names("select first_name from public.search_patients_page('perez', 0, 51)"), ["Juana"]);
    assert.deepEqual(await names("select first_name from public.search_patients_page('perez', 0, 51, 'pet')"), ["Luna", "Max"]);
    assert.deepEqual(await names("select first_name from public.search_patients_page('perez', 0, 51, null)"), ["Juana", "Luna", "Max"]);
    const row = await one("select species, owner_first_name, owner_id_number, kind from public.search_patients_page('max', 0, 51, 'pet')");
    assert.deepEqual(row, { species: "perro", owner_first_name: "Juan Carlos", owner_id_number: "15123456", kind: "pet" });
  });
});

test("a pet's lab report keeps its species and owner when validated, and is found by the owner", async () => {
  const max = (await one("select id from public.patients where first_name = 'Max'")).id;
  await db.query(
    "insert into public.lab_settings (clinic_id, signer_name, signer_title) values ($1, 'Lcdo. Heriberto', 'Licenciado en Bioanálisis') on conflict (clinic_id) do nothing",
    [clinic],
  );
  const sections = JSON.stringify([{ id: "s", category: "hematologia", title: "Hematología", note: "", rows: [{ id: "r", label: "Hematocrito", value: "45", test: "hematocrito" }] }]);
  const [pet, person] = await as(ADMIN, async () => {
    const petReport = await one("insert into public.lab_reports (patient_id, sections) values ($1, $2) returning id", [max, sections]);
    const personReport = await one("insert into public.lab_reports (patient_id, sections) values ($1, $2) returning id", [PERSON, sections]);
    await db.query("select public.finalize_lab_report($1)", [petReport.id]);
    await db.query("select public.finalize_lab_report($1)", [personReport.id]);
    return [petReport.id, personReport.id];
  });
  const snapshot = (await one("select patient_snapshot from public.lab_reports where id = $1", [pet])).patient_snapshot;
  assert.deepEqual(snapshot, {
    first_name: "Max",
    last_name: "Pérez",
    id_type: null,
    id_number: null,
    birth_date: "2025-03-10",
    sex: "M",
    kind: "pet",
    species: "perro",
    breed: "Poodle",
    owner_first_name: "Juan Carlos",
    owner_last_name: "Pérez",
    owner_id_type: "V",
    owner_id_number: "15123456",
  });
  const version = (await one("select patient_snapshot from public.lab_report_versions where report_id = $1", [pet])).patient_snapshot;
  assert.deepEqual(version, snapshot);
  const personSnapshot = (await one("select patient_snapshot from public.lab_reports where id = $1", [person])).patient_snapshot;
  assert.deepEqual(Object.keys(personSnapshot).sort(), ["birth_date", "first_name", "id_number", "id_type", "last_name", "sex"], "a person's copy is as before");

  await as(STAFF, async () => {
    const found = await all("select id from public.search_lab_reports_page('15123456', null, null, 0, 51)");
    assert.deepEqual(found.map((r) => r.id), [pet]);
    const byOwner = await all("select id from public.search_lab_reports_page('juan carlos', null, null, 0, 51)");
    assert.deepEqual(byOwner.map((r) => r.id), [pet]);
  });
});

test("WhatsApp greets the owner, and the doctor reads whose pet it is", async () => {
  const max = (await one("select id from public.patients where first_name = 'Max'")).id;
  const visit = (
    await one("insert into public.appointments (clinic_id, patient_id, starts_at) values ($1, $2, now() + interval '1 day') returning id", [clinic, max])
  ).id;
  const message = (
    await one(
      "insert into public.whatsapp_messages (clinic_id, kind, appointment_id, patient_id, starts_at, to_phone) values ($1, 'confirmation', $2, $3, now() + interval '1 day', '+584141112233') returning id",
      [clinic, visit, max],
    )
  ).id;
  assert.equal((await one("select first_name from public.whatsapp_outbox($1)", [[message]])).first_name, "Juan Carlos");

  const alert = (
    await one(
      "insert into public.whatsapp_doctor_alerts (clinic_id, appointment_id, professional_id, starts_at, to_phone) values ($1, $2, $3, now() + interval '1 day', '+584149990000') returning id",
      [clinic, visit, DOCTOR],
    )
  ).id;
  const named = await one("select first_name, last_name from public.whatsapp_doctor_alert_outbox($1)", [[alert]]);
  assert.deepEqual(named, { first_name: "Max", last_name: "(mascota de Juan Carlos Pérez)" });

  // A person's messages are as before.
  const visitB = (await one("insert into public.appointments (clinic_id, patient_id, starts_at) values ($1, $2, now() + interval '1 day') returning id", [clinic, PERSON])).id;
  const messageB = (
    await one(
      "insert into public.whatsapp_messages (clinic_id, kind, appointment_id, patient_id, starts_at, to_phone) values ($1, 'confirmation', $2, $3, now() + interval '1 day', '+584142223344') returning id",
      [clinic, visitB, PERSON],
    )
  ).id;
  assert.equal((await one("select first_name from public.whatsapp_outbox($1)", [[messageB]])).first_name, "Juana");
});

// The helpers of the lab's documents --------------------------------------------------------

const { pdfKey } = await import("../src/lib/lab/pdf-key.ts");
const { reportPet, speciesLine, subjectName, subjectSex, petLine } = await import("../src/lib/crm/pets.ts");
const { addPanel, addTest, withPetReferences } = await import("../src/lib/lab/report.ts");
const { applyFormulas } = await import("../src/lib/lab/formulas.ts");
const { autoFlag, patientFacts, typedRule } = await import("../src/lib/lab/reference.ts");
const { tally } = await import("../src/lib/lab/report.ts");
const { PANEL } = await import("../src/lib/lab/catalog.ts");

const pet = reportPet({ kind: "pet", ...PET });

test("a pet's PDF opens with its owner's cédula, never with the pet's birth date", () => {
  assert.equal(pdfKey({ first_name: "Max", last_name: "Pérez", id_type: null, id_number: null, birth_date: "2025-03-10", sex: "M", pet }).password, "15123456");
  assert.match(pdfKey({ id_type: null, id_number: null, birth_date: null, pet }).label, /del propietario/);
  const noDocument = { ...pet, owner_id_type: null, owner_id_number: null };
  assert.equal(pdfKey({ id_type: null, id_number: null, birth_date: "2025-03-10", pet: noDocument }), null);
  // A person's key is as before.
  assert.equal(pdfKey({ id_type: "V", id_number: "15123457", birth_date: null }).password, "15123457");
  assert.equal(pdfKey({ id_type: null, id_number: null, birth_date: "2019-07-04" }).password, "04072019");
});

test("how the documents name a pet", () => {
  assert.equal(reportPet({ kind: "person", species: null }), null);
  assert.equal(speciesLine(pet), "Perro · Poodle");
  assert.equal(speciesLine(pet, { formal: true }), "Canino · Poodle");
  assert.equal(speciesLine({ species: "otro", breed: "Tortuga morrocoy" }), "Tortuga morrocoy");
  assert.equal(petLine(PET), "Perro · Poodle · de Juan Carlos Pérez");
  const patient = { first_name: "Max", last_name: "Pérez", id_type: null, id_number: null, birth_date: null, sex: "F", pet };
  assert.equal(subjectName(patient), "Max");
  assert.equal(subjectSex(patient), "Hembra");
  assert.equal(subjectName({ ...patient, pet: null }), "Max Pérez");
  assert.equal(subjectSex({ ...patient, pet: null }), "Femenino");
});

test("a pet's rows never take the catalog's human references", () => {
  const panel = Object.values(PANEL).find((p) => p.category === "hematologia");
  const human = addPanel([], panel);
  assert.ok(human[0].rows.some((row) => row.rules.length), "the catalog has human intervals");

  const remembered = { hematocrito: "37 – 55" };
  const next = withPetReferences(human, [], remembered);
  for (const row of next[0].rows) {
    assert.deepEqual(row.rules, [], row.label);
    assert.equal(row.refText, row.test === "hematocrito" ? "37 – 55" : "", row.label);
  }
  // Rows already in the report keep what the bioanalyst typed.
  const typed = next.map((s) => ({ ...s, rows: s.rows.map((r) => (r.test === "hematocrito" ? { ...r, refText: "35 – 52" } : r)) }));
  assert.equal(withPetReferences(typed, typed, remembered), typed, "nothing new, nothing changes");
});

test("a pet's hematology is not estimated from the hematocrit with human figures", () => {
  // The hematocrit is in the report; then the full hematology is added.
  const before = withPetReferences(addTest([], "hematocrito"), [], {});
  const withHto = before.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, value: "46" })) }));
  const added = addPanel(withHto, PANEL.hematologia_completa);
  const row = (sections, test) => sections.flatMap((s) => s.rows).find((r) => r.test === test);
  assert.notEqual(row(added, "vcm").value, "", "a person's VCM is estimated");

  const pet = applyFormulas(withPetReferences(added, withHto, {}));
  for (const test of ["hemoglobina", "vcm", "hcm"]) {
    assert.equal(row(pet, test).derive, null, test);
    assert.equal(row(pet, test).value, "", test);
  }
  assert.equal(row(pet, "chcm").derive, "chcm");
  assert.equal(row(pet, "chcm").value, "", "no Hb yet");

  const typedHb = pet.map((s) => ({ ...s, rows: s.rows.map((r) => (r.test === "hemoglobina" ? { ...r, value: "15,6" } : r)) }));
  assert.equal(row(applyFormulas(typedHb), "chcm").value, "33,9", "Hb × 100 / Hto");

  // A person's report keeps the clinic's estimates.
  assert.equal(row(added, "hemoglobina").derive, "hemoglobina");
});

test("a reference typed as an interval is read as one", () => {
  assert.deepEqual(typedRule("37 – 55"), { low: 37, high: 55 });
  assert.deepEqual(typedRule(" 37-55 % "), { low: 37, high: 55 });
  assert.deepEqual(typedRule("12,5 a 18 g/dL"), { low: 12.5, high: 18 });
  assert.deepEqual(typedRule("6.000 – 17.000 /mm³"), { low: 6000, high: 17000 });
  assert.deepEqual(typedRule("Hasta 10"), { high: 10 });
  assert.deepEqual(typedRule("≤ 10"), { high: 10 });
  assert.deepEqual(typedRule("< 5"), { below: 5 });
  assert.deepEqual(typedRule("Menor de 5"), { below: 5 });
  assert.deepEqual(typedRule("Desde 2"), { low: 2 });
  assert.deepEqual(typedRule("Mayor de 2"), { above: 2 });
  for (const text of ["", "Negativo", "55 – 37", "Hembras: 37 – 55", "37 – 55\n40 – 60", "x 10^3/µL 5 – 10", "37 – 55 y 60"]) {
    assert.equal(typedRule(text), null, JSON.stringify(text));
  }
});

test("a pet's typed reference flags its value; a person's report is as before", () => {
  const petFacts = patientFacts({ sex: "M", birth_date: "2023-03-10", pet }, "2026-12-19");
  assert.equal(petFacts.pet, true);
  const personFacts = patientFacts({ sex: "M", birth_date: "2023-03-10" }, "2026-12-19");
  assert.deepEqual(personFacts, { sex: "M", age: 3 }, "a person's facts are unchanged");

  const row = { value: "60", kind: "number", rules: [], normal: [], refText: "37 – 55" };
  assert.equal(autoFlag(row, petFacts), "H");
  assert.equal(autoFlag({ ...row, value: "30" }, petFacts), "L");
  assert.equal(autoFlag({ ...row, value: "46" }, petFacts), null);
  assert.equal(autoFlag({ ...row, refText: "Hembras 37 – 55" }, petFacts), null, "words: not read");
  assert.equal(autoFlag(row, personFacts), null, "a person's typed text flags nothing, as before");

  // The PDF's "dentro del rango" counts only what a reference checked.
  const section = (rows) => [{ id: "s", category: "hematologia", title: "H", note: "", rows }];
  const base = { test: null, label: "x", unit: "", flag: null, derive: null, decimals: null, method: "", note: "", group: "" };
  const sections = section([
    { ...base, ...row, id: "a", value: "46" },
    { ...base, ...row, id: "b", value: "60" },
    { ...base, ...row, id: "c", value: "70", refText: "" },
  ]);
  const counted = tally(sections, petFacts);
  assert.equal(counted.results, 3);
  assert.equal(counted.flagged.length, 1);
  assert.equal(counted.within, 1);
});
