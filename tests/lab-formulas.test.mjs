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

// The clinic's workbook types only the Hto; Hb, VCM, HCM and CHCM come from it.
test("Hb, VCM, HCM and CHCM come from the hematocrit, as on the clinic's boletas", () => {
  // Joel Molina, 11/12/2026.
  const first = fill("hematologia_completa", { hematocrito: "38", plaquetas: "297.000", leucocitos: "9.700" });
  assert.deepEqual([first.hemoglobina, first.vcm, first.hcm, first.chcm], ["12,2", "86,8", "26,8", "32,0"]);
  // 18/12/2026.
  const second = fill("hematologia_completa", { hematocrito: "42", plaquetas: "266.000", leucocitos: "9.800" });
  assert.deepEqual([second.hemoglobina, second.vcm, second.hcm, second.chcm], ["13,4", "87,4", "27,0", "32,0"]);
});

test("Counted red cells replace the sheet's estimate in VCM and HCM", () => {
  let sections = addPanel([], PANEL.hematologia_completa);
  sections = addTest(sections, "globulos_rojos");
  const out = results(type(sections, { hematocrito: "42", globulos_rojos: "4,8" }));
  assert.equal(out.vcm, "87,5");
  assert.equal(out.hcm, "28,0");
});

test("Without a hematocrit, Hb, VCM, HCM and CHCM stay empty and are left out of the report", () => {
  const out = fill("hematologia_completa", { plaquetas: "266.000" });
  assert.deepEqual([out.hemoglobina, out.vcm, out.hcm, out.chcm], ["", "", "", ""]);
});

test("A measured Hb typed over the estimate is kept, and CHCM and HCM use it", () => {
  const out = fill("hematologia_completa", { hemoglobina: "12,2", hematocrito: "38" });
  assert.equal(out.hemoglobina, "12,2");
  assert.equal(out.chcm, "32,1");
  assert.equal(out.hcm, "26,9");
  assert.equal(out.vcm, "86,8");
});

test("A VCM or HCM typed by hand is kept", () => {
  const out = fill("hematologia_completa", { hematocrito: "42", vcm: "90", hcm: "29,5" });
  assert.equal(out.vcm, "90");
  assert.equal(out.hcm, "29,5");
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

test("Reports saved before Hb, VCM and HCM were computed keep those rows as they were", () => {
  const before = new Set(["hemoglobina", "vcm", "hcm"]);
  const sections = addPanel([], PANEL.hematologia_completa).map((s) => ({
    ...s,
    rows: s.rows.map((r) => (before.has(r.test) ? { ...r, derive: null } : r)),
  }));
  const out = results(type(sections, { hematocrito: "42" }));
  assert.deepEqual([out.hemoglobina, out.vcm, out.hcm, out.chcm], ["", "", "", ""]);
});

test("LDL is left empty when triglycerides pass 400 (Friedewald does not apply)", () => {
  const out = fill("perfil_lipidico", { colesterol_total: "300", hdl: "40", trigliceridos: "450" });
  assert.equal(out.ldl, "");
  assert.equal(out.vldl, "90,0");
});
