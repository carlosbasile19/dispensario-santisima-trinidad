import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";

// The Presupuesto's tables on an isolated Postgres with every migration
// (minus the two that need Supabase's storage and pg_cron): who reads and
// who writes the price list and the promotions, and that each clinic keeps
// its own. No production connection or real records are used.
const db = new PGlite({ extensions: { unaccent } });
const id = (n) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
const SKIP = ["avatars_storage", "whatsapp_reminder_schedule"];

const OWNER = id(1); // platform administrator, working in the main clinic
const ADMIN_A = id(2);
const STAFF_A = id(3);
const DOCTOR_A = id(4);
const ADMIN_B = id(11);

let A;
let B;

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

async function fails(sql, params, pattern) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(sql, params), pattern);
  await db.exec("rollback to savepoint expected_failure");
}

/** Runs `fn` as a signed-in member; what it writes stays when `keep`. */
async function as(user, fn, keep = false) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user })]);
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec(keep ? "commit" : "rollback");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

const setPrices = (changes) => one("select public.set_lab_prices($1::jsonb) as n", [JSON.stringify(changes)]);
const priceList = async () =>
  Object.fromEntries((await all("select kind || ':' || item as k, price_usd::text as p from public.lab_prices order by 1")).map((r) => [r.k, r.p]));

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
  assert.ok(files.some((f) => f.includes("lab_quotes")), "the Presupuesto migration is there");
  for (const file of files) await db.exec(await readFile(new URL(file, dir), "utf8"));

  A = (await one("select id from public.clinics where is_primary")).id;
  await db.exec(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'carlos@cmisantisimatrinidad.com'), ('${ADMIN_A}', 'admin-a@test'),
      ('${STAFF_A}', 'staff-a@test'), ('${DOCTOR_A}', 'doctor-a@test'), ('${ADMIN_B}', 'admin-b@test');
    insert into public.platform_admins (user_id) values ('${OWNER}');
    update public.profiles set clinic_id = '${A}', role = 'admin' where id in ('${OWNER}', '${ADMIN_A}');
    update public.profiles set clinic_id = '${A}', role = 'staff' where id = '${STAFF_A}';
    update public.profiles set clinic_id = '${A}', role = 'doctor' where id = '${DOCTOR_A}';
  `);
  // A partner clinic: no laboratory to begin with.
  B = (await one("insert into public.clinics (slug, name, features) values ('socio', 'Socio', '{booking,accounting}') returning id")).id;
  await db.exec(`update public.profiles set clinic_id = '${B}', role = 'admin' where id = '${ADMIN_B}'`);
});

after(() => db.close());

test("an administrator saves the price list in one go; the last change of an item wins", async () => {
  await as(
    ADMIN_A,
    async () => {
      const saved = await setPrices([
        { kind: "panel", item: "hematologia_completa", price_usd: 8 },
        { kind: "test", item: "glicemia", price_usd: 3.5 },
        { kind: "test", item: "glicemia", price_usd: 4 },
        { kind: "test", item: "tsh", price_usd: 12.25 },
      ]);
      assert.equal(saved.n, 3);
      assert.deepEqual(await priceList(), { "panel:hematologia_completa": "8.00", "test:glicemia": "4.00", "test:tsh": "12.25" });
      const row = await one("select clinic_id, updated_by from public.lab_prices where item = 'tsh'");
      assert.deepEqual(row, { clinic_id: A, updated_by: ADMIN_A });

      // An unchanged price is not rewritten; a null price takes it away.
      const second = await setPrices([
        { kind: "test", item: "glicemia", price_usd: 4 },
        { kind: "test", item: "tsh", price_usd: null },
        { kind: "test", item: "urea" },
      ]);
      assert.equal(second.n, 1);
      assert.deepEqual(await priceList(), { "panel:hematologia_completa": "8.00", "test:glicemia": "4.00" });
    },
    true,
  );
});

test("prices must be well formed, or nothing is saved", async () => {
  await as(ADMIN_A, async () => {
    for (const bad of [
      [{ kind: "test", item: "glicemia", price_usd: -1 }],
      [{ kind: "test", item: "glicemia", price_usd: 1.005 }],
      [{ kind: "test", item: "glicemia", price_usd: 100000 }],
      [{ kind: "test", item: "glicemia", price_usd: "5" }],
      [{ kind: "promo", item: "glicemia", price_usd: 5 }],
      [{ kind: "test", item: "Glicemia; drop", price_usd: 5 }],
      [{ kind: "test", item: "urea", price_usd: 5 }, "x"],
    ]) {
      await fails("select public.set_lab_prices($1::jsonb)", [JSON.stringify(bad)], /Invalid price list/);
    }
    await fails("select public.set_lab_prices($1::jsonb)", ['{"kind":"test"}'], /Invalid price list/);
    assert.equal((await priceList())["test:urea"], undefined);
  });
});

test("every member reads the prices; only administrators change them", async () => {
  for (const member of [STAFF_A, DOCTOR_A]) {
    await as(member, async () => {
      assert.deepEqual(await priceList(), { "panel:hematologia_completa": "8.00", "test:glicemia": "4.00" });
      await fails("select public.set_lab_prices($1::jsonb)", ['[{"kind":"test","item":"urea","price_usd":1}]'], /Only administrators/);
      await fails("insert into public.lab_prices (kind, item, price_usd) values ('test', 'urea', 1)", [], /permission denied/);
      await fails("update public.lab_prices set price_usd = 0", [], /permission denied/);
      await fails("delete from public.lab_prices", [], /permission denied/);
    });
  }
  // A platform administrator inside the clinic is its administrator.
  await as(OWNER, async () => {
    assert.equal((await setPrices([{ kind: "test", item: "urea", price_usd: 3 }])).n, 1);
  });
});

test("promotions: administrators keep them, everyone reads them", async () => {
  const items = JSON.stringify([
    { kind: "panel", item: "hematologia_completa" },
    { kind: "test", item: "glicemia" },
  ]);
  const promo = await as(
    ADMIN_A,
    async () => {
      const row = await one(
        "insert into public.lab_promotions (name, items, price_usd, ends_on) values ('Chequeo anual', $1::jsonb, 10, '2026-12-31') returning id, clinic_id, created_by, active",
        [items],
      );
      assert.equal(row.clinic_id, A);
      assert.equal(row.created_by, ADMIN_A);
      assert.equal(row.active, true);
      await fails("insert into public.lab_promotions (name, items) values (' chequeo ANUAL', $1::jsonb)", [items], /lab_promotions_name_key/);
      for (const bad of ["[]", '[{"kind":"promo","item":"x"}]', '[{"kind":"test"}]', '{"kind":"test","item":"x"}', '["glicemia"]']) {
        await fails("insert into public.lab_promotions (name, items) values ('Mala', $1::jsonb)", [bad], /check constraint/);
      }
      await fails("insert into public.lab_promotions (name, items) values ('X', $1::jsonb)", [items], /check constraint/);
      await fails("insert into public.lab_promotions (name, items, price_usd) values ('Negativa', $1::jsonb, -1)", [items], /check constraint/);
      await fails("insert into public.lab_promotions (name, items, clinic_id) values ('Otra', $1::jsonb, $2)", [items, B], /permission denied/);
      return row;
    },
    true,
  );

  await as(STAFF_A, async () => {
    assert.deepEqual((await all("select name from public.lab_promotions")).map((r) => r.name), ["Chequeo anual"]);
    await fails("insert into public.lab_promotions (name, items) values ('Mía', $1::jsonb)", [items], /row-level security/);
    assert.equal((await db.query("update public.lab_promotions set active = false")).affectedRows, 0);
    assert.equal((await db.query("delete from public.lab_promotions")).affectedRows, 0);
  });

  await as(ADMIN_A, async () => {
    const updated = await db.query("update public.lab_promotions set active = false, price_usd = null where id = $1", [promo.id]);
    assert.equal(updated.affectedRows, 1);
    const row = await one("select active, price_usd, updated_at > created_at as touched from public.lab_promotions where id = $1", [promo.id]);
    assert.deepEqual(row, { active: false, price_usd: null, touched: true });
    await fails("update public.lab_promotions set created_by = $1", [STAFF_A], /permission denied/);
    assert.equal((await db.query("delete from public.lab_promotions where id = $1", [promo.id])).affectedRows, 1);
  });
});

test("another clinic neither reaches these prices nor has them without a laboratory", async () => {
  await as(ADMIN_B, async () => {
    assert.deepEqual(await priceList(), {});
    assert.equal((await all("select * from public.lab_promotions")).length, 0);
    await fails("select public.set_lab_prices($1::jsonb)", ['[{"kind":"test","item":"urea","price_usd":1}]'], /Only administrators/);
  });

  // With the laboratory on, it keeps a price list of its own.
  await db.query("update public.clinics set features = '{booking,accounting,lab}' where id = $1", [B]);
  await as(ADMIN_B, async () => {
    assert.deepEqual(await priceList(), {}, "clinic A's prices stay out of sight");
    assert.equal((await setPrices([{ kind: "test", item: "glicemia", price_usd: 6 }])).n, 1);
    assert.deepEqual(await priceList(), { "test:glicemia": "6.00" });
    const promo = await one(
      "insert into public.lab_promotions (name, items) values ('Chequeo anual', '[{\"kind\":\"test\",\"item\":\"glicemia\"}]') returning clinic_id",
    );
    assert.equal(promo.clinic_id, B, "the same name is free in another clinic");
  });
  await as(ADMIN_A, async () => {
    assert.equal((await priceList())["test:glicemia"], "4.00", "clinic A's price did not move");
  });

  // Switched off again, the clinic's own rows go quiet too.
  await db.query("update public.clinics set features = '{booking,accounting}' where id = $1", [B]);
  await as(ADMIN_B, async () => {
    assert.deepEqual(await priceList(), {});
  });
});

test("visitors reach nothing", async () => {
  await db.exec("begin");
  try {
    await db.exec("set local role anon");
    await fails("select * from public.lab_prices", [], /permission denied/);
    await fails("select * from public.lab_promotions", [], /permission denied/);
    await fails("select public.set_lab_prices('[]'::jsonb)", [], /permission denied/);
  } finally {
    await db.exec("rollback");
  }
});
