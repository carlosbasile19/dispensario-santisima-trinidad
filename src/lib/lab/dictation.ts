// Dictated results. The bioanalyst speaks the results; the browser turns the
// voice into text and the dictation route (app/dashboard/laboratorio/[id]/
// dictado) has Claude sort that text into the catalog's tests. Everything
// Claude returns is checked here, against the catalog, before the browser
// sees it; the member then reviews it, and applyDictation merges what they
// kept into the report, which stays a draft until it is validated.
// Shared by the route and the editor.

import { CATEGORY, CATEGORIES, PANEL, TESTS, TEST_LIST } from "./catalog";
import { isAntibiotic, specimenKey, susceptibility } from "./cultures";
import { FORMULAS, HUMAN_ESTIMATES, applyFormulas } from "./formulas";
import { formatNumber, parseResult, tidyColonyCount, tidyNumber } from "./numbers";
import { answerKey } from "./reference";
import { LIMITS, addPanel, addTest, customRow, newSection, rowFromTest, sortSections, testsIn, withPetReferences } from "./report";
import { normalize } from "./search";
import { PATIENT_TYPES, type CategoryKey, type PatientType, type ReportContent, type ReportRow, type ReportSection, type ResultKind } from "./types";

export type DictatedResult = {
  /** Stable within a dictation: the catalog key, or the hand-typed test's name. */
  id: string;
  /** Catalog key, or null for a test the catalog does not have. */
  test: string | null;
  label: string;
  category: CategoryKey;
  unit: string;
  kind: ResultKind;
  /** In the house style: "13,5", "145.000", "NEGATIVO". */
  value: string;
  /** The words of the dictation the value came from. */
  heard: string;
  /** Why the member should look at it twice, or null. */
  doubt: string | null;
};

export type Dictation = {
  /** Panels the speaker named ("hematología completa"): their tests are added, dictated or not. */
  panels: string[];
  results: DictatedResult[];
  sectionNotes: { category: CategoryKey; note: string }[];
  notes: string;
  requestedBy: string;
  patientType: PatientType | null;
  sampledDay: string | null;
  sampledTime: string | null;
  /** Phrases that sounded like results but could not be placed. */
  unclear: string[];
};

/** What the dictation route streams, one JSON object per line. */
export type DictationEvent =
  | { type: "result"; result: DictatedResult }
  /** The model was switched mid-answer (a fallback): forget the results streamed so far. */
  | { type: "reset" }
  | { type: "done"; dictation: Dictation; seconds: number }
  | { type: "error"; message: string };

export const DICTATION_LIMITS = { transcript: 12_000, unclear: 20 } as const;

export const emptyDictation = (): Dictation => ({
  panels: [],
  results: [],
  sectionNotes: [],
  notes: "",
  requestedBy: "",
  patientType: null,
  sampledDay: null,
  sampledTime: null,
  unclear: [],
});

const CATEGORY_KEYS = new Set<string>(CATEGORIES.map((c) => c.key));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Text without control characters or runs of spaces, at most `max` characters. */
function clean(value: unknown, max: number, { lines = false } = {}) {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(lines ? /[^\S\n]+/g : /\s+/g, " ")
    .trim();
  return text.slice(0, max).trim();
}

/** "250 mil" → "250000"; a figure said with its unit ("13,5 g/dL") loses the unit. */
function spokenFigure(text: string, unit: string) {
  let figure = text;
  if (unit && figure.toLowerCase().endsWith(unit.toLowerCase())) figure = figure.slice(0, -unit.length).trim();
  const thousands = figure.match(/^(\d+(?:[.,]\d+)?)\s*mil$/i);
  if (thousands) {
    const value = parseResult(thousands[1]);
    if (value !== null) figure = String(Math.round(value * 1000));
  }
  return figure;
}

