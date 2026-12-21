import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { activeNavHref, navFor, permissionsFor, ROLES } = await import("../src/lib/crm/roles.ts");
const { FEATURES } = await import("../src/lib/crm/features.ts");

const titles = (groups) => groups.map((group) => group.title);
const hrefs = (groups) => groups.flatMap((group) => group.items.map((item) => item.href));

test("Crecimiento is only for the platform administrators, whatever the clinic role", () => {
  for (const role of ROLES) {
    assert.ok(!titles(navFor(role, FEATURES, false)).includes("Crecimiento"), role);
    assert.equal(permissionsFor(role, false).leads, false, role);
    assert.equal(permissionsFor(role, false).campaigns, false, role);
  }
  // A platform administrator keeps what their role gives: an admin sees both, as before.
  const platform = navFor("admin", FEATURES, true);
  assert.deepEqual(platform.find((group) => group.title === "Crecimiento")?.items.map((item) => item.label), ["Leads", "Campañas"]);
  assert.equal(permissionsFor("admin", true).campaigns, true);
  assert.equal(permissionsFor("doctor", true).leads, false);
  // The rest of an administrator's sections are untouched.
  assert.deepEqual(hrefs(navFor("admin", FEATURES, false)).filter((href) => href.includes("contabilidad") || href.includes("miembros")), [
    "/dashboard/contabilidad",
    "/dashboard/miembros",
  ]);
});

test("Presupuesto has its own link, next to Laboratorio, wherever the lab is on", () => {
  for (const role of ROLES) {
    const clinic = navFor(role, FEATURES, false)[0].items.map((item) => item.href);
    assert.equal(clinic[clinic.indexOf("/dashboard/laboratorio") + 1], "/dashboard/laboratorio/presupuesto", role);
  }
  assert.ok(!hrefs(navFor("admin", FEATURES.filter((feature) => feature !== "lab"), false)).includes("/dashboard/laboratorio/presupuesto"));
});

test("Mascotas and Calendarios have no sidebar link: Calendarios is a tab of Agenda", () => {
  for (const role of ROLES) {
    const links = hrefs(navFor(role, FEATURES, true));
    assert.ok(!links.includes("/dashboard/mascotas"), role);
    assert.ok(!links.includes("/dashboard/calendarios"), role);
    assert.deepEqual(navFor(role, FEATURES, false)[0].items.map((item) => item.label).slice(0, 3), ["Inicio", "Agenda", "Pacientes"], role);
  }
});

test("the most specific link is the lit one", () => {
  const items = navFor("admin", FEATURES, true).flatMap((group) => group.items);
  assert.equal(activeNavHref(items, "/dashboard"), "/dashboard");
  assert.equal(activeNavHref(items, "/dashboard/laboratorio"), "/dashboard/laboratorio");
  assert.equal(activeNavHref(items, "/dashboard/laboratorio/0b6f1a2e-1111-4c1b-9d41-6b1e1d1a2b3c"), "/dashboard/laboratorio");
  assert.equal(activeNavHref(items, "/dashboard/laboratorio/presupuesto"), "/dashboard/laboratorio/presupuesto");
  assert.equal(activeNavHref(items, "/dashboard/laboratorio/presupuesto/precios"), "/dashboard/laboratorio/presupuesto");
  assert.equal(activeNavHref(items, "/dashboard/laboratorios"), undefined);
  assert.equal(activeNavHref(items, "/plataforma"), "/plataforma");
  // Sections opened from another one's tabs light that one.
  assert.equal(activeNavHref(items, "/dashboard/calendarios"), "/dashboard/agenda");
  assert.equal(activeNavHref(items, "/dashboard/calendarios/0b6f1a2e-1111-4c1b-9d41-6b1e1d1a2b3c/horario"), "/dashboard/agenda");
  assert.equal(activeNavHref(items, "/dashboard/mascotas/0b6f1a2e-1111-4c1b-9d41-6b1e1d1a2b3c"), "/dashboard/pacientes");
  assert.equal(activeNavHref(items, "/dashboard/agenda/nueva"), "/dashboard/agenda");
});
