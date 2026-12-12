import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const {
  SOLD_PANELS,
  SOLD_TESTS,
  isPricedItem,
  itemPrice,
  panelSeparately,
  parseItems,
  promotionPrice,
  quote,
  quoteText,
  searchSellable,
  isOffered,
} = await import("../src/lib/lab/quote.ts");
const { PANEL, panelTests } = await import("../src/lib/lab/catalog.ts");

const promo = (fields) => ({ id: "p1", name: "Chequeo", description: null, items: [], priceCents: null, endsOn: null, active: true, ...fields });
let n = 0;
const item = (kind, key, override = null) => ({ id: `l${++n}`, type: "item", kind, item: key, override });

test("only exams sold on their own take a price", () => {
  const sold = new Set(SOLD_TESTS.map((t) => t.key));
  assert.ok(sold.has("glicemia") && sold.has("hemoglobina") && sold.has("sangre_oculta"));
  assert.ok(!sold.has("ldl") && !sold.has("chcm") && !sold.has("inr"), "computed results come with their profile");
  assert.ok(!sold.has("orina_aspecto") && !sold.has("heces_color") && !sold.has("pt_control"), "parts of a whole exam");
  assert.ok(isPricedItem("panel", "orina_completa"));
  assert.ok(isPricedItem("test", "glicemia"));
  assert.ok(!isPricedItem("test", "orina_aspecto"));
  assert.ok(!isPricedItem("panel", "no_existe"));
  assert.ok(!isPricedItem("panel", "__proto__") && !isPricedItem("test", "constructor"));
  assert.ok(!isPricedItem("promo", "glicemia"));
  assert.ok(!isPricedItem("panel", "glicemia"), "a one-exam profile is priced as the exam");
  const titles = [...SOLD_PANELS.map((p) => p.title), ...SOLD_TESTS.map((t) => t.label)];
  assert.deepEqual(titles.filter((t, i) => titles.indexOf(t) !== i), [], "no two priced items share a name");
});

test("a profile costs its own price, or the sum of its exams when all have one", () => {
  const lipids = ["colesterol_total", "hdl", "trigliceridos"]; // LDL and VLDL are computed
  const prices = Object.fromEntries(lipids.map((t) => [`test:${t}`, 300]));
  assert.deepEqual(itemPrice(prices, { kind: "panel", item: "perfil_lipidico" }), { cents: 900, from: "sum" });
  assert.deepEqual(itemPrice({ ...prices, "panel:perfil_lipidico": 700 }, { kind: "panel", item: "perfil_lipidico" }), { cents: 700, from: "list" });
  const missingHdl = { ...prices };
  delete missingHdl["test:hdl"];
  assert.equal(itemPrice(missingHdl, { kind: "panel", item: "perfil_lipidico" }), null);
  assert.deepEqual(panelSeparately(missingHdl, "perfil_lipidico"), { cents: 600, priced: 2, total: 3 });
  assert.equal(itemPrice({}, { kind: "panel", item: "orina_completa" }), null, "an urine exam is only sold whole");
  assert.deepEqual(itemPrice({ "test:glicemia": 0 }, { kind: "test", item: "glicemia" }), { cents: 0, from: "list" }, "free is a price");
});

test("a promotion shows what it saves", () => {
  const prices = { "panel:hematologia_completa": 1000, "panel:perfil_rutina": 2000, "panel:orina_completa": 500 };
  const items = [
    { kind: "panel", item: "hematologia_completa" },
    { kind: "panel", item: "perfil_rutina" },
    { kind: "panel", item: "orina_completa" },
  ];
  assert.deepEqual(promotionPrice(prices, { items, priceCents: 2500 }), { cents: 2500, regular: 3500, missing: 0, saving: 1000, percent: 29 });
  assert.deepEqual(promotionPrice(prices, { items, priceCents: null }), { cents: 3500, regular: 3500, missing: 0, saving: 0, percent: 0 });
  assert.deepEqual(promotionPrice({}, { items, priceCents: 2500 }), { cents: 2500, regular: null, missing: 3, saving: 0, percent: 0 });
  assert.deepEqual(promotionPrice({}, { items, priceCents: null }), { cents: null, regular: null, missing: 3, saving: 0, percent: 0 });
  assert.equal(promotionPrice(prices, { items, priceCents: 4000 }).saving, 0, "dearer than separately: no saving");
});

test("promotions are offered while active and until their last day", () => {
  assert.ok(isOffered({ active: true, endsOn: null }, "2026-12-12"));
  assert.ok(isOffered({ active: true, endsOn: "2026-12-12" }, "2026-12-12"));
  assert.ok(!isOffered({ active: true, endsOn: "2026-12-11" }, "2026-12-12"));
  assert.ok(!isOffered({ active: false, endsOn: null }, "2026-12-12"));
});

