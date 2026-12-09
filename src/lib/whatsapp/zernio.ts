import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { call, list, ZernioError } from "./zernio-client";
export { ZernioError };

// The few Zernio endpoints the clinic uses (https://docs.zernio.com). Zernio
// is a Meta Tech Provider: it connects the clinic's number to the WhatsApp
// Cloud API (with Coexistence, so the number stays in the WhatsApp Business
// app) and relays Meta's webhooks, signed, to /api/whatsapp/webhook.

const str = (value: unknown) => (typeof value === "string" ? value : "");

// Connecting ---------------------------------------------------------------------

/**
 * Starts WhatsApp authorization for the clinic's profile.
 * The browser comes back to `redirectUrl` with `connected=whatsapp&accountId=…`
 * or `error=…`.
 */
export async function getConnectUrl(
  apiKey: string,
  { profileId, redirectUrl, reconnectAccountId }: { profileId: string; redirectUrl: string; reconnectAccountId?: string },
) {
  const data = await call<{ authUrl?: unknown }>(apiKey, "/connections", {
    method: "POST",
    body: { platform: "whatsapp", profileId, redirectUrl, reconnectAccountId },
  });
  const authUrl = str(data?.authUrl);
  if (!/^https:\/\//.test(authUrl)) throw new ZernioError("Zernio no devolvió el enlace de conexión", 201, "invalid_response");
  return authUrl;
}

export type ZernioAccount = { id: string; username: string; displayName: string; active: boolean };

/** The profile's WhatsApp accounts, to check an account id the browser brought back. */
export async function listWhatsAppAccounts(apiKey: string, profileId: string): Promise<ZernioAccount[]> {
  const accounts = await list<Record<string, unknown>>(apiKey, "/accounts", { profileId, platform: "whatsapp" });
  return accounts
    .map((account) => ({
      id: str(account.id),
      username: str(account.username),
      displayName: str(account.displayName),
      active: account.status === "connected",
    }))
    .filter((account) => account.id);
}

const whatsAppPath = (accountId: string) => `/channels/whatsapp/${encodeURIComponent(accountId)}`;

export type NumberInfo = {
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string;
  messagingLimitTier: string;
  status: string;
};

/** Meta's live view of the number (Zernio runs a link probe): its status, quality and daily limit. */
export async function getNumberInfo(apiKey: string, accountId: string): Promise<NumberInfo> {
  const data = await call<{ phone?: Record<string, unknown> }>(apiKey, whatsAppPath(accountId));
  const phone = data?.phone ?? {};
  return {
    displayPhoneNumber: str(phone.displayPhoneNumber),
    verifiedName: str(phone.verifiedName),
    qualityRating: str(phone.qualityRating),
    messagingLimitTier: str(phone.messagingLimitTier),
    status: str(phone.status),
  };
}

// Templates ------------------------------------------------------------------------

export type ZernioTemplate = { id: string; name: string; language: string; status: string; category: string; reason: string | null };

function readTemplate(t: Record<string, unknown>): ZernioTemplate {
  const reason = str(t.rejectedReason);
  const status = str(t.status).toUpperCase();
  return {
    id: str(t.id), name: str(t.name), language: str(t.language), status, category: str(t.category),
    reason: status === "REJECTED" && reason && reason !== "NONE" ? reason.slice(0, 1000) : null,
  };
}

export async function listTemplates(apiKey: string, accountId: string): Promise<ZernioTemplate[]> {
  const templates = await list<Record<string, unknown>>(apiKey, `${whatsAppPath(accountId)}/templates`);
  return templates.map(readTemplate);
}

/** Submits a template to Meta's review (usually minutes, up to 24 hours). */
export async function createTemplate(
  apiKey: string,
  template: { accountId: string; name: string; language: string; category: "UTILITY" | "MARKETING"; components: unknown[]; ttlSeconds?: number },
): Promise<ZernioTemplate> {
  const t = await call<Record<string, unknown>>(apiKey, `${whatsAppPath(template.accountId)}/templates`, {
    idempotencyKey: randomUUID(),
    method: "POST",
    body: {
      name: template.name,
      category: template.category,
      language: template.language,
      parameterFormat: "positional",
      components: template.components,
      ...(template.ttlSeconds ? { messageSendTtlSeconds: template.ttlSeconds } : {}),
    },
  });
  return readTemplate(t);
}

/** Corrects an existing rejected variant and sends it back to Meta's review. */
export async function updateTemplate(
  apiKey: string,
  template: { accountId: string; templateId: string; components: unknown[]; ttlSeconds?: number },
): Promise<ZernioTemplate> {
  const t = await call<Record<string, unknown>>(apiKey, `${whatsAppPath(template.accountId)}/templates/${encodeURIComponent(template.templateId)}`, {
    method: "PATCH",
    body: {
      components: template.components,
      ...(template.ttlSeconds ? { messageSendTtlSeconds: template.ttlSeconds } : {}),
    },
  });
  return readTemplate(t);
}

// Sending ----------------------------------------------------------------------------

/**
 * Sends an approved template to a phone number (it needs no earlier chat).
 * Answers WhatsApp's message id (wamid) and Zernio's conversation id.
 */
export async function sendTemplate(
  apiKey: string,
  {
    accountId,
    idempotencyKey,
    toE164,
    name,
    language,
    params,
    document,
  }: {
    accountId: string;
    idempotencyKey: string;
    toE164: string;
    name: string;
    language: string;
    params: string[];
    /** For a template with a document header: a link Meta can download (a signed URL) and the name the patient sees. */
    document?: { link: string; filename: string };
  },
) {
  const components = [
    ...(document ? [{ type: "header", parameters: [{ type: "document", document }] }] : []),
    ...(params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : []),
  ];
  const data = await call<{ messageId?: string; conversationId: string }>(apiKey, "/messages", {
    method: "POST",
    idempotencyKey,
    body: { accountId, to: toE164, template: { elements: [{ name, language, components }] } },
  });
  return { messageId: str(data.messageId), conversationId: data.conversationId };
}

/**
 * Sends a plain text in a conversation whose 24-hour window is open (the
 * patient has just written or tapped a button). The idempotency key makes a
 * retried webhook send it only once.
 */
export async function sendText(
  apiKey: string,
  { conversationId, text, idempotencyKey }: { conversationId: string; text: string; idempotencyKey: string },
) {
  const data = await call<{ messageId?: string }>(apiKey, "/messages", {
    method: "POST", body: { conversationId, message: text }, idempotencyKey,
  });
  return { messageId: str(data.messageId) };
}

// Webhooks ------------------------------------------------------------------------------

/** X-Zernio-Signature is the lowercase hex HMAC-SHA256 of the raw body with the subscription's secret. */
export function verifySignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature.trim())) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(signature.trim(), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
