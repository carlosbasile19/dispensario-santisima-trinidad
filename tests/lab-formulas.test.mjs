import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { applyFormulas } = await import("../src/lib/lab/formulas.ts");
const { addPanel, addTest } = await import("../src/lib/lab/report.ts");
const { PANEL } = await import("../src/lib/lab/catalog.ts");

// Typing over a computed row unlocks it, as the editor's "Editar" and dictation do.
const type = (sections, values) =>
  sections.map((s) => ({ ...s, rows: s.rows.map((r) => (r.test in values ? { ...r, value: values[r.test], derive: null } : r)) }));

const results = (sections) => {
  const out = {};
  for (const row of applyFormulas(sections).flatMap((s) => s.rows)) out[row.test] = row.value;
  return out;
};

const fill = (panel, values) => results(type(addPanel([], PANEL[panel]), values));

// Numbers from the clinic's own printed boletas (Bioquímica I and Hematología completa).
test("LDL and VLDL come out with one decimal, as the clinic prints them", () => {
  const out = fill("perfil_rutina", { glicemia: "91", urea: "35", creatinina: "0,9", colesterol_total: "130", hdl: "31", trigliceridos: "68", acido_urico: "4,2" });
  assert.equal(out.vldl, "13,6");
  assert.equal(out.ldl, "85,4");
});

test("Hb is estimated from the hematocrit and CHCM follows, as on the clinic's boletas", () => {
  // Joel Molina, 11/12/2026: Hto 38 → Hb 12,2 · CHCM 32,0.
  const first = fill("hematologia_completa", { hematocrito: "38", plaquetas: "297.000", leucocitos: "9.700" });
  assert.equal(first.hemoglobina, "12,2");
  assert.equal(first.chcm, "32,0");
  // 18/12/2026: Hto 42 → Hb 13,4 · CHCM 32,0.
  const second = fill("hematologia_completa", { hematocrito: "42" });
  assert.equal(second.hemoglobina, "13,4");
  assert.equal(second.chcm, "32,0");
});

test("VCM and HCM are not invented from the hematocrit", () => {
  const out = fill("hematologia_completa", { hematocrito: "42" });
  assert.equal(out.vcm, "");
  assert.equal(out.hcm, "");
});

test("Without a hematocrit, Hb and CHCM stay empty and are left out of the report", () => {
  const out = fill("hematologia_completa", { plaquetas: "266.000" });
  assert.equal(out.hemoglobina, "");
  assert.equal(out.chcm, "");
});

test("A measured Hb typed over the estimate is kept, and CHCM uses it", () => {
  const out = fill("hematologia_completa", { hemoglobina: "12,2", hematocrito: "38" });
  assert.equal(out.hemoglobina, "12,2");
  assert.equal(out.chcm, "32,1");
});

test("CHCM is computed whichever of CHCM and Hb comes first in the report", () => {
  let sections = addTest([], "chcm");
  sections = addTest(sections, "hematocrito");
  sections = addTest(sections, "hemoglobina");
  assert.deepEqual(
    sections[0].rows.map((r) => r.test),
    ["chcm", "hematocrito", "hemoglobina"],
  );
  const out = results(type(sections, { hematocrito: "42" }));
  assert.equal(out.hemoglobina, "13,4");
  assert.equal(out.chcm, "32,0");
});

test("Reports saved before Hb was computed keep their typed (or empty) Hb", () => {
  const sections = addPanel([], PANEL.hematologia_completa).map((s) => ({
    ...s,
    rows: s.rows.map((r) => (r.test === "hemoglobina" ? { ...r, derive: null } : r)),
  }));
  const out = results(type(sections, { hematocrito: "42" }));
  assert.equal(out.hemoglobina, "");
  assert.equal(out.chcm, "");
});

test("LDL is left empty when triglycerides pass 400 (Friedewald does not apply)", () => {
  const out = fill("perfil_lipidico", { colesterol_total: "300", hdl: "40", trigliceridos: "450" });
  assert.equal(out.ldl, "");
  assert.equal(out.vldl, "90,0");
});