test("a quote adds lines, promotions, changed prices and free concepts", () => {
  const prices = { "panel:hematologia_completa": 1000, "panel:perfil_rutina": 2000, "test:vdrl": 450, "test:hiv": 800 };
  const chequeo = promo({ items: [{ kind: "panel", item: "hematologia_completa" }, { kind: "test", item: "vdrl" }], priceCents: 1200 });
  const totals = quote(
    [
      { id: "a", type: "promo", promo: "p1", override: null },
      item("panel", "perfil_rutina"),
      item("test", "hiv", 600),
      item("test", "tsh"),
      { id: "b", type: "custom", label: "Toma a domicilio", override: 500 },
    ],
    prices,
    [chequeo],
  );
  assert.deepEqual(
    totals.lines.map((l) => [l.title, l.cents, l.regular, l.from]),
    [
      ["Chequeo", 1200, 1450, "promo"],
      ["Perfil de rutina", 2000, null, "list"],
      ["HIV", 600, null, "manual"],
      ["TSH ultrasensible", null, null, null],
      ["Toma a domicilio", 500, null, "manual"],
    ],
  );
  assert.equal(totals.total, 4300);
  assert.equal(totals.savings, 250);
  assert.equal(totals.subtotal, 4550);
  assert.equal(totals.missing, 1);
  assert.equal(totals.repeated, 0);
});

test("a quote points out exams it already has", () => {
  const totals = quote(
    [item("panel", "perfil_rutina"), item("test", "glicemia"), item("panel", "perfil_lipidico"), item("panel", "hematologia_completa")],
    {},
    [],
  );
  const [, glicemia, lipidico, hematologia] = totals.lines;
  assert.deepEqual(glicemia.repeats, { title: "Perfil de rutina", count: 1, all: true });
  assert.deepEqual(lipidico.repeats, { title: "Perfil de rutina", count: new Set(panelTests(PANEL.perfil_lipidico)).size, all: true });
  assert.equal(hematologia.repeats, null);
  assert.equal(totals.repeated, 2);

  const partial = quote([item("panel", "gli_urea_crea"), item("panel", "perfil_diabetico")], {}, []);
  assert.deepEqual(partial.lines[1].repeats, { title: "Glicemia, urea y creatinina", count: 1, all: false });
});

test("a promotion that no longer exists stays in the quote without a price", () => {
  const totals = quote([{ id: "x", type: "promo", promo: "gone", override: null }], {}, []);
  assert.equal(totals.lines[0].cents, null);
  assert.equal(totals.lines[0].detail, "Ya no existe");
  assert.equal(totals.total, 0);
});

test("the WhatsApp text carries every line, the total and the bolívares", () => {
  const prices = { "panel:hematologia_completa": 1000, "panel:perfil_rutina": 2000 };
  const chequeo = promo({ name: "Chequeo anual", items: [{ kind: "panel", item: "hematologia_completa" }, { kind: "panel", item: "perfil_rutina" }], priceCents: 2500 });
  const totals = quote([{ id: "a", type: "promo", promo: "p1", override: null }, item("test", "tsh")], prices, [chequeo]);
  const text = quoteText({ totals, clinic: "Santísima Trinidad", patient: " Ana Pérez ", day: "12 dic 2026", bolivares: "Bs. 6.250,00 a la tasa BCV de hoy (250,00)" });
  assert.match(text, /^\*Presupuesto de laboratorio\*\nSantísima Trinidad\n12 dic 2026\nPaciente: Ana Pérez\n/);
  assert.match(text, /• Chequeo anual: \$ 25,00 \(antes \$ 30,00\)/);
  assert.match(text, /• TSH ultrasensible: por confirmar/);
  assert.match(text, /Ahorro por promociones: \$ 5,00/);
  assert.match(text, /\*Total: \$ 25,00\*\nBs\. 6\.250,00/);
  assert.match(text, /Un examen por confirmar/);
});

test("stored promotion items keep only what the catalog has, once", () => {
  assert.deepEqual(
    parseItems([
      { kind: "panel", item: "perfil_rutina" },
      { kind: "panel", item: "perfil_rutina" },
      { kind: "test", item: "ldl" },
      { kind: "test", item: "glicemia" },
      { kind: "panel", item: "borrado" },
      "x",
      null,
    ]),
    [
      { kind: "panel", item: "perfil_rutina" },
      { kind: "test", item: "glicemia" },
    ],
  );
  assert.deepEqual(parseItems("nope"), []);
});

test("searching finds profiles and exams sold on their own", () => {
  const { panels, tests } = searchSellable("hematologia");
  assert.ok(panels.some((p) => p.key === "hematologia_completa"));
  assert.ok(tests.every((t) => t.key !== "chcm"));
  assert.equal(searchSellable("aspecto").tests.length, 0, "parts of the urine exam are not offered alone");
  assert.ok(searchSellable("glucosa").tests.some((t) => t.key === "glicemia"), "keywords match");
  const thyroid = searchSellable("", "tiroides");
  assert.ok(thyroid.panels.length > 0 && thyroid.tests.every((t) => t.category === "tiroides"));
});
