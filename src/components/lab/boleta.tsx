import Image from "next/image";

import { BioanalisisLogo } from "@/components/service-logo";
import { ageFrom } from "@/lib/crm/age";
import { SPECIES_INFO, isSpecies, ownerDocument, ownerName, petSexShort, subjectName } from "@/lib/crm/pets";
import { LAB_INFO } from "@/lib/lab/config";
import { isAntibiotic } from "@/lib/lab/cultures";
import { clockTime, dayShort, documentOf, stampDay, stampTime } from "@/lib/lab/format";
import { FLAG_INFO, flagFor, formatAge, referenceLines, type PatientFacts } from "@/lib/lab/reference";
import { PATIENT_TYPE_LABEL, canPairRows, groupRows, printedSections, reportNumber } from "@/lib/lab/report";
import type { ReportContent, ReportPatient, ReportPet, ReportRow, ReportSection, ReportSigner } from "@/lib/lab/types";
import mark from "../../../public/images/brand/mark.png";
import { FitSheet } from "./fit-sheet";

// The printed boleta: the clinic's half-sheet result slip, as its Excel
// templates print it (header, Nº de examen, the patient strip, one table
// per exam, the bioanalyst's signature and the address box), only cleaner.
//
// Oficio, the default, is for the clinic's printer, which prints on one side
// only: the whole boleta on one oficio sheet (8.5 × 13 in, Venezuela's
// size), from the top down, in type as big as the sheet allows, because many
// of the patients are elderly. The paper left below it is cut off along the
// dashed line. With the portada, the same sheet goes through the printer
// twice: the portada alone first, then the results on the blank side, and the
// sheet is folded in half with the results inside instead of cut.
//
// The other papers lay results out in half-sheet panels. Two panels share a
// Letter or A4 sheet, which is folded in half with the results inside; the
// portada (cover) prints on the back of the first sheet, so it needs a
// printer that prints both sides. "Media carta" prints one panel per
// half-letter page. Sizes are in inches, so what is on screen is what comes
// out of the printer.

export type Paper = "oficio" | "carta" | "a4" | "media";

export const DEFAULT_PAPER: Paper = "oficio";

type PaperSpec = {
  label: string;
  hint: string;
  width: string;
  height: string;
  /** Height of one boleta, in inches. */
  panel: number;
  /** Boletas on one sheet: 2 share it, folded between them. */
  perSheet: 1 | 2;
  /** Fold marks at mid-height. */
  fold: boolean;
  /** The whole boleta on one sheet, its type sized to fit (FitSheet), instead of fixed panels. */
  fit: boolean;
};

/** Remembers the Portada switch on the computer that prints, so it need not be turned on for every boleta. */
export const COVER_COOKIE = "boleta-portada";

export const PAPERS: Record<Paper, PaperSpec> = {
  oficio: { label: "Oficio", hint: "Toda la boleta en una hoja, a una cara, con letra grande", width: "8.5in", height: "13in", panel: 13, perSheet: 1, fold: false, fit: true },
  carta: { label: "Carta", hint: "Dos boletas por hoja, para doblar", width: "8.5in", height: "11in", panel: 5.5, perSheet: 2, fold: true, fit: false },
  a4: { label: "A4", hint: "Dos boletas por hoja, para doblar", width: "210mm", height: "297mm", panel: 5.846, perSheet: 2, fold: true, fit: false },
  media: { label: "Media carta", hint: "Una boleta por hoja", width: "8.5in", height: "5.5in", panel: 5.5, perSheet: 1, fold: false, fit: false },
};

export type BoletaReport = {
  number: number;
  revision: number;
  status: "draft" | "final";
  patient: ReportPatient;
  facts: PatientFacts;
  content: ReportContent;
  signer: ReportSigner | null;
  finalizedAt: string | null;
  /** When the copy is printed (the boleta's FECHA and HORA). */
  printedAt: string;
};

// Pagination ------------------------------------------------------------------

/** One line of a panel: a section title, the column heads, a sub-heading, a row or a pair of short answers. */
type Line =
  | { kind: "title"; title: string; continued: boolean }
  | { kind: "head" }
  | { kind: "group"; title: string }
  | { kind: "row"; row: ReportRow }
  | { kind: "pairs"; rows: ReportRow[] };

