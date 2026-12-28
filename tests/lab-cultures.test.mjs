import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { PANEL, TESTS, panelTests } = await import("../src/lib/lab/catalog.ts");
const { ANTIBIOGRAMS, antibiogramTotals } = await import("../src/lib/lab/cultures.ts");
const { applyDictation, missingFromPanels, normalizeDictation, normalizeResult } = await import("../src/lib/lab/dictation.ts");
const { detectMentions } = await import("../src/lib/lab/dictation-detect.ts");
const { DICTATION_SCHEMA, dictationUserTurn } = await import("../src/lib/lab/dictation-prompt.ts");
const { tidyColonyCount } = await import("../src/lib/lab/numbers.ts");
const { isPricedItem, promotionPrice, quote, searchSellable } = await import("../src/lib/lab/quote.ts");
const { addPanel, addTest, parseContent, printedSections, storedSections, tally } = await import("../src/lib/lab/report.ts");
const { searchCatalog, suggestPanels } = await import("../src/lib/lab/search.ts");

const exams = ["urocultivo", "cultivo_uretral", "cultivo_faringeo", "antibiograma"];
const facts = { sex: null, age: null };
const draft = { sections: [], notes: "", requestedBy: "", sampledDay: "2026-12-28", sampledTime: "08:15", patientType: "contado" };
const result = (test, value, category) => ({ test, value, category, check: "ok" });
const apply = (data, report = draft) => applyDictation(report, normalizeDictation(data)).content;
const byTest = (content, key) => content.sections.flatMap((section) => section.rows).find((row) => row.test === key);

test("the catalog, service suggestions, quote and dictation recognize the workbook exams", () => {
  for (const [query, key] of [
    ["urocultivo", "urocultivo"],
    ["cultivo de orina", "urocultivo"],
    ["cultivo de secrecion uretral", "cultivo_uretral"],
    ["cultivo de exudado faringeo", "cultivo_faringeo"],
    ["cultivo de garganta", "cultivo_faringeo"],
    ["antibiograma", "antibiograma"],
  ]) {
    assert.equal(searchCatalog(query, "all").panels[0].key, key);
    assert.equal(searchSellable(query).panels[0].key, key);
    assert.deepEqual(suggestPanels([query]), [key]);
    assert.ok(DICTATION_SCHEMA.properties.panels.items.enum.includes(key));
  }
  assert.deepEqual(suggestPanels(["orina completa"]), ["orina_completa"]);
  assert.equal(searchCatalog("urocultivo", "all").tests.some((test) => test.key === "cultivo"), false);
  assert.ok(isPricedItem("test", "cultivo"), "existing generic cultures keep their price");
  const empty = exams.reduce((sections, key) => addPanel(sections, PANEL[key]), []);
  assert.deepEqual(printedSections(empty), [], "no sample result or normal finding is filled in");
  assert.deepEqual(storedSections(empty), empty);
  assert.ok(!empty.some((s) => s.rows.some((r) => r.test === "gram")), "no vaginal Gram default");
});

