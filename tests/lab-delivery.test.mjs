import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

test("validation only signs the report and the manual action sends it as the current member", async (t) => {
  const calls = [];
  const report = "00000000-0000-4000-8000-000000000001";
  const db = {
    from() { return this; },
    update() { return this; },
    eq() { return this; },
    select() { return { data: [{ updated_at: "saved" }] }; },
    rpc(name, args) { calls.push([name, args]); return {}; },
  };
  const mocks = {
    "next/cache": "export function refresh() {}",
    "next/navigation": "export function redirect() {}",
    "@/lib/crm/clinic": "export const isUuid = id => Boolean(id)",
    "@/lib/crm/viewer": "export const getViewer = () => ({ id: 'member', permissions: { labReports: true } })",
    "@/lib/lab/signature": "export const imageFormat = null, SIGNATURE_BUCKET = '', SIGNATURE_MAX_BYTES = 0",
    "@/lib/supabase/admin": "export function createAdminClient() { throw Error('Unexpected admin access') }",
    "@/lib/supabase/server": "export const createClient = () => globalThis.labTest.db",
    "@/lib/lab/report": "export const parseContent = content => ({ content })",
    "@/lib/lab/whatsapp": `
      export const sendOnValidation = id => globalThis.labTest.calls.push(["automatic", id]);
      export function sendLabResults(id, options) {
        globalThis.labTest.calls.push(["manual", id, options]);
        return { ok: true, message: "sent" };
      }
    `,
  };
  globalThis.labTest = { calls, db };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(mocks, specifier)) {
        return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[specifier]) };
      }
      return next(specifier, context);
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globalThis.labTest;
  });

  const actions = await import("../src/app/dashboard/laboratorio/actions.ts");
  const result = await actions.validateLabReport(report, { sampledDay: "2026-12-23", sampledTime: "09:00" }, "draft");
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["finalize_lab_report", { report }]]);

  const form = new FormData();
  form.set("report", report);
  assert.deepEqual(await actions.sendLabReportWhatsApp({}, form), { message: "sent" });
  assert.deepEqual(calls.slice(1), [["manual", report, { by: "member" }]]);
});