/** A result in the house style for its kind, or one of the test's usual answers. */
export function houseValue(raw: string, kind: ResultKind, test: string | null, unit: string) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (isAntibiotic(test)) return susceptibility(text) ?? text;
  if (test === "urocultivo_recuento") return tidyColonyCount(text);
  const options = test ? TESTS[test]?.options : undefined;
  const usual = options?.find((option) => answerKey(option) === answerKey(text));
  if (usual) return usual;
  if (kind === "number") return tidyNumber(spokenFigure(text, unit));
  if (kind === "option") return text.toLocaleUpperCase("es");
  return text;
}

/** The editor's warning for a figure far outside what the test can measure. */
export function implausible(test: string | null, value: string) {
  if (isAntibiotic(test) && value.trim() && !susceptibility(value)) return "Confirma la sensibilidad del antibiótico (S, I o R).";
  if (test === "urocultivo_recuento" && value.trim()) {
    const count = parseResult(tidyColonyCount(value));
    if (count === null || count < 0) return "Revisa el recuento de colonias en UFC/mL.";
  }
  const def = test ? TESTS[test] : null;
  if (!def?.plausible || def.kind !== "number") return null;
  const number = parseResult(value);
  if (number === null) return null;
  const [low, high] = def.plausible;
  if (number >= low && number <= high) return null;
  return `¿Valor correcto? Lo esperable está entre ${formatNumber(low)} y ${formatNumber(high)}${def.unit ? ` ${def.unit}` : ""}.`;
}

const idOf = (test: string | null, label: string) => (test ? `t:${test}` : `c:${normalize(label)}`);

