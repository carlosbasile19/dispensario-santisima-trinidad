// Results the laboratory computes from others, as the clinic's spreadsheets
// did (Hb, VCM and HCM estimated from the Hto, CHCM = Hb × 100 / Hto, LDL by
// Friedewald, bilirrubina indirecta = total − directa…). A computed row stays
// editable: the bioanalyst can unlock it and type another value.

import { formatNumber, parseResult } from "./numbers";
import type { FormulaKey, ReportSection } from "./types";

type Values = (key: string) => number | null;

type Formula = {
  /** The tests it needs, by catalog key. */
  needs: readonly string[];
  /** How the editor explains it. */
  label: string;
  compute: (v: Values) => number | null;
  /**
   * The results that bring this row into a report by themselves when a
   * dictation fills them (see addComputedRows in dictation.ts). Left out: the
   * tests it needs, through the computed ones (Hto for CHCM). null: only on a
   * report that already has the row, from its panel.
   */
  addedWith?: readonly string[] | null;
};

const ratio = (a: number | null, b: number | null) => (a !== null && b !== null && b !== 0 ? a / b : null);

export const FORMULAS: Record<FormulaKey, Formula> = {
  // The clinic's estimate. Its sheet feeds the unrounded figure to CHCM, so
  // Hto 38 prints Hb 12,2 and CHCM 32,0 (not the 32,1 of 12,2 / 38).
  hemoglobina: { needs: ["hematocrito"], label: "Estimada con el Hto: Hto × 0,315 + 0,2", compute: (v) => estimate(v("hematocrito")) },
  chcm: { needs: ["hemoglobina", "hematocrito"], label: "Hb × 100 / Hto", compute: (v) => scale(ratio(v("hemoglobina"), v("hematocrito")), 100) },
  // With a counted red cell figure (millones/mm³) the textbook index; without
  // one, the clinic's sheet ("Proyecto Boleta", hoja hem): Hto 38 → 86,8 · 26,8.
  vcm: {
    needs: ["hematocrito"],
    label: "Como la hoja: Hto / (Hto × 110.000 + 355.000) × 10⁷ + 3 · con glóbulos rojos contados: Hto × 10 / GR",
    compute: (v) => {
      const hto = v("hematocrito");
      const counted = v("globulos_rojos");
      if (counted !== null) return scale(ratio(hto, counted), 10);
      const cells = estimatedRedCells(hto);
      return hto !== null && cells !== null ? (hto / cells) * 1e7 + 3 : null;
    },
  },
  hcm: {
    needs: ["hemoglobina", "hematocrito"],
    label: "Como la hoja: Hb / (Hto × 110.000 + 355.000) × 10⁷ · con glóbulos rojos contados: Hb × 10 / GR",
    compute: (v) => {
      const hb = v("hemoglobina");
      const counted = v("globulos_rojos");
      if (counted !== null) return scale(ratio(hb, counted), 10);
      const cells = estimatedRedCells(v("hematocrito"));
      return hb !== null && cells !== null ? (hb / cells) * 1e7 : null;
    },
  },
  katz: {
    needs: ["vsg_1", "vsg_2"],
    label: "(VSG 1.ª h + VSG 2.ª h / 2) / 2",
    compute: (v) => {
      const first = v("vsg_1");
      const second = v("vsg_2");
      return first !== null && second !== null ? (first + second / 2) / 2 : null;
    },
  },
  // Printed with the whole lipid profile, not beside triglicéridos alone ("Glicemia, colesterol y triglicéridos" has no VLDL).
  vldl: {
    needs: ["trigliceridos"],
    label: "Triglicéridos / 5",
    compute: (v) => scale(v("trigliceridos"), 1 / 5),
    addedWith: ["colesterol_total", "hdl", "trigliceridos"],
  },
  ldl: {
    needs: ["colesterol_total", "hdl", "trigliceridos"],
    label: "Colesterol total − HDL − triglicéridos / 5 (Friedewald; no aplica con triglicéridos sobre 400)",
    compute: (v) => {
      const total = v("colesterol_total");
      const hdl = v("hdl");
      const tg = v("trigliceridos");
      if (total === null || hdl === null || tg === null || tg > 400) return null;
      return total - hdl - tg / 5;
    },
  },
  bilirrubina_indirecta: {
    needs: ["bilirrubina_total", "bilirrubina_directa"],
    label: "Bilirrubina total − directa",
    compute: (v) => difference(v("bilirrubina_total"), v("bilirrubina_directa")),
  },
  globulina: { needs: ["proteinas_totales", "albumina"], label: "Proteínas totales − albúmina", compute: (v) => difference(v("proteinas_totales"), v("albumina")) },
  relacion_ag: {
    needs: ["proteinas_totales", "albumina"],
    label: "Albúmina / globulina",
    compute: (v) => ratio(v("albumina"), difference(v("proteinas_totales"), v("albumina"))),
  },
  // The risk indices come with the "Riesgo cardíaco" panel, never with the lipid profile alone.
  indice_ct_hdl: { needs: ["colesterol_total", "hdl"], label: "Colesterol total / HDL", compute: (v) => ratio(v("colesterol_total"), v("hdl")), addedWith: null },
  indice_ldl_hdl: {
    needs: ["colesterol_total", "hdl", "trigliceridos"],
    label: "LDL / HDL",
    compute: (v) => ratio(v("ldl") ?? FORMULAS.ldl.compute(v), v("hdl")),
    addedWith: null,
  },
  pt_razon: { needs: ["pt_paciente", "pt_control"], label: "Tiempo paciente / tiempo control", compute: (v) => ratio(v("pt_paciente"), v("pt_control")) },
  pt_actividad: {
    needs: ["pt_control", "pt_paciente"],
    label: "(Control − 7,2) / (paciente − 7,2) × 100",
    compute: (v) => {
      const control = v("pt_control");
      const patient = v("pt_paciente");
      if (control === null || patient === null || patient <= 7.2) return null;
      return ((control - 7.2) / (patient - 7.2)) * 100;
    },
  },
  inr: {
    needs: ["pt_paciente", "pt_control", "isi"],
    label: "(Paciente / control) elevado al ISI",
    compute: (v) => {
      const r = ratio(v("pt_paciente"), v("pt_control"));
      const isi = v("isi");
      return r !== null && isi !== null ? r ** isi : null;
    },
  },
  psa_indice: { needs: ["psa_libre", "psa_total"], label: "PSA libre / PSA total × 100", compute: (v) => scale(ratio(v("psa_libre"), v("psa_total")), 100) },
  tibc: {
    needs: ["hierro", "hierro_insaturado"],
    label: "Hierro sérico + hierro insaturado",
    compute: (v) => {
      const iron = v("hierro");
      const unsaturated = v("hierro_insaturado");
      return iron !== null && unsaturated !== null ? iron + unsaturated : null;
    },
  },
  saturacion_transferrina: {
    needs: ["hierro", "hierro_insaturado"],
    label: "Hierro sérico / TIBC × 100",
    compute: (v) => {
      const iron = v("hierro");
      const unsaturated = v("hierro_insaturado");
      return iron !== null && unsaturated !== null ? scale(ratio(iron, iron + unsaturated), 100) : null;
    },
  },
};