test("the urine sheets share one count that preserves zero, scale, qualifiers and units", () => {
  for (const [input, expected] of [
    ["0", "0"], ["cero", "0"], ["100 mil", "100.000"], ["<1000", "< 1.000"],
    ["más de 1.000.000 UFC/mL", "> 1.000.000"], ["más de un millón", "> 1.000.000"],
    ["más de un millón de UFC por mililitro", "> 1.000.000"],
    ["Cero unidades formadoras de colonias por mililitros de orina", "0"],
    ["≥ 10 mil", "≥ 10.000"], ["1,5 millones", "1.500.000"], ["100", "100"],
  ]) {
    assert.equal(tidyColonyCount(input), expected);
    const count = normalizeResult(result("urocultivo_recuento", input));
    assert.deepEqual([count.value, count.unit, count.doubt], [expected, "UFC/mL", null]);
  }
  assert.ok(normalizeResult(result("urocultivo_recuento", "-5")).doubt);
  const negative = normalizeDictation({
    panels: ["urocultivo"],
    results: [result("urocultivo_recuento", "0"), result("urocultivo_resultado", "Sin crecimiento a las 72 horas.")],
  });
  assert.deepEqual(missingFromPanels([], negative), []);
  const { sections } = applyDictation(draft, negative).content;
  assert.deepEqual(printedSections(sections)[0].rows.map((r) => r.value), ["0", "Sin crecimiento a las 72 horas."]);
  assert.deepEqual(tally(sections, facts), { results: 2, empty: 0, within: 0, flagged: [] });
  assert.equal(byTest(apply({ results: [result("urocultivo_recuento", "0")] }), "urocultivo_resultado"), undefined);
  assert.match(TESTS.urocultivo_resultado.options[0], /72 horas/);
  assert.match(TESTS.uretral_resultado.options[0], /48 horas/);
  assert.match(TESTS.faringeo_resultado.options[0], /Flora bacteriana normal de orofaringe/);
});

test("mixed specimens keep separate Gram, germ, notes and susceptibilities through review, correction and save", () => {
  const report = apply({
    panels: exams.slice(0, 3),
    results: [
      result("urocultivo_muestra", "Orina (chorro medio)"),
      result("urocultivo_recuento", ">1000000"),
      result("urocultivo_germen", "Enterobacter cloacae"),
      result("uretral_gram", "Polimorfonucleares escasos."),
      result("faringeo_germen", "Streptococcus del grupo viridans"),
      result("atb_ampicilina", "S", "urocultivo"),
      result("atb_ampicilina", "resistente", "cultivo_faringeo"),
      result("atb_ceftriaxona", "I", "urocultivo"),
      result("atb_linezolid", "R", "urocultivo"),
      result("hematocrito", "38"),
    ],
    section_notes: [{ category: "cultivo_faringeo", note: "Flora bacteriana normal de orofaringe." }],
  });
  assert.equal(byTest(report, "hemoglobina").value, "12,2", "existing calculations still run");
  assert.equal(byTest(report, "urocultivo_recuento").value, "> 1.000.000");
  assert.equal(byTest(report, "urocultivo_germen").value, "Enterobacter cloacae");
  assert.equal(byTest(report, "gram"), undefined);
  assert.equal(byTest(report, "uretral_gram").value, "Polimorfonucleares escasos.");
  assert.equal(report.sections.find((s) => s.category === "cultivo_faringeo").note, "Flora bacteriana normal de orofaringe.");
  assert.equal(byTest(report, "uro_atb_ampicilina").value, "Sensible");
  assert.equal(byTest(report, "faringeo_atb_ampicilina").value, "Resistente");
  assert.equal(byTest(report, "uro_atb_ampicilina").group, "Antibiograma");
  const urine = report.sections.find((s) => s.category === "urocultivo");
  assert.deepEqual(antibiogramTotals(urine.rows), { Sensible: 1, Intermedio: 1, Resistente: 1 });
  const turn = dictationUserTurn({ transcript: "ampicilina resistente", facts, today: draft.sampledDay, now: draft.sampledTime, sections: report.sections });
  assert.match(turn, /- urocultivo: .*atb_ampicilina/);
  assert.doesNotMatch(turn, /uro_atb_|Enterobacter/);
  const corrected = apply({ results: [result("atb_ampicilina", "intermedia", "urocultivo")] }, report);
  assert.equal(byTest(corrected, "uro_atb_ampicilina").id, byTest(report, "uro_atb_ampicilina").id);
  assert.equal(byTest(corrected, "faringeo_atb_ampicilina").value, "Resistente");
  assert.deepEqual(antibiogramTotals(corrected.sections.find((s) => s.category === "urocultivo").rows), { Sensible: 0, Intermedio: 2, Resistente: 1 });
  assert.deepEqual(parseContent(JSON.parse(JSON.stringify(corrected))), { content: corrected });
  assert.deepEqual(storedSections(corrected.sections), corrected.sections);
});