const PX = 96; // CSS pixels per inch
const ROW = 15; // a result line, in px
const HEIGHTS = { title: 24, head: 17, group: 17 } as const;
/** Padding, header, patient strip and foot of a panel, in inches (measured in Chrome: 474 − 145 − 6 − 54 px leaves 269 px of results). */
const CHROME = 2.75;

const charsFit = (text: string, perLine: number) => Math.max(1, Math.ceil(text.length / perLine));

function rowLines(row: ReportRow, facts: PatientFacts) {
  if (isSentence(row, facts)) return charsFit(row.value, 92);
  const reference = referenceLines(row, facts).reduce((sum, line) => sum + charsFit(line, 34), 0);
  return Math.max(charsFit(row.label, 40) + (row.method ? 1 : 0), reference, charsFit(row.value, 20));
}

const lineHeight = (line: Line, facts: PatientFacts) =>
  line.kind === "row" ? rowLines(line.row, facts) * ROW : line.kind === "pairs" ? ROW : HEIGHTS[line.kind];

const isSentence = (row: ReportRow, facts: PatientFacts) => row.kind === "text" && !row.unit && referenceLines(row, facts).length === 0;
const isPair = (row: ReportRow, facts: PatientFacts) =>
  row.kind !== "number" && !row.unit && !row.method && referenceLines(row, facts).length === 0 && row.value.length <= 26;

/** A section's lines below its title, and whether it is a table (with column heads). */
function sectionLines(section: ReportSection, facts: PatientFacts) {
  const groups = groupRows(section.rows);
  const table = groups.some((g) => g.rows.some((row) => !isPair(row, facts) && !isSentence(row, facts)));
  const lines: Line[] = [];
  for (const group of groups) {
    if (group.title) lines.push({ kind: "group", title: group.title });
    const pairs = canPairRows(group.rows) && group.rows.every((row) => isPair(row, facts));
    if (pairs) for (let i = 0; i < group.rows.length; i += 2) lines.push({ kind: "pairs", rows: group.rows.slice(i, i + 2) });
    else for (const row of group.rows) lines.push({ kind: "row", row });
  }
  return { table, lines };
}

/** Every line of the report in one run, for a boleta on one sheet. */
function boletaLines(content: ReportContent, facts: PatientFacts): Line[] {
  const out: Line[] = [];
  for (const section of printedSections(content.sections)) {
    const { table, lines } = sectionLines(section, facts);
    out.push({ kind: "title", title: section.title, continued: false });
    if (table) out.push({ kind: "head" });
    out.push(...lines);
    if (section.note.trim()) out.push({ kind: "row", row: noteRow(section.note) });
  }
  if (content.notes.trim()) {
    out.push({ kind: "title", title: "Observaciones", continued: false });
    out.push({ kind: "row", row: noteRow(content.notes) });
  }
  return out;
}

/** The report's lines, split into panels that fit one boleta of the paper. */
export function paginate(content: ReportContent, facts: PatientFacts, paper: Paper): Line[][] {
  const capacity = (PAPERS[paper].panel - CHROME) * PX;
  const panels: Line[][] = [[]];
  let used = 0;
  const current = () => panels[panels.length - 1];
  const fits = (h: number) => used + h <= capacity;
  const push = (line: Line, h: number) => {
    current().push(line);
    used += h;
  };
  const newPanel = () => {
    panels.push([]);
    used = 0;
  };

  for (const section of printedSections(content.sections)) {
    const { table, lines } = sectionLines(section, facts);
    const opening = HEIGHTS.title + (table ? HEIGHTS.head : 0);
    // A section starts on a new panel unless its title and first lines fit.
    const firstLines = lines.slice(0, 2).reduce((sum, line) => sum + lineHeight(line, facts), 0);
    if (current().length && !fits(opening + firstLines)) newPanel();
    push({ kind: "title", title: section.title, continued: false }, HEIGHTS.title);
    if (table) push({ kind: "head" }, HEIGHTS.head);

    for (const line of lines) {
      const h = lineHeight(line, facts);
      if (!fits(h)) {
        newPanel();
        push({ kind: "title", title: section.title, continued: true }, HEIGHTS.title);
        if (table) push({ kind: "head" }, HEIGHTS.head);
      }
      push(line, h);
    }
    if (section.note.trim()) {
      const h = charsFit(section.note, 100) * 13 + 6;
      if (!fits(h)) newPanel();
      current().push({ kind: "row", row: noteRow(section.note) });
      used += h;
    }
  }
  if (content.notes.trim()) {
    const h = charsFit(content.notes, 100) * 13 + HEIGHTS.title;
    if (!fits(h)) newPanel();
    push({ kind: "title", title: "Observaciones", continued: false }, HEIGHTS.title);
    current().push({ kind: "row", row: noteRow(content.notes) });
    used += h - HEIGHTS.title;
  }
  return panels.filter((panel) => panel.length);
}