/**
 * Formulas that estimate from the hematocrit with figures fitted to people:
 * a pet's report types these results instead (see withPetReferences).
 */
export const HUMAN_ESTIMATES: ReadonlySet<string> = new Set<FormulaKey>(["hemoglobina", "vcm", "hcm"]);

function scale(value: number | null, factor: number) {
  return value === null ? null : value * factor;
}

function difference(a: number | null, b: number | null) {
  if (a === null || b === null) return null;
  return Math.max(0, a - b);
}

function estimate(hematocrit: number | null) {
  return hematocrit === null ? null : hematocrit * 0.315 + 0.2;
}

/** The sheet's red cell count (per mm³) when none was counted: Hto × 100.000 + 10 % + 355.000. */
function estimatedRedCells(hematocrit: number | null) {
  return hematocrit === null || hematocrit <= 0 ? null : hematocrit * 110000 + 355000;
}

/** Computed results feeding others (Hb → CHCM) chain at most this deep. */
const CHAIN_DEPTH = 3;

/**
 * Fills in every computed row from the typed results. Rows whose formula
 * lacks a result are left empty. Answers new sections only when something
 * changed, so a React state update can skip a re-render.
 */
export function applyFormulas(sections: ReportSection[]): ReportSection[] {
  const typed = new Map<string, number | null>();
  for (const section of sections) {
    for (const row of section.rows) {
      if (row.test && !row.derive) typed.set(row.test, parseResult(row.value));
    }
  }
  const computed = new Map<string, number | null>();
  const values: Values = (key) => (typed.has(key) ? (typed.get(key) ?? null) : (computed.get(key) ?? null));

  // Unrounded, so a computed result feeds the next formula as the sheets did,
  // and in passes, so it does not matter which row comes first in the report.
  const derived = sections.flatMap((section) => section.rows.filter((row) => row.derive && row.test));
  for (let pass = 0; pass < CHAIN_DEPTH; pass++) {
    for (const row of derived) computed.set(row.test as string, FORMULAS[row.derive as FormulaKey].compute(values));
  }

  let changed = false;
  const next = sections.map((section) => {
    let sectionChanged = false;
    const rows = section.rows.map((row) => {
      if (!row.derive) return row;
      const result = FORMULAS[row.derive].compute(values);
      const value = result === null || !Number.isFinite(result) ? "" : formatNumber(result, row.decimals ?? 1);
      if (value === row.value) return row;
      sectionChanged = true;
      return { ...row, value };
    });
    if (!sectionChanged) return section;
    changed = true;
    return { ...section, rows };
  });
  return changed ? next : sections;
}

/**
 * The clinic's estimate of hemoglobin from the hematocrit (Hto × 0,315 + 0,2),
 * offered as a suggestion on reports started before Hb was computed.
 */
export function estimateHemoglobin(hematocrit: string) {
  const value = estimate(parseResult(hematocrit));
  return value === null ? null : formatNumber(value, 1);
}
