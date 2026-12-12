import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { applyFormulas } = await import("../src/lib/lab/formulas.ts");
const { addPanel } = await import("../src/lib/lab/report.ts");
const { PANEL } = await import("../src/lib/lab/catalog.ts");

const fill = (panel, values) => {
  const sections = addPanel([], PANEL[panel]);
  const typed = sections.map((s) => ({ ...s, rows: s.rows.map((r) => (r.test in values ? { ...r, value: values[r.test] } : r)) }));
  const out = {};
  for (const row of applyFormulas(typed).flatMap((s) => s.rows)) out[row.test] = row.value;
  return out;
};

// Numbers from the clinic's own printed boletas (Bioquímica I and Hematología completa).
test("LDL and VLDL come out with one decimal, as the clinic prints them", () => {
  const out = fill("perfil_rutina", { glicemia: "91", urea: "35", creatinina: "0,9", colesterol_total: "130", hdl: "31", trigliceridos: "68", acido_urico: "4,2" });
  assert.equal(out.vldl, "13,6");
  assert.equal(out.ldl, "85,4");
});

test("CHCM comes from hemoglobin and hematocrit", () => {
  const out = fill("hematologia_completa", { hemoglobina: "12,2", hematocrito: "38" });
  assert.equal(out.chcm, "32,1");
});

test("LDL is left empty when triglycerides pass 400 (Friedewald does not apply)", () => {
  const out = fill("perfil_lipidico", { colesterol_total: "300", hdl: "40", trigliceridos: "450" });
  assert.equal(out.ldl, "");
  assert.equal(out.vldl, "90,0");
});
