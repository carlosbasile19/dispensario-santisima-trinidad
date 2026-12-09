// Sets the clinic up in your existing Zernio account (the same team other
// projects use) and prints the three values the platform needs in Vercel.
//
//   ZERNIO_ADMIN_KEY=sk_... SITE_URL=https://<production-domain> node scripts/zernio-setup.mjs
//
// ZERNIO_ADMIN_KEY is a full-access key of the Zernio team owner (Zernio →
// Settings → API keys). It is used only by this run and never stored. The
// script:
//   1. finds or creates the profile "Centro Médico Integral Santísima Trinidad"
//      (externalId dst-clinic) with zero content retention: Zernio keeps ids
//      and statuses, never message text, which suits patient data;
//   2. verifies the clinic's existing WhatsApp webhook and reads its signing secret;
//   3. creates an API key limited to the profile. Each successful run issues a new
//      key. Update Vercel and revoke the superseded key in Zernio.
import { randomUUID } from "node:crypto";
import "./lib/load-typescript.mjs";

const { call, list } = await import("../src/lib/whatsapp/zernio-client.ts");

const PROFILE = {
  name: "Centro Médico Integral Santísima Trinidad",
  externalId: "dst-clinic",
  description: "WhatsApp del centro (plataforma DST)",
  timezone: "America/Caracas",
};
const EVENTS = [
  "message.received",
  "message.delivered",
  "message.read",
  "message.failed",
  "account.connected",
  "account.disconnected",
  "whatsapp.template.status_updated",
];

const adminKey = process.env.ZERNIO_ADMIN_KEY?.trim();
const site = process.env.SITE_URL?.trim().replace(/\/$/, "");
if (!adminKey || !site || !/^https:\/\/[^/]+$/.test(site)) {
  console.error("Usage: ZERNIO_ADMIN_KEY=<full-access key> SITE_URL=https://<production-domain> node scripts/zernio-setup.mjs");
  process.exit(1);
}
const webhookUrl = `${site}/api/whatsapp/webhook`;

// 1. The clinic's profile ---------------------------------------------------------------
let profile = (await list(adminKey, "/profiles", { externalId: PROFILE.externalId }))[0];
if (profile) {
  console.log(`Profile found: ${profile.name} (${profile.id})`);
} else {
  try {
    profile = await call(adminKey, "/profiles", { method: "POST", idempotencyKey: randomUUID(), body: { ...PROFILE, contentRetention: "none" } });
  } catch (error) {
    // Zero content retention needs the team owner; create it without and warn.
    if (error.code !== "insufficient_permissions") throw error;
    profile = await call(adminKey, "/profiles", { method: "POST", idempotencyKey: randomUUID(), body: PROFILE });
    console.warn("Created the profile without zero content retention (only the team owner can turn it on).");
  }
  console.log(`Profile created: ${profile.name} (${profile.id})`);
}
if (profile.contentRetention !== "none") {
  try {
    await call(adminKey, `/profiles/${encodeURIComponent(profile.id)}`, { method: "PATCH", body: { contentRetention: "none" } });
    console.log("Zero content retention: on.");
  } catch (error) {
    console.warn(`Could not turn on zero content retention (${error.message}). Turn it on in Zernio if you can.`);
  }
}

// v2 can read the clinic's event subscriptions. The dashboard provisions WhatsApp events.
const webhooks = await list(adminKey, "/webhooks");
const webhook = webhooks.find((candidate) =>
  candidate.url === webhookUrl && candidate.isActive && candidate.hasSecret &&
  candidate.profileIds.length === 1 && candidate.profileIds[0] === profile.id &&
  candidate.accountIds.length === 0 && EVENTS.every((event) => candidate.events.includes(event))
);
if (!webhook) {
  throw new Error(`In https://zernio.com/dashboard/webhooks, create or update an active, signed webhook for ${webhookUrl}. ` +
    `Limit it to profile ${profile.id}, leave the account filter empty, and subscribe to ${EVENTS.join(", ")}. Then rerun setup.`);
}
const { secret } = await call(adminKey, `/webhooks/${encodeURIComponent(webhook.id)}/credentials`);
if (!secret) throw new Error("Run setup with the team owner's or an admin's key to read the webhook signing secret.");

// Issue the profile key only after verifying the subscription and its credentials.
const apiKey = await call(adminKey, "/api-keys", {
  method: "POST",
  body: { name: "Santísima Trinidad · plataforma", scope: "profiles", profileIds: [profile.id], permission: "read-write" },
});
if (!apiKey?.key) throw new Error("Zernio did not return the new key.");
console.log(`API key created: ${apiKey.name ?? "Santísima Trinidad · plataforma"} (${apiKey.keyPreview ?? apiKey.id})`);

console.log(`
Add these to Vercel (Project → Settings → Environment Variables, Production
and Preview), then redeploy:

ZERNIO_API_KEY=${apiKey.key}
ZERNIO_PROFILE_ID=${profile.id}
ZERNIO_WEBHOOK_SECRET=${secret}

Then, in the platform: Administración → WhatsApp → Conectar WhatsApp, with
the clinic's phone at hand, and "Enviar a Meta para revisión".`);
