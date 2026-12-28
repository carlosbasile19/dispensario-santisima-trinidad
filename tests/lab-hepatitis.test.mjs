import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { PANEL, TESTS, panelTests } = await import("../src/lib/lab/catalog.ts");
const { applyDictation, missingFromPanels, normalizeDictation } = await import("../src/lib/lab/dictation.ts");
const { detectMentions } = await import("../src/lib/lab/dictation-detect.ts");
const { DICTATION_SCHEMA } = await import("../src/lib/lab/dictation-prompt.ts");
const { itemPrice, quote, searchSellable } = await import("../src/lib/lab/quote.ts");
const { addPanel, addTest, canPairRows, groupRows, parseContent, printedSections, storedSections, tally } = await import("../src/lib/lab/report.ts");
const { searchCatalog, suggestPanels } = await import("../src/lib/lab/search.ts");

const markers = ["hbsag", "anti_hbc", "hepatitis_a_igg", "hepatitis_a_igm", "hepatitis_c_igm"];
const profiles = [
  ["Hep A-B", "hepatitis_ab", markers.slice(0, 4)],
  ["Hep A-B-C", "hepatitis_abc", markers],
  ["hep-chagas", "hepatitis_chagas", [...markers, "chagas"]],
];
const draft = { sections: [], notes: "", requestedBy: "", sampledDay: "2026-12-28", sampledTime: "08:15", patientType: "contado" };
const facts = { sex: null, age: null };

test("the three workbook profiles open blank in B, A, C order and share the existing Chagas test", () => {
  for (const [sheet, key, tests] of profiles) {
    assert.equal(searchCatalog(sheet, "all").panels[0].key, key);
    assert.equal(searchSellable(sheet).panels[0].key, key);
    assert.deepEqual(suggestPanels([sheet]), [key]);
    assert.ok(DICTATION_SCHEMA.properties.panels.items.enum.includes(key));
    assert.deepEqual(panelTests(PANEL[key]), tests);
    const sections = addPanel([], PANEL[key]);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].category, "inmunologia");
    assert.deepEqual(sections[0].rows.map((r) => r.test), tests);
    assert.deepEqual(printedSections(sections), []);
    assert.equal(tally(sections, facts).empty, tests.length);
    assert.deepEqual(storedSections(sections), sections);
  }
  const groups = groupRows(addPanel([], PANEL.hepatitis_chagas)[0].rows);
  assert.deepEqual(groups.map((g) => g.title), [
    "Marcadores virales para hepatitis B", "Marcadores virales para hepatitis A", "Marcadores virales para hepatitis C", "Otros",
  ]);
  assert.ok(groups.every((g) => !canPairRows(g.rows)), "one line per marker on the boleta and PDF");
});

test("single markers are searchable separately from the liver chemistry profile and quantitative immunoglobulins", () => {
  assert.deepEqual(searchCatalog("HEPATITIS", "all").tests.map((t) => t.key), markers);
  assert.equal(searchCatalog("marcadores hepáticos", "inmunologia").panels.length, 3);
  for (const [name, key] of [
    ["Antígeno Australia", "hbsag"], ["HBsAg", "hbsag"], ["anti-core", "anti_hbc"], ["Anti-HBc.", "anti_hbc"],
    ["HEPATITIS A (Ig G)", "hepatitis_a_igg"], ["Hepatitis A IgM", "hepatitis_a_igm"], ["Hep C (Ig M)", "hepatitis_c_igm"],
    ["Chagas", "chagas"], ["Machado Guerreiro", "chagas"],
  ]) {
    for (const { panels, tests } of [searchCatalog(name, "all"), searchSellable(name)]) {
      assert.deepEqual(panels, [], name);
      assert.deepEqual(tests.map((t) => t.key), [key], name);
    }
    assert.deepEqual(TESTS[key].options, ["NEGATIVO", "POSITIVO"]);
    assert.ok(DICTATION_SCHEMA.properties.results.items.properties.test.enum.includes(key));
  }
  assert.deepEqual(suggestPanels(["Chagas", "Hepatitis A IgM", "HBsAg", "Perfil hepático"]), ["perfil_hepatico"]);
  assert.deepEqual(searchSellable("Hepatitis B").panels, []);
  assert.deepEqual(searchSellable("Hepatitis B").tests.map((t) => t.key), ["hbsag", "anti_hbc"]);
});

