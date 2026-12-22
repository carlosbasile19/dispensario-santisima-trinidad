import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { renderLabReportPdf } = await import("../src/lib/lab/pdf/render.tsx");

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