const noteRow = (text: string): ReportRow => ({
  id: `note-${text.length}`,
  test: null,
  label: "",
  unit: "",
  kind: "text",
  value: text.trim(),
  rules: [],
  refText: "",
  normal: [],
  flag: null,
  derive: null,
  decimals: null,
  method: "",
  note: "",
  group: "",
});

// Pieces of a panel ------------------------------------------------------------------
//
// `fluid` is the one-sheet boleta (oficio): its lines are not counted ahead
// (FitSheet measures them), so text wraps instead of being cut short, the
// two-column layout may split the results, and each row is underlined faintly
// so the eye can follow it from the test to its result.

function Box({ children, className = "", fluid = false }: { children: React.ReactNode; className?: string; fluid?: boolean }) {
  const fit = fluid ? "min-h-[19px] py-[2px] text-[11px] leading-tight break-words" : "h-[17px] truncate text-[9.5px] leading-none";
  return <span className={`flex min-w-0 items-center border border-black/70 px-1.5 ${fit} ${className}`}>{children}</span>;
}

function Flag({ row, facts }: { row: ReportRow; facts: PatientFacts }) {
  const flag = flagFor(row, facts);
  if (!flag) return null;
  return (
    <span className="ml-1 text-[9px] font-semibold" title={FLAG_INFO[flag].label}>
      {FLAG_INFO[flag].arrow}
    </span>
  );
}

/** The four columns of a results table; in two columns (fluid) the test's name gives the result a little room. */
const TABLE = "grid-cols-[38%_17%_13%_32%]";
const TABLE_FLUID = "grid-cols-[38%_17%_13%_32%] group-data-[cols=2]/results:grid-cols-[40%_18%_14%_28%]";
/** A test and its answer, nothing else. */
const PLAIN = "grid-cols-[38%_62%]";
/** Pairs of short answers in two columns: one per line, lined up with the tables. */
const PAIR_FLUID = "grid-cols-[48%_52%] group-data-[cols=2]/results:grid-cols-[40%_60%]";