test("adding a larger panel preserves answers and does not invent negatives, ranges or duplicate rows", () => {
  const dictation = normalizeDictation({
    panels: ["hepatitis_ab"],
    results: [{ test: "hbsag", value: "negativo." }, { test: "hepatitis_a_igg", value: "positivo" }],
  });
  assert.deepEqual(missingFromPanels([], dictation)[0].tests, [TESTS.anti_hbc.label, "Hepatitis A IgM"]);
  const { content } = applyDictation(draft, dictation);
  const expanded = addPanel(addTest(content.sections, "chagas"), PANEL.hepatitis_chagas);
  assert.equal(expanded[0].rows.length, 6);
  assert.deepEqual(expanded[0].rows.slice(0, 4), content.sections[0].rows);
  assert.deepEqual(tally(expanded, facts), { results: 2, within: 0, flagged: [], empty: 4 });
  assert.deepEqual(printedSections(expanded)[0].rows.map((r) => [r.test, r.value, r.unit]), [
    ["hbsag", "NEGATIVO", ""], ["hepatitis_a_igg", "POSITIVO", ""],
  ]);
  const report = { ...content, sections: expanded };
  assert.deepEqual(parseContent(JSON.parse(JSON.stringify(report))), { content: report });
});

test("a follow-up dictation preserves marker identity and separates other serology findings", () => {
  const initial = { ...draft, sections: addPanel([], PANEL.hepatitis_ab) };
  const { content } = applyDictation(initial, normalizeDictation({
    results: [
      { test: "hepatitis_a_igm", value: "positivo" }, { test: "hepatitis_c_igm", value: "negativo" },
      { test: "hiv", value: "negativo" }, { test: "igm", value: "120" },
    ],
  }));
  const [serology, antibodies] = printedSections(content.sections);
  assert.deepEqual(groupRows(serology.rows).map(({ title, rows }) => [title, rows[0].value]), [
    ["Marcadores virales para hepatitis A", "POSITIVO"], ["Marcadores virales para hepatitis C", "NEGATIVO"], ["Otros", "NEGATIVO"],
  ]);
  assert.equal(antibodies.rows[0].unit, "mg/dL");
  assert.equal(antibodies.rows[0].value, "120");
});

test("live mentions distinguish anti-core and all three hepatitis immunoglobulin results", () => {
  const text = "HBsAg negativo, anti core positivo, hepatitis A IgG positivo, hepatitis A Ig M negativo, Hep C IgM no reactivo, Machado Guerreiro negativo";
  const values = ["NEGATIVO", "POSITIVO", "POSITIVO", "NEGATIVO", "NO REACTIVO", "NEGATIVO"];
  assert.deepEqual(detectMentions(text), [...markers, "chagas"].map((key, i) => ({ label: TESTS[key].label, value: values[i] })));
  assert.deepEqual(detectMentions("antígeno Australia negativo, anti-HBc positivo"), detectMentions("HBsAg negativo, anticore positivo"));
});

test("quotes can price profiles or individual markers and detect overlapping exams", () => {
  const prices = Object.fromEntries(markers.map((test) => [`test:${test}`, 500]));
  const line = (kind, item) => ({ id: item, type: "item", kind, item, override: null });
  const profile = line("panel", "hepatitis_abc");
  assert.deepEqual(itemPrice(prices, profile), { cents: 2500, from: "sum" });
  assert.equal(itemPrice(prices, line("panel", "hepatitis_chagas")), null);
  const totals = quote([profile, line("test", "anti_hbc")], { ...prices, "panel:hepatitis_abc": 2000 }, []);
  assert.equal(totals.lines[0].cents, 2000);
  assert.deepEqual(totals.lines[1].repeats, { title: PANEL.hepatitis_abc.title, count: 1, all: true });
});
