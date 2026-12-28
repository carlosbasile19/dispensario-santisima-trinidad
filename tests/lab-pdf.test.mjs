import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { renderLabReportPdf } = await import("../src/lib/lab/pdf/render.tsx");
const { pdf } = await import("@react-pdf/renderer");
const { LabReportDocument } = await import("../src/lib/lab/pdf/document.tsx");

// Inspect the text nodes before react-pdf encodes them with the embedded fonts.
function pdfText(report) {
  const { container } = pdf(LabReportDocument({ report, assets: {} }));
  const values = [];
  function visit(node) {
    if (node.type === "TEXT_INSTANCE") values.push(node.value);
    node.children?.forEach(visit);
  }
  visit(container.document);
  return values;
}

test("WhatsApp and clinic PDFs are unencrypted even when the patient has an ID and birth date", async () => {
  const issued = "2026-12-22T12:00:00Z";
  for (const unsigned of [true, false]) {
    const pdf = await renderLabReportPdf({
      number: 1,
      revision: 1,
      status: "final",
      patient: { first_name: "Ana", last_name: "Ejemplo", id_type: "V", id_number: "12345678", birth_date: "1990-01-01", sex: "F" },
      facts: { sex: "F", age: 36 },
      content: { sampledDay: "2026-12-22", sampledTime: "08:00", patientType: "contado", sections: [], notes: "" },
      signer: { name: "Lcda. Ejemplo", title: "Bioanalista" },
      finalizedAt: issued,
      generatedAt: issued,
      unsigned,
    });
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    assert.equal(pdf.includes("/Encrypt"), false);
  }
});

test("PDF omits blank fields and empty columns while preserving zero and populated fields", async () => {
  const { customRow, newSection } = await import("../src/lib/lab/report.ts");
  const result = { ...customRow("Recuento"), kind: "number", value: "0" };
  const section = { ...newSection("hematologia"), rows: [result, { ...customRow("Vacío"), value: "  ", unit: "%" }] };
  const report = {
    number: 1, revision: 1, status: "final", generatedAt: "2026-12-22T12:00:00Z",
    patient: { first_name: "Ana", last_name: "Ejemplo" },
    facts: { age: null, sex: null },
    content: { sampledDay: "2026-12-22", sampledTime: "08:00", patientType: "contado", sections: [section], notes: "", requestedBy: "  " },
  };

  const labels = () => new Set(pdfText(report));

  const optional = ["Documento", "Edad", "Sexo", "Médico solicitante", "Unidad", "Valor de referencia", "Rango"];
  const sparse = labels();
  await renderLabReportPdf(report);
  for (const label of [...optional, "Vacío", "Sin documento", "—"]) assert.ok(!sparse.has(label), label);
  for (const label of ["Recuento", "0", "Fecha de la muestra"]) assert.ok(sparse.has(label), label);

  Object.assign(report.patient, { id_type: "V", id_number: "12345678", birth_date: "1990-01-01", sex: "F" });
  report.content.requestedBy = "Dra. Ejemplo";
  Object.assign(result, { unit: "%", rules: [{ low: 0, high: 10 }] });
  const complete = labels();
  for (const label of [...optional, "Dra. Ejemplo"]) assert.ok(complete.has(label), label);

  report.patient.pet = { species: "Perro", owner_first_name: "Luis", owner_last_name: "Ejemplo" };
  const pet = labels();
  assert.ok(pet.has("Propietario"));
  assert.ok(!pet.has("Cédula del propietario"));
});

test("the PDF prints recorded susceptibilities in full without counting them as in range", async () => {
  const { applyDictation, normalizeDictation } = await import("../src/lib/lab/dictation.ts");
  const { content } = applyDictation(
    { sampledDay: "2026-12-28", sampledTime: "08:00", patientType: "contado", sections: [], notes: "", requestedBy: "" },
    normalizeDictation({
      panels: ["urocultivo"],
      results: [
        { test: "urocultivo_recuento", value: ">1000000" },
        { test: "atb_ceftriaxona", category: "urocultivo", value: "R" },
        { test: "atb_amikacina", category: "urocultivo", value: "S" },
        { test: "glicemia", value: "90" },
      ],
    }),
  );
  const report = {
    number: 1, revision: 1, status: "draft", generatedAt: "2026-12-28T12:00:00Z",
    patient: { first_name: "Ana", last_name: "Ejemplo" }, facts: { age: null, sex: null }, content,
  };
  const values = pdfText(report);
  assert.equal(values[values.indexOf("Dentro del rango") + 1], "1", "only the glucose has a reference");
  for (const label of ["Urocultivo y antibiograma", "> 1.000.000", "UFC/mL", "Antibiograma", "Ceftriaxona", "Resistente", "Amikacina", "Sensible"]) {
    assert.ok(values.includes(label), label);
  }
  assert.ok(!values.includes("Germen aislado") && !values.includes("Ampicilina"));
});

test("the PDF keeps hepatitis answers beside their own labels and omits blank markers and groups", async () => {
  const { PANEL } = await import("../src/lib/lab/catalog.ts");
  const { addPanel } = await import("../src/lib/lab/report.ts");
  const sections = addPanel([], PANEL.hepatitis_chagas);
  const answers = { hbsag: "NEGATIVO", anti_hbc: "POSITIVO", hepatitis_c_igm: "NEGATIVO" };
  for (const row of sections[0].rows) row.value = answers[row.test] ?? "";
  const values = pdfText({
    number: 1, revision: 1, status: "draft", generatedAt: "2026-12-28T12:00:00Z",
    patient: { first_name: "Ana", last_name: "Ejemplo" }, facts: { age: null, sex: null },
    content: { sampledDay: "2026-12-28", sampledTime: "08:00", patientType: "contado", sections, notes: "", requestedBy: "" },
  });
  const start = values.indexOf("Marcadores virales para hepatitis B");
  assert.deepEqual(values.slice(start, start + 8), [
    "Marcadores virales para hepatitis B", "Antígeno Australia (HBsAg)", "NEGATIVO", "Anticuerpos anti-core (anti-HBc)", "POSITIVO",
    "Marcadores virales para hepatitis C", "Hepatitis C IgM", "NEGATIVO",
  ]);
  for (const label of ["Marcadores virales para hepatitis A", "Hepatitis A IgG", "Hepatitis A IgM", "Otros", "Chagas (Machado Guerreiro)", "Unidad", "Valor de referencia"]) {
    assert.ok(!values.includes(label), label);
  }
});
