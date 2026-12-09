import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const events = ["message.received", "message.delivered", "message.read", "message.failed", "account.connected", "account.disconnected", "whatsapp.template.status_updated"];

const subscriptions = {
  ready: {},
  missing: null,
  inactive: { isActive: false },
  unsigned: { hasSecret: false },
  partial: { events: events.slice(1) },
  unscoped: { profileIds: [] },
  differentProfile: { profileIds: ["other-clinic"] },
  filteredAccounts: { accountIds: ["one-account"] },
};
for (const [scenario, overrides] of Object.entries(subscriptions)) {
  test(`clinic setup with a ${scenario} webhook`, async (t) => {
    const site = "https://clinic.test";
    const previous = { ZERNIO_ADMIN_KEY: process.env.ZERNIO_ADMIN_KEY, SITE_URL: process.env.SITE_URL };
    process.env.ZERNIO_ADMIN_KEY = "test-admin";
    process.env.SITE_URL = site;
    t.after(() => {
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    const output = [];
    t.mock.method(console, "log", (...args) => output.push(args.join(" ")));
    const requests = [];
    const page = (data) => ({ data, pagination: { hasMore: false, nextCursor: null } });
    t.mock.method(globalThis, "fetch", async (url, init) => {
      assert.equal(url.origin, "https://api.zernio.com");
      assert.equal(init.headers.Authorization, "Bearer test-admin");
      requests.push(`${init.method} ${url.pathname}`);
      switch (requests.at(-1)) {
        case "GET /v2/profiles":
          assert.equal(url.searchParams.get("externalId"), "dst-clinic");
          return Response.json(page([]));
        case "POST /v2/profiles":
          assert.ok(init.headers["Idempotency-Key"]);
          assert.equal(JSON.parse(init.body).contentRetention, "none");
          return Response.json({ id: "clinic", name: "Clinic", contentRetention: "none" }, { status: 201 });
        case "GET /v2/webhooks":
          return Response.json(page(overrides ? [{
            id: "subscription", url: `${site}/api/whatsapp/webhook`, hasSecret: true, events, profileIds: ["clinic"], accountIds: [], isActive: true, payloadVersion: 1, ...overrides,
          }] : []));
        case "GET /v2/webhooks/subscription/credentials":
          return Response.json({ secret: "test-secret" });
        case "POST /v2/api-keys":
          assert.deepEqual(JSON.parse(init.body).profileIds, ["clinic"]);
          assert.equal(JSON.parse(init.body).scope, "profiles");
          return Response.json({ id: "new-key", key: "test-key" }, { status: 201 });
        default:
          assert.fail(requests.at(-1));
      }
    });
    const setup = import(`../scripts/zernio-setup.mjs?scenario=${scenario}`);
    if (scenario === "ready") {
      await setup;
      assert.match(output.join("\n"), /ZERNIO_WEBHOOK_SECRET=test-secret/);
      assert.match(output.join("\n"), /ZERNIO_PROFILE_ID=clinic/);
      assert.match(output.join("\n"), /ZERNIO_API_KEY=test-key/);
    } else {
      await assert.rejects(setup, /message\.received/);
      assert.ok(!requests.includes("POST /v2/api-keys"));
    }
  });
}