function PanelLine({ line, facts, fluid = false }: { line: Line; facts: PatientFacts; fluid?: boolean }) {
  // In two columns a title, the column heads or a sub-heading never ends a column, and a row is never split.
  const lead = fluid ? "break-after-avoid break-inside-avoid" : "";
  const rule = fluid ? "break-inside-avoid border-b border-black/15" : "";
  const value = fluid ? "font-semibold break-words" : "font-medium";
  if (line.kind === "title") {
    return (
      <p className={`${fluid ? "min-h-[24px] pb-[2px]" : "h-[24px]"} border-b border-black pt-[5px] text-center text-[11px] font-semibold tracking-[0.06em] uppercase ${lead}`}>
        {line.title}
        {line.continued && <span className="ml-1 text-[8.5px] font-normal tracking-normal normal-case">(continuación)</span>}
      </p>
    );
  }
  if (line.kind === "head") {
    // Too narrow in two columns for "Unidad": the units follow the results, which are what matter.
    return (
      <div
        className={`grid ${fluid ? `min-h-[17px] ${TABLE_FLUID} group-data-[cols=2]/results:tracking-normal` : `h-[17px] ${TABLE}`} items-end border-b border-black/60 pb-[2px] text-[8px] tracking-[0.06em] uppercase ${lead}`}
      >
        <span>Análisis</span>
        <span className={fluid ? "group-data-[cols=2]/results:col-span-2" : undefined}>Resultado</span>
        <span className={fluid ? "group-data-[cols=2]/results:hidden" : undefined}>Unidad</span>
        <span>Valor normal</span>
      </div>
    );
  }
  if (line.kind === "group") {
    return <p className={`${fluid ? "min-h-[17px]" : "h-[17px]"} pt-[5px] text-[8.5px] font-semibold tracking-[0.06em] uppercase ${lead}`}>{line.title}:</p>;
  }
  if (line.kind === "pairs") {
    return (
      <div
        className={
          fluid
            ? // Underlined per line in one column, per answer in two.
              "grid min-h-[15px] break-inside-avoid grid-cols-2 gap-x-6 border-black/15 text-[9.5px] leading-[15px] group-data-[cols=1]/results:border-b group-data-[cols=2]/results:grid-cols-1"
            : "grid h-[15px] grid-cols-2 gap-x-6 text-[9.5px] leading-[15px]"
        }
      >
        {line.rows.map((row) => (
          <div
            key={row.id}
            className={`grid min-w-0 ${isAntibiotic(row.test) ? "grid-cols-[64%_36%]" : fluid ? PAIR_FLUID : "grid-cols-[48%_52%]"} ${fluid ? "border-black/15 group-data-[cols=2]/results:border-b" : ""}`}
          >
            <span className={fluid ? "pr-2 break-words uppercase" : "truncate uppercase"}>{row.label}</span>
            <span className={fluid ? value : "truncate font-medium"}>
              {row.value}
              <Flag row={row} facts={facts} />
            </span>
          </div>
        ))}
      </div>
    );
  }
  const { row } = line;
  if (!row.label) {
    return <p className="py-[3px] text-[9px] leading-[13px] whitespace-pre-line italic">{row.value}</p>;
  }
  const reference = referenceLines(row, facts);
  const label = (
    <span className={`pr-2 uppercase ${fluid ? "break-words" : ""}`}>
      {row.label}
      {row.method && <span className="block text-[8px] leading-[13px] normal-case italic">({row.method})</span>}
    </span>
  );
  // On one sheet an answer with no unit and no normal value starts in the result column and runs to the edge.
  if (fluid && !row.unit && reference.length === 0) {
    return (
      <div className={`grid ${TABLE_FLUID} text-[9.5px] leading-[15px] ${rule}`}>
        {label}
        <span className={`col-span-3 ${value}`}>
          {row.value}
          <Flag row={row} facts={facts} />
        </span>
      </div>
    );
  }
  if (isSentence(row, facts)) {
    return (
      <div className={`grid ${PLAIN} text-[9.5px] leading-[15px]`}>
        <span className="uppercase">{row.label}</span>
        <span className="font-medium">{row.value}</span>
      </div>
    );
  }
  return (
    <div className={`grid ${fluid ? TABLE_FLUID : TABLE} text-[9.5px] leading-[15px] ${rule}`}>
      {label}
      <span className={value}>
        {row.value}
        <Flag row={row} facts={facts} />
      </span>
      <span className={fluid ? "pr-1 break-words" : undefined}>{row.unit}</span>
      <span className="text-[9px]">
        {reference.map((text, i) => (
          <span key={i} className="block">
            {text}
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * A pet's strip: the species where a person's cédula goes ("Canino"; another
 * species, what was typed) and the breed after its name ("MAX · POODLE").
 */
function petCells(patient: ReportPatient, pet: ReportPet) {
  const other = !isSpecies(pet.species) || pet.species === "otro";
  return {
    species: other ? (pet.breed ?? "Otra especie") : SPECIES_INFO[pet.species as keyof typeof SPECIES_INFO].formal,
    name: !other && pet.breed ? `${patient.first_name} · ${pet.breed}` : patient.first_name,
  };
}

/** The line under the strip: a pet's owner, and the doctor who asked for the exams. */
function requestLine(patient: ReportPatient, requestedBy: string) {
  const pet = patient.pet;
  const document = pet ? ownerDocument(pet) : null;
  return [pet && `Propietario: ${ownerName(pet)}${document ? ` (${document})` : ""}`, requestedBy && `Médico solicitante: ${requestedBy}`]
    .filter(Boolean)
    .join(" · ");
}

function Header({ report, page, pages, fluid = false }: { report: BoletaReport; page: number; pages: number; fluid?: boolean }) {
  const { patient, content } = report;
  const pet = patient.pet ? petCells(patient, patient.pet) : null;
  const request = requestLine(patient, content.requestedBy);
  return (
    <header className="shrink-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Image src={mark} alt="" className="h-[46px] w-auto" sizes="40px" />
          <div className="leading-tight">
            {/* The clinic first: the laboratory is one of its services. */}
            <p className="text-[9.5px] font-semibold tracking-[0.04em] uppercase">{LAB_INFO.clinicKind}</p>
            <p className="font-serif text-[15px] font-semibold whitespace-nowrap">{LAB_INFO.clinicName}, C. A.</p>
            <p className="text-[9px] whitespace-nowrap">
              {LAB_INFO.name} · RIF {LAB_INFO.rif}
            </p>
          </div>
        </div>
        <div className="pt-1 text-center">
          <p className="text-[17px] font-bold tracking-[0.12em] whitespace-nowrap uppercase">Resultado de exámenes</p>
          <p className="mt-0.5 text-[8.5px] tracking-[0.08em] uppercase">
            {report.status === "draft" ? "Borrador sin validar · no entregar" : `Hoja ${page} de ${pages}${report.revision > 1 ? ` · revisión ${report.revision}` : ""}`}
          </p>
        </div>
        <div className="w-[1.25in] text-center">
          <p className="text-[8.5px] tracking-[0.06em] uppercase">Nº examen</p>
          <p className="mt-0.5 border border-black/70 py-[2px] font-mono text-[12px]">{reportNumber(report.number)}</p>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-[auto_1fr_auto_1fr_auto_1.6fr] items-center gap-x-1.5 text-[8.5px] uppercase">
        <span>Fecha:</span>
        <Box fluid={fluid}>{dayShort(stampDay(report.printedAt))}</Box>
        <span className="ml-2">Hora:</span>
        <Box fluid={fluid}>{stampTime(report.printedAt)}</Box>
        <span className="ml-2">Tipo de paciente:</span>
        <Box fluid={fluid} className="normal-case">
          {PATIENT_TYPE_LABEL[content.patientType]}
        </Box>
      </div>
      <p className="mt-1.5 border-t-2 border-black pt-[2px] text-center text-[10px] font-semibold tracking-[0.08em] uppercase">Datos del paciente</p>
      <div className="grid grid-cols-[1.1fr_2.6fr_0.55fr_0.75fr_1fr_0.9fr] gap-x-1.5 border-t border-black/60 pt-[2px] text-[8px] uppercase">
        <span>{pet ? "Especie" : "Cédula"}</span>
        <span>{pet ? "Mascota" : "Nombre"}</span>
        <span>Sexo</span>
        <span>Edad</span>
        <span>Fecha / muestra</span>
        <span>Hora / muestra</span>
        <Box fluid={fluid}>{pet ? pet.species : (documentOf(patient) ?? "—")}</Box>
        <Box fluid={fluid} className={`uppercase ${fluid ? "font-semibold" : "font-medium"}`}>
          {pet ? pet.name : subjectName(patient)}
        </Box>
        <Box fluid={fluid}>{(pet ? petSexShort(patient.sex) : patient.sex) ?? "—"}</Box>
        <Box fluid={fluid}>{formatAge(ageFrom(patient), content.sampledDay) ?? "—"}</Box>
        <Box fluid={fluid}>{dayShort(content.sampledDay)}</Box>
        <Box fluid={fluid}>{clockTime(content.sampledTime)}</Box>
      </div>
      {fluid ? (
        request && <p className="mt-1 text-[8.5px] leading-[13px]">{request}</p>
      ) : (
        <p className="mt-1 h-[13px] truncate text-[8.5px] leading-[13px]">{request}</p>
      )}
    </header>
  );
}

function Foot({ report, fluid = false }: { report: BoletaReport; fluid?: boolean }) {
  const signer = report.signer;
  return (
    <footer className={`flex shrink-0 items-end justify-between gap-6 ${fluid ? "pt-[0.22in]" : "mt-auto pt-1.5"}`}>
      <div className="min-w-0 flex-1">
        <p className={`mb-1 ${fluid ? "text-[9px]" : "text-[7.5px]"}`}>↑ alto · ↓ bajo · • fuera de lo normal, según el valor de referencia</p>
        <p className="rounded-md border border-black/70 px-2 py-[3px] text-center text-[9px]">
          {LAB_INFO.address}. Tlf.: {LAB_INFO.phones.join(" · ")}
        </p>
      </div>
      <div className="w-[2.5in] shrink-0 text-center text-[8px] leading-[11px] uppercase">
        {/* Room for the bioanalyst's hand signature. */}
        <div className={`mx-auto mb-1 ${fluid ? "h-[34px]" : "h-[22px]"} w-[2.1in] border-b border-black/70`} />
        {signer ? (
          <>
            <p className="font-semibold">{signer.name}</p>
            <p>{[signer.id_number, signer.registry, signer.college].filter(Boolean).join(" · ")}</p>
          </>
        ) : (
          <p>Bioanalista</p>
        )}
      </div>
    </footer>
  );
}

/** One half-sheet slip. */
export function BoletaPanel({ report, lines, page, pages }: { report: BoletaReport; lines: Line[]; page: number; pages: number }) {
  return (
    <section className="relative flex h-full flex-col overflow-hidden px-[0.42in] pt-[0.3in] pb-[0.26in] text-black">
      <Header report={report} page={page} pages={pages} />
      <div className="mt-1.5 min-h-0 flex-1 overflow-hidden">
        {lines.map((line, i) => (
          <PanelLine key={i} line={line} facts={report.facts} />
        ))}
      </div>
      <Foot report={report} />
      {report.status === "draft" && <DraftMark />}
    </section>
  );
}

function DraftMark() {
  return (
    <p aria-hidden="true" className="pointer-events-none absolute inset-0 grid -rotate-12 place-items-center text-[64px] font-bold tracking-[0.2em] text-black/[0.06]">
      BORRADOR
    </p>
  );
}

/** Blocks no longer than this stay in one column. */
const KEEP_WHOLE = 12;

/**
 * Lines in blocks that two columns should not split: a section's title with
 * its column heads and first rows (or first sub-group), then each further
 * sub-group with its rows.
 */
function blocks(lines: Line[]) {
  const out: Line[][] = [];
  for (const line of lines) {
    const current = out[out.length - 1];
    const startsBlock = line.kind === "title" || (line.kind === "group" && current?.some((l) => l.kind === "row" || l.kind === "pairs"));
    if (!current || startsBlock) out.push([line]);
    else current.push(line);
  }
  return out;
}

/** Zoom of the header and foot on the one-sheet boleta; the results get theirs from FitSheet. */
const FRAME_ZOOM = 1.1;

/**
 * The whole boleta on one sheet (oficio), from the top down. FitSheet sets
 * the results' type as big as the sheet allows; the blank paper below is cut
 * off along the dashed line, which shows only when there is enough of it.
 * `folded` (the portada is on the back): no cut line, the sheet is folded in
 * half by the marks at its edges.
 */
function OneSheet({ report, size, folded = false }: { report: BoletaReport; size: PaperSpec; folded?: boolean }) {
  return (
    <FitSheet width={size.width} height={size.height}>
      <div data-fit="boleta" className="px-[0.45in] pt-[0.35in] text-black">
        <div style={{ zoom: FRAME_ZOOM }}>
          <Header report={report} page={1} pages={1} fluid />
        </div>
        <div data-fit="results" className="group/results mt-2 data-[cols=2]:columns-2 data-[cols=2]:gap-x-[0.25in] data-[cols=2]:[column-rule:1px_solid_rgb(0_0_0/0.25)]">
          {blocks(boletaLines(report.content, report.facts)).map((block, i) => (
            <div key={i} className={block.length <= KEEP_WHOLE ? "break-inside-avoid" : undefined}>
              {block.map((line, j) => (
                <PanelLine key={j} line={line} facts={report.facts} fluid />
              ))}
            </div>
          ))}
        </div>
        <div style={{ zoom: FRAME_ZOOM }}>
          <Foot report={report} fluid />
        </div>
      </div>
      {folded ? (
        // A report too long for one sheet runs past it, and its middle is no longer the fold.
        <FoldMarks label={false} className="group-data-overflow/sheet:hidden" />
      ) : (
        <div aria-hidden="true" className="mt-[0.3in] hidden items-center gap-2 px-[0.3in] text-[9px] tracking-[0.2em] text-black/45 uppercase group-data-[room]/sheet:flex">
          <span className="h-0 flex-1 border-t border-dashed border-black/45" />
          <span>✂ cortar aquí</span>
          <span className="h-0 flex-1 border-t border-dashed border-black/45" />
        </div>
      )}
      {report.status === "draft" && <DraftMark />}
    </FitSheet>
  );
}

/** The cover, on the back of the first sheet (on oficio, of the only one): outside once folded. */
export function Portada({ report, large = false }: { report: BoletaReport; large?: boolean }) {
  if (large) return <CoverFront report={report} />;
  return (
    <section className="flex h-full flex-col items-center px-[0.6in] pt-[0.4in] pb-[0.3in] text-center text-black">
      <div className="flex w-full items-start justify-between text-[11px]">
        <span className="tracking-[0.12em] uppercase">{LAB_INFO.clinic}</span>
        <span>Fecha: {dayShort(stampDay(report.printedAt))}</span>
      </div>
      <div className="mt-3">
        <BioanalisisLogo size="sm" />
      </div>
      <p className="mt-3 font-serif text-[24px] italic">{LAB_INFO.legalName}</p>
      <p className="mt-1 text-[10px] tracking-[0.14em] uppercase">{LAB_INFO.name}</p>
      <p className="mt-4 text-[10px] tracking-[0.14em] uppercase">Paciente</p>
      <p className="mt-1 text-[18px] font-semibold uppercase">{subjectName(report.patient)}</p>
      {report.patient.pet && <p className="mt-1 text-[10px] tracking-[0.08em] uppercase">Propietario: {ownerName(report.patient.pet)}</p>}
      <p className="mt-1 font-mono text-[11px]">Nº {reportNumber(report.number)}</p>
      <p className="mt-auto w-full rounded-md border border-black/70 px-2 py-[3px] text-[9.5px]">
        {LAB_INFO.address}. Tlf.: {LAB_INFO.phones.join(" · ")}
      </p>
    </section>
  );
}

/**
 * The oficio portada: the front of the boleta once the sheet is folded in
 * half, so it lives in the top half of the sheet, as a card would. Printers
 * do not always put the page where the screen does (the clinic's printed it
 * half an inch low, which put the address on the crease), so the foot stays
 * a full inch above the fold, and the middle sits centred between the top
 * line and the foot.
 */
function CoverFront({ report }: { report: BoletaReport }) {
  const pet = report.patient.pet;
  return (
    <section className="flex h-full flex-col px-[0.7in] pt-[0.55in] pb-[1in] text-center text-black">
      <div className="flex items-baseline justify-between text-[11.5px]">
        <span className="tracking-[0.14em] uppercase">{LAB_INFO.clinic}</span>
        <span className="tracking-[0.04em]">Fecha: {dayShort(stampDay(report.printedAt))}</span>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center py-3">
        <BioanalisisLogo size="md" />
        <p className="mt-4 font-serif text-[29px] leading-tight italic">{LAB_INFO.legalName}</p>
        <p className="mt-1 text-[11px] tracking-[0.2em] uppercase">{LAB_INFO.name}</p>
        <span aria-hidden="true" className="mt-5 h-px w-[1.1in] bg-black/45" />
        <p className="mt-4 text-[10.5px] tracking-[0.2em] uppercase">Paciente</p>
        <p className="mt-1 max-w-full text-[24px] leading-tight font-semibold text-balance uppercase">{subjectName(report.patient)}</p>
        {pet && <p className="mt-1 text-[11px] tracking-[0.08em] uppercase">Propietario: {ownerName(pet)}</p>}
        <p className="mt-1.5 font-mono text-[13px] tracking-[0.06em]">Nº {reportNumber(report.number)}</p>
      </div>
      <p className="border-t border-black/30 pt-2 text-[10.5px] leading-snug text-balance">
        {LAB_INFO.address} · Tlf.: {LAB_INFO.phones.join(" · ")}
      </p>
    </section>
  );
}

/**
 * Tick marks at both edges of the fold line, inside the side margins. The
 * "doblar aquí" label (screen only) sits between two half-sheet boletas; on a
 * single boleta the fold crosses the results, so it is left out.
 */
function FoldMarks({ label, className = "" }: { label: boolean; className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-between ${className}`}>
      <span className="h-px w-[0.28in] bg-black/40" />
      {label && <span className="text-[7px] tracking-[0.2em] text-black/35 uppercase print:hidden">doblar aquí</span>}
      <span className="h-px w-[0.28in] bg-black/40" />
    </div>
  );
}

/**
 * Every printed page of the boleta, in order. Oficio: one sheet with all of
 * it, and with `cover` the back of that sheet first, marked data-dorso: the
 * print page sends it to the printer on its own (the printer prints one side
 * at a time), and every other print leaves it out. Two boletas per sheet: the
 * front of each sheet, and with `cover` the back of the first one. One per
 * sheet: the portada first when asked for, then one sheet per boleta.
 */
export function BoletaPages({ report, paper, cover }: { report: BoletaReport; paper: Paper; cover: boolean }) {
  const size = PAPERS[paper];
  if (size.fit && !cover) return <OneSheet report={report} size={size} />;
  if (size.fit) {
    return (
      <>
        <SheetLabel>Portada · se imprime primero, sola</SheetLabel>
        <div data-dorso="" className="boleta-sheet relative bg-white" style={{ width: size.width, height: size.height }}>
          <div className="h-1/2">
            <Portada report={report} large />
          </div>
          {/* Where the sheet folds, on screen only: nothing is printed on the outside of the fold. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center gap-2 px-[0.3in] text-[9px] tracking-[0.2em] text-black/35 uppercase print:hidden"
          >
            <span className="h-0 flex-1 border-t border-dashed border-black/30" />
            <span>doblez · la portada queda por fuera</span>
            <span className="h-0 flex-1 border-t border-dashed border-black/30" />
          </div>
        </div>
        <SheetLabel>Resultados · en la cara en blanco de esa misma hoja</SheetLabel>
        <OneSheet report={report} size={size} folded />
      </>
    );
  }

  const panels = paginate(report.content, report.facts, paper);
  const pages = panels.length;
  const sheet = (key: string, children: React.ReactNode, fold = false) => (
    <div key={key} className="boleta-sheet relative bg-white" style={{ width: size.width, height: size.height }}>
      {children}
      {fold && <FoldMarks label={size.perSheet === 2} />}
    </div>
  );
  const half = (key: string, children: React.ReactNode) => (
    <div key={key} className="h-1/2">
      {children}
    </div>
  );

  if (size.perSheet === 1) {
    return (
      <>
        {cover && sheet("cover", <Portada report={report} />)}
        {panels.map((lines, i) => sheet(`p${i}`, <BoletaPanel report={report} lines={lines} page={i + 1} pages={pages} />, size.fold))}
      </>
    );
  }

  const out: React.ReactNode[] = [];
  for (let i = 0; i < panels.length; i += 2) {
    out.push(
      sheet(
        `s${i}`,
        <>
          {half("a", <BoletaPanel report={report} lines={panels[i]} page={i + 1} pages={pages} />)}
          {panels[i + 1] && half("b", <BoletaPanel report={report} lines={panels[i + 1]} page={i + 2} pages={pages} />)}
        </>,
        true,
      ),
    );
    if (cover && i === 0) out.push(sheet("cover", <>{half("a", <Portada report={report} />)}</>));
  }
  return <>{out}</>;
}

/** What a sheet is, above it on screen; never printed. */
function SheetLabel({ children }: { children: React.ReactNode }) {
  return <p className="-mb-4 w-[8.5in] max-w-full text-[12px] font-medium tracking-[0.04em] text-navy uppercase print:hidden">{children}</p>;
}

/** How many sheets of paper a printing takes. */
export function sheetCount(report: BoletaReport, paper: Paper, cover: boolean) {
  const size = PAPERS[paper];
  // On oficio the portada goes on the back of the same sheet.
  if (size.fit) return 1;
  const panels = paginate(report.content, report.facts, paper).length;
  // On two-per-sheet papers the portada goes on the back of the first sheet.
  return size.perSheet === 1 ? panels + (cover ? 1 : 0) : Math.ceil(panels / 2);
}

