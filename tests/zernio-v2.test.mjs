import "../scripts/lib/load-typescript.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const zernio = await import("../src/lib/whatsapp/zernio.ts");
const { call } = await import("../src/lib/whatsapp/zernio-client.ts");

test("account lookup follows opaque cursors and preserves the profile and platform filters", async (t) => {
  const cursors = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.origin + url.pathname, "https://api.zernio.com/v2/accounts");
    assert.equal(url.searchParams.get("profileId"), "clinic");
    assert.equal(url.searchParams.get("platform"), "whatsapp");
    const cursor = url.searchParams.get("cursor");
    cursors.push(cursor);
    return Response.json({
      data: [{ id: cursor ? "second" : "first", status: cursor ? "connected" : "parked" }],
      pagination: { hasMore: !cursor, nextCursor: cursor ? null : "+/=" },
    });
  });
  const accounts = await zernio.listWhatsAppAccounts("key", "clinic");
  assert.deepEqual(accounts.map(({ id, active }) => [id, active]), [["first", false], ["second", true]]);
  assert.deepEqual(cursors, [null, "+/="]);
});

test("a retryable 429 reuses the key and a 202 polls the job without repeating the write", async (t) => {
  const paths = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    paths.push(url.pathname);
    if (paths.length <= 2) {
      assert.equal(init.headers["Idempotency-Key"], "stable");
      if (paths.length === 1) return Response.json({ error: { code: "rate_limited", retryable: true } }, { status: 429, headers: { "Retry-After": "0" } });
      return Response.json({ id: "job", status: "queued" }, { status: 202 });
    }
    assert.equal(init.method, "GET");
    return Response.json({ status: "succeeded", result: { id: "done" } });
  });
  assert.deepEqual(await call("key", "/profiles", { method: "POST", idempotencyKey: "stable" }), { id: "done" });
  assert.deepEqual(paths, ["/v2/profiles", "/v2/profiles", "/v2/jobs/job"]);
});

test("429 Retry-After takes precedence over the default backoff", async (t) => {
  const times = [];
  t.mock.method(globalThis, "fetch", async () => {
    times.push(performance.now());
    return times.length === 1
      ? Response.json({ error: { code: "rate_limited", retryable: true } }, { status: 429, headers: { "Retry-After": "1" } })
      : Response.json({ id: "ok" });
  });
  assert.deepEqual(await call("key", "/profiles"), { id: "ok" });
  assert.ok(times[1] - times[0] >= 990);
});

test("a failed job surfaces the job error without resubmitting", async (t) => {
  const paths = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    paths.push(url.pathname);
    return paths.length === 1
      ? Response.json({ id: "job", status: "queued" }, { status: 202 })
      : Response.json({ status: "failed", error: { code: "invalid_resource_state", message: "Job refused" } });
  });
  await assert.rejects(call("key", "/profiles", { method: "POST" }), { code: "invalid_resource_state", message: "Job refused" });
  assert.deepEqual(paths, ["/v2/profiles", "/v2/jobs/job"]);
});

test("connection setup sends only v2 fields and keeps the callback and reconnect account", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/v2/connections");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { platform: "whatsapp", profileId: "p", redirectUrl: "https://clinic.test/callback", reconnectAccountId: "a" });
    return Response.json({ status: "awaiting_authorization", authUrl: "https://example.com/signup" }, { status: 201 });
  });
  assert.equal(await zernio.getConnectUrl("key", { profileId: "p", redirectUrl: "https://clinic.test/callback", reconnectAccountId: "a" }), "https://example.com/signup");
});

test("number status retains Meta's quality and messaging limit", async (t) => {
  const phone = { displayPhoneNumber: "+15550000000", verifiedName: "Clinic", qualityRating: "GREEN", messagingLimitTier: "TIER_1K", status: "CONNECTED" };
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.pathname, "/v2/channels/whatsapp/account");
    assert.equal(url.search, "");
    return Response.json({ phone });
  });
  assert.deepEqual(await zernio.getNumberInfo("key", "account"), phone);
});

test("template creation sends a keyed positional template with its delivery TTL", async (t) => {
  const components = [{ type: "body", text: "Hello" }];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/v2/channels/whatsapp/clinic/templates");
    assert.ok(init.headers["Idempotency-Key"]);
    assert.deepEqual(JSON.parse(init.body), { name: "visit", category: "UTILITY", language: "es", parameterFormat: "positional", components, messageSendTtlSeconds: 43200 });
    return Response.json({ id: "template", name: "visit", category: "UTILITY", language: "es", status: "PENDING" }, { status: 201 });
  });
  const template = await zernio.createTemplate("key", { accountId: "clinic", name: "visit", category: "UTILITY", language: "es", components, ttlSeconds: 43200 });
  assert.equal(template.id, "template");
});

test("template delivery includes the document header, ordered parameters and outbox key", async (t) => {
  const document = { link: "https://clinic.test/sample.pdf", filename: "sample.pdf" };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/v2/messages");
    assert.equal(init.headers["Idempotency-Key"], "lab-delivery");
    assert.deepEqual(JSON.parse(init.body), {
      accountId: "clinic", to: "+15550000000", template: { elements: [{
        name: "results", language: "es", components: [
          { type: "header", parameters: [{ type: "document", document }] },
          { type: "body", parameters: [{ type: "text", text: "Ana" }] },
        ],
      }] },
    });
    return Response.json({ conversationId: "conv", messageId: "wamid" });
  });
  assert.deepEqual(await zernio.sendTemplate("key", {
    accountId: "clinic", idempotencyKey: "lab-delivery", toE164: "+15550000000", name: "results", language: "es", params: ["Ana"], document,
  }), { conversationId: "conv", messageId: "wamid" });
});

test("conversation replies use the incoming event's idempotency key", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/v2/messages");
    assert.equal(init.headers["Idempotency-Key"], "reply");
    assert.deepEqual(JSON.parse(init.body), { conversationId: "conv", message: "Hola" });
    return Response.json({ messageId: "wamid", conversationId: "conv" });
  });
  assert.deepEqual(await zernio.sendText("key", { conversationId: "conv", text: "Hola", idempotencyKey: "reply" }), { messageId: "wamid" });
});
