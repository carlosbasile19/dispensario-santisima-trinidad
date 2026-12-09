import "server-only";
import { setTimeout as wait } from "node:timers/promises";

export class ZernioError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly platformCode: string | null = null) {
    super(message);
    this.name = "ZernioError";
  }

  get deliveryCode() {
    if (this.code === "platform_api_error" && this.platformCode) return this.platformCode;
    return this.code ?? String(this.status);
  }
}

type Query = Record<string, string | undefined>;
type Options = { method?: string; query?: Query; body?: unknown; idempotencyKey?: string };
type Problem = { code?: string; message?: string; retryable?: boolean; details?: { metaCode?: number; platformError?: { code?: number } } };

function retryDelay(header: string | null, attempt: number) {
  if (header !== null) {
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    const until = Date.parse(header);
    if (Number.isFinite(until)) return Math.max(0, until - Date.now());
  }
  return 500 * 2 ** attempt;
}

async function request(apiKey: string, path: string, { method = "GET", query, body, idempotencyKey }: Options) {
  const url = new URL(`https://api.zernio.com/v2${path}`);
  if (url.origin !== "https://api.zernio.com" || !url.pathname.startsWith("/v2/")) throw new Error("Invalid Zernio path");
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, value);
  const init = {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error" as const,
    cache: "no-store" as const,
  };
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
      text = await response.text();
    } catch {
      throw new ZernioError("Zernio no respondió", 0, "network");
    }
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new ZernioError("Respuesta inválida de Zernio", response.status, "invalid_response");
    }
    if (response.ok) return { status: response.status, data };
    const problem: Problem = data?.error ?? {};
    const delay = retryDelay(response.status === 429 ? response.headers.get("Retry-After") : null, attempt);
    if (problem.retryable !== true || attempt >= 2 || delay > 2_147_483_647) {
      const platformCode = problem.details?.metaCode ?? problem.details?.platformError?.code;
      throw new ZernioError(problem.message || `Zernio respondió ${response.status}`, response.status, problem.code ?? null, platformCode == null ? null : String(platformCode));
    }
    await wait(delay);
  }
}

export async function call<T>(apiKey: string, path: string, options: Options = {}): Promise<T> {
  const { status, data } = await request(apiKey, path, options);
  if (status !== 202) return data;
  const id = data?.id ?? data?.jobId;
  if (typeof id !== "string" || !id) throw new ZernioError("Falta el identificador del trabajo", status, "invalid_response");
  for (;;) {
    const { data: job } = await request(apiKey, `/jobs/${encodeURIComponent(id)}`, {});
    if (job?.status === "succeeded") return job.result;
    if (job?.status === "failed") {
      const error = job.error ?? job.errors?.[0];
      throw new ZernioError(error?.message ?? "Falló el trabajo de Zernio", 200, error?.code ?? "job_failed");
    }
    if (job?.status !== "running" && job?.status !== "queued") throw new ZernioError("Estado de trabajo desconocido", 200, "invalid_response");
    await wait(1000);
  }
}

export async function list<T>(apiKey: string, path: string, query: Query = {}): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await call<{ data: T[]; pagination: { nextCursor: string | null; hasMore: boolean } }>(
      apiKey, path, { query: { ...query, cursor } },
    );
    rows.push(...page.data);
    if (page.pagination.hasMore === false) return rows;
    cursor = page.pagination.nextCursor ?? undefined;
    if (!cursor || seen.has(cursor)) throw new ZernioError("Cursor de Zernio inválido", 200, "invalid_response");
    seen.add(cursor);
  }
}