/** One result as Claude sent it, checked against the catalog; null when it cannot be used. */
export function normalizeResult(raw: unknown): DictatedResult | null {
  if (!isObject(raw)) return null;
  const key = typeof raw.test === "string" ? raw.test : "";
  const area = typeof raw.category === "string" && CATEGORY_KEYS.has(raw.category) ? raw.category as CategoryKey : "otros";
  const def = TESTS[specimenKey(key, area)] ?? null;
  const label = def ? def.label : clean(raw.label, 120);
  if (!label) return null;
  const category = def?.category ?? area;
  const said = clean(raw.value, 600);
  if (!said) return null;
  const unit = def ? (def.unit ?? "") : clean(raw.unit, 30);
  const kind: ResultKind = def ? def.kind : parseResult(spokenFigure(said, unit)) !== null ? "number" : "text";
  const value = houseValue(said, kind, def?.key ?? null, unit);
  if (!value) return null;

  const doubts = [
    raw.check === "revisar" ? clean(raw.why, 200) || "Revisa este valor." : "",
    isAntibiotic(key) && area !== category ? "Confirma la muestra del antibiograma." : "",
    implausible(def?.key ?? null, value) ?? "",
  ].filter(Boolean);
  return {
    id: idOf(def?.key ?? null, label),
    test: def?.key ?? null,
    label,
    category,
    unit,
    kind,
    value,
    heard: clean(raw.heard, 160),
    doubt: doubts.length ? doubts.join(" ") : null,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Claude's whole answer, checked. A test dictated twice keeps its last value. */
export function normalizeDictation(raw: unknown): Dictation {
  const out = emptyDictation();
  if (!isObject(raw)) return out;

  if (Array.isArray(raw.panels)) {
    out.panels = [...new Set(raw.panels.filter((key): key is string => typeof key === "string" && key in PANEL))];
  }

  const byId = new Map<string, DictatedResult>();
  for (const entry of Array.isArray(raw.results) ? raw.results : []) {
    const result = normalizeResult(entry);
    if (!result) continue;
    const earlier = byId.get(result.id);
    // Map order follows the first mention; the value is the last one said.
    if (earlier && earlier.value !== result.value) {
      result.doubt = [result.doubt, `Se dictó dos veces (${earlier.value} y ${result.value}): queda el último.`].filter(Boolean).join(" ");
    }
    byId.set(result.id, result);
    if (byId.size >= LIMITS.rows) break;
  }
  out.results = [...byId.values()];

  const notes = new Map<CategoryKey, string>();
  for (const entry of Array.isArray(raw.section_notes) ? raw.section_notes : []) {
    if (!isObject(entry) || typeof entry.category !== "string" || !CATEGORY_KEYS.has(entry.category)) continue;
    const note = clean(entry.note, 800, { lines: true });
    if (!note) continue;
    const category = entry.category as CategoryKey;
    notes.set(category, appendText(notes.get(category) ?? "", note, 800));
  }
  out.sectionNotes = [...notes].map(([category, note]) => ({ category, note }));

  out.notes = clean(raw.notes, 2000, { lines: true });
  out.requestedBy = clean(raw.requested_by, 120);
  out.patientType = (PATIENT_TYPES as readonly string[]).includes(raw.patient_type as string) ? (raw.patient_type as PatientType) : null;
  out.sampledDay = typeof raw.sampled_day === "string" && DAY.test(raw.sampled_day) && !Number.isNaN(Date.parse(raw.sampled_day)) ? raw.sampled_day : null;
  out.sampledTime = typeof raw.sampled_time === "string" && TIME.test(raw.sampled_time) ? raw.sampled_time : null;
  if (Array.isArray(raw.unclear)) {
    out.unclear = raw.unclear
      .map((phrase) => clean(phrase, 200))
      .filter(Boolean)
      .slice(0, DICTATION_LIMITS.unclear);
  }
  return out;
}

/** Adds a sentence to a note unless it is already there. */
export function appendText(current: string, addition: string, max: number) {
  const text = addition.trim();
  if (!text) return current;
  if (normalize(current).includes(normalize(text))) return current;
  return (current.trim() ? `${current.trim()}\n${text}` : text).slice(0, max);
}

/** Every row of the report, with its section. */
function findRow(sections: ReportSection[], match: (row: ReportRow) => boolean) {
  for (const section of sections) {
    const row = section.rows.find(match);
    if (row) return { section, row };
  }
  return null;
}

const patchRow = (sections: ReportSection[], id: string, patch: Partial<ReportRow>) =>
  sections.map((section) =>
    section.rows.some((row) => row.id === id) ? { ...section, rows: section.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) } : section,
  );

const rowCount = (sections: ReportSection[]) => sections.reduce((sum, section) => sum + section.rows.length, 0);

/** What the report holds now for a dictated result's test, to show "antes" in the review. */
export function currentValue(sections: ReportSection[], result: Pick<DictatedResult, "test" | "label">) {
  const key = normalize(result.label);
  const found = findRow(sections, (row) => (result.test ? row.test === result.test : !row.test && normalize(row.label) === key));
  return found ? { value: found.row.value, derived: Boolean(found.row.derive) } : null;
}

export type DictationOptions = {
  /** A pet's report: no estimates fitted to people, and no people's references on the rows it adds. */
  pet?: boolean;
};

/** A computed row a dictation fills, as the review lists it. */
export type ComputedRow = { category: CategoryKey; row: ReportRow; isNew: boolean };

const CATALOG_ORDER = new Map(TEST_LIST.map((test, index) => [test.key, index]));
const COMPUTED_TESTS = TEST_LIST.filter((test) => test.derive).map((test) => test.key);

/**
 * The typed results that bring a computed test into the report: its
 * formula's addedWith, or else the tests it needs, through the computed ones
 * (Hto for CHCM). Null when it never comes by itself. A pet's report does not
 * estimate from the Hto, so there CHCM waits for a typed Hb.
 */
function inputsOf(key: string, estimates: boolean, depth = 0): ReadonlySet<string> | null {
  const formula = TESTS[key]?.derive;
  if (!formula || depth > 3 || (!estimates && HUMAN_ESTIMATES.has(formula))) return null;
  const own = FORMULAS[formula].addedWith;
  if (own === null) return null;
  if (own) return new Set(own);
  const inputs = new Set<string>();
  for (const need of FORMULAS[formula].needs) for (const input of inputsOf(need, estimates, depth + 1) ?? [need]) inputs.add(input);
  return inputs;
}

/**
 * A computed row in its exam's section, beside the results it comes from, in
 * the panels' order: after the last of them the catalog lists before it
 * (VCM after the Hto), or else before the first (Hb before the Hto).
 */
function withComputedRow(section: ReportSection, key: string, inputs: ReadonlySet<string>, estimates: boolean) {
  const kin = (test: string | null) => {
    if (!test) return false;
    if (inputs.has(test)) return true;
    const theirs = inputsOf(test, estimates);
    return Boolean(theirs && [...theirs].some((input) => inputs.has(input)));
  };
  const at = CATALOG_ORDER.get(key) ?? Infinity;
  let after = -1;
  let first = -1;
  section.rows.forEach((row, index) => {
    if (!kin(row.test)) return;
    if (first < 0) first = index;
    if ((CATALOG_ORDER.get(row.test as string) ?? Infinity) < at) after = index;
  });
  const index = after >= 0 ? after + 1 : first >= 0 ? first : section.rows.length;
  const row = rowFromTest(TESTS[key], section.rows[after >= 0 ? after : first]?.group ?? "");
  return { section: { ...section, rows: [...section.rows.slice(0, index), row, ...section.rows.slice(index)] }, row };
}

/**
 * Adds the computed rows that the dictated results make possible, as typing
 * them into a panel would: Hb, VCM, HCM and CHCM with a dictated Hto; LDL and
 * VLDL with colesterol, HDL and triglicéridos; bilirrubina indirecta,
 * globulina, the PT ratios… A row comes when every result it is added with
 * has a value and at least one of them was just dictated. Answers the new
 * rows' ids.
 */
function addComputedRows(sections: ReportSection[], dictated: ReadonlySet<string>, estimates: boolean) {
  const filled = new Set(sections.flatMap((s) => s.rows.filter((r) => r.test && r.value.trim()).map((r) => r.test as string)));
  const present = testsIn(sections);
  const added: string[] = [];
  for (const key of COMPUTED_TESTS) {
    const inputs = inputsOf(key, estimates);
    if (present.has(key) || !inputs?.size) continue;
    if (![...inputs].every((test) => filled.has(test)) || ![...inputs].some((test) => dictated.has(test))) continue;
    const section = sections.find((s) => s.category === TESTS[key].category);
    if (!section || section.rows.length >= LIMITS.rowsPerSection || rowCount(sections) >= LIMITS.rows) continue;
    const next = withComputedRow(section, key, inputs, estimates);
    sections = sections.map((s) => (s.id === section.id ? next.section : s));
    added.push(next.row.id);
  }
  return { sections, added };
}

/** Computed rows that have a value now and had another (or none) before. */
function recalculated(before: ReportSection[], after: ReportSection[]): ComputedRow[] {
  const was = new Map(before.flatMap((s) => s.rows.map((r) => [r.id, r.value] as const)));
  return after.flatMap((section) =>
    section.rows
      .filter((row) => row.derive && row.value.trim() && was.get(row.id) !== row.value)
      .map((row) => ({ category: section.category, row, isNew: !was.has(row.id) })),
  );
}

/** The sections with a dictation in them, computed rows included. */
function mergeSections(before: ReportSection[], dictation: Dictation, { pet = false }: DictationOptions) {
  let sections = before;
  for (const key of dictation.panels) if (PANEL[key]) sections = addPanel(sections, PANEL[key]);

  const touched: string[] = [];
  for (const result of dictation.results) {
    if (result.test) {
      if (!findRow(sections, (row) => row.test === result.test)) sections = addTest(sections, result.test);
      const found = findRow(sections, (row) => row.test === result.test);
      if (!found) continue; // The section is full.
      sections = patchRow(sections, found.row.id, { value: result.value, ...(found.row.derive ? { derive: null } : {}) });
      touched.push(found.row.id);
      continue;
    }

    const key = normalize(result.label);
    const found = findRow(sections, (row) => !row.test && normalize(row.label) === key);
    if (found) {
      sections = patchRow(sections, found.row.id, { value: result.value });
      touched.push(found.row.id);
      continue;
    }
    if (rowCount(sections) >= LIMITS.rows) continue;
    const row: ReportRow = { ...customRow(result.label), unit: result.unit, kind: result.kind, value: result.value };
    const section = sections.find((s) => s.category === result.category);
    if (section) {
      if (section.rows.length >= LIMITS.rowsPerSection) continue;
      sections = sections.map((s) => (s.id === section.id ? { ...s, rows: [...s.rows, row] } : s));
    } else {
      if (sections.length >= LIMITS.sections) continue;
      sections = sortSections([...sections, { ...newSection(result.category), rows: [row] }]);
    }
    touched.push(row.id);
  }

  const dictated = new Set(dictation.results.map((r) => r.test).filter((test): test is string => Boolean(test)));
  const withComputed = addComputedRows(sections, dictated, !pet);
  sections = withComputed.sections;
  // As the editor does with every row that arrives on a pet's report.
  if (pet) sections = withPetReferences(sections, before, {});
  sections = applyFormulas(sections);
  // A formula that does not apply here (LDL with triglicéridos over 400) adds no empty row.
  const unused = new Set(sections.flatMap((s) => s.rows).filter((r) => withComputed.added.includes(r.id) && !r.value.trim()).map((r) => r.id));
  if (unused.size) sections = sections.map((s) => (s.rows.some((r) => unused.has(r.id)) ? { ...s, rows: s.rows.filter((r) => !unused.has(r.id)) } : s));

  return { sections, touched, computed: recalculated(before, sections) };
}

/** The computed results a dictation will fill, for the review: new rows and the report's own computed rows. */
export const computedByDictation = (sections: ReportSection[], dictation: Dictation, options: DictationOptions = {}) =>
  mergeSections(sections, dictation, options).computed;

/**
 * Merges a reviewed dictation into the report: named panels first (their
 * tests are added even if some were not dictated, so the validation dialog
 * shows what is missing), then each result in its test's row (added when
 * missing; a computed row the speaker dictated keeps the dictated figure),
 * then every result that can be computed from them, as typing them would
 * (the Hto brings Hb, VCM, HCM and CHCM), then the notes and the sample's
 * details. Answers the new content, the rows it filled (dictated and
 * computed, for the editor to highlight) and the computed ones among them.
 */
export function applyDictation(
  content: ReportContent,
  dictation: Dictation,
  options: DictationOptions = {},
): { content: ReportContent; touched: string[]; computed: string[] } {
  const merged = mergeSections(content.sections, dictation, options);
  let sections = merged.sections;
  const computed = merged.computed.map(({ row }) => row.id);

  let notes = content.notes;
  for (const { category, note } of dictation.sectionNotes) {
    const section = sections.find((s) => s.category === category);
    if (section) sections = sections.map((s) => (s.id === section.id ? { ...s, note: appendText(s.note, note, 800) } : s));
    else notes = appendText(notes, `${CATEGORY[category].title}: ${note}`, 2000);
  }
  notes = appendText(notes, dictation.notes, 2000);

  return {
    content: {
      ...content,
      sections,
      notes,
      requestedBy: dictation.requestedBy || content.requestedBy,
      patientType: dictation.patientType ?? content.patientType,
      sampledDay: dictation.sampledDay ?? content.sampledDay,
      sampledTime: dictation.sampledTime ?? content.sampledTime,
    },
    touched: [...merged.touched, ...computed],
    computed,
  };
}

/** The tests of the named panels that were not dictated and are not in the report yet. */
export function missingFromPanels(sections: ReportSection[], dictation: Pick<Dictation, "panels" | "results">) {
  const dictated = new Set(dictation.results.map((r) => r.test).filter(Boolean));
  const present = new Set(sections.flatMap((s) => s.rows.filter((r) => r.value.trim()).map((r) => r.test)).filter(Boolean));
  return dictation.panels
    .map((key) => {
      const panel = PANEL[key];
      const tests = panel.groups
        .flatMap((group) => group.tests)
        .filter((test) => !dictated.has(test) && !present.has(test) && !TESTS[test]?.derive && !TESTS[test]?.default && !TESTS[test]?.optional);
      return { panel: panel.title, category: panel.category, tests: tests.map((test) => TESTS[test]?.label ?? test) };
    })
    .filter((entry) => entry.tests.length);
}