test("both drug lists fit in one report and never suggest an unmeasured result", () => {
  const allowed = DICTATION_SCHEMA.properties.results.items.properties.test.enum;
  for (const key of ["cefaclor", "netromicina", "ceftibuten", "linezolid", "cefoperazona", "meropenem"]) {
    assert.ok(allowed.includes("atb_" + key), key);
  }
  assert.ok(normalizeResult(result("atb_ceftriaxona", "incierto", "microbiologia")).doubt);
  for (const key of exams) {
    const { category } = PANEL[key];
    const drugs = ANTIBIOGRAMS[category];
    assert.equal(new Set(drugs.map((drug) => drug.key)).size, 57);
    const sections = addPanel([], PANEL[key]);
    const manual = addTest(sections, drugs[0].key);
    assert.equal(manual[0].rows.at(-1).value, "");
    const report = apply({
      panels: [key],
      results: ANTIBIOGRAMS.microbiologia.map((drug, i) => result(drug.key, ["S", "I", "R"][i % 3], category)),
    });
    const rows = printedSections(report.sections)[0].rows;
    assert.deepEqual(rows.map((row) => row.test), drugs.map((drug) => drug.key));
    assert.deepEqual(antibiogramTotals(rows), { Sensible: 19, Intermedio: 19, Resistente: 19 });
    assert.deepEqual(parseContent(report), { content: report });
  }
});

test("live dictation distinguishes the specimen, colony count and explicit antibiotic answers", () => {
  assert.deepEqual(detectMentions("Uro cultivo, recuento de colonias más de 1.000.000, antibiograma ampicilina R, ceftriaxona sensible, amikacina intermedia"), [
    { label: "Urocultivo", value: "" },
    { label: "Recuento de colonias", value: "> 1.000.000" },
    { label: "Antibiograma", value: "" },
    { label: "Ampicilina", value: "RESISTENTE" },
    { label: "Ceftriaxona", value: "SENSIBLE" },
    { label: "Amikacina", value: "INTERMEDIO" },
  ]);
  assert.deepEqual(detectMentions("Piperacilina con tazobactam S"), [{ label: "Piperacilina / tazobactam", value: "SENSIBLE" }]);
  assert.deepEqual(detectMentions("Ceftriaxona ese, amikacina erre"), [
    { label: "Ceftriaxona", value: "SENSIBLE" },
    { label: "Amikacina", value: "RESISTENTE" },
  ]);
  assert.deepEqual(detectMentions("Ampicilina no sensible"), [{ label: "Ampicilina", value: "" }]);
  assert.deepEqual(detectMentions("Recuento de colonias >= 10 mil"), [{ label: "Recuento de colonias", value: "≥ 10.000" }]);
  assert.deepEqual(detectMentions("Recuento de colonias ≤ 1000"), [{ label: "Recuento de colonias", value: "≤ 1.000" }]);
  assert.deepEqual(detectMentions("Sin crecimiento después de 48 horas"), []);
});

test("prices and discounts apply to whole cultures without double-counting their components", () => {
  const items = exams.map((item) => ({ kind: "panel", item }));
  const prices = Object.fromEntries(exams.map((key) => [`panel:${key}`, 1500]));
  for (const key of exams) {
    assert.ok(isPricedItem("panel", key));
    for (const part of panelTests(PANEL[key])) assert.equal(isPricedItem("test", part), false);
    for (const drug of ANTIBIOGRAMS[PANEL[key].category]) assert.equal(isPricedItem("test", drug.key), false);
  }
  assert.equal(promotionPrice(prices, { items, priceCents: 5000 }).saving, 1000);
  const lines = items.map((item, i) => ({ ...item, id: String(i), type: "item", override: null }));
  const totals = quote(lines, prices, []);
  assert.equal(totals.total, 6000);
  assert.equal(totals.repeated, 0);
  assert.equal(quote(lines, {}, []).missing, 4);
});
