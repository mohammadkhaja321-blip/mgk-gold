import { assertDelhiveryConfigured } from "./delhivery.config";
import { DelhiveryError, sanitizeSecret } from "./delhivery.types";

export interface DelhiveryRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  jsonBody?: unknown;
  formBody?: string;
  contentType?: string;
  /** ONLY set true for strictly idempotent requests (GET/read). NEVER true for shipment creation! */
  retryable?: boolean;
  timeoutMs?: number;
}

function buildUrl(baseUrl: string, path: string, query?: DelhiveryRequestOptions["query"]): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}${normalizedPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function delhiveryRequest<T = unknown>(
  options: DelhiveryRequestOptions
): Promise<{ status: number; data: T; rawText: string }> {
  const cfg = assertDelhiveryConfigured();
  const method = options.method || "GET";
  const url = buildUrl(cfg.baseUrl, options.path, options.query);
  const timeoutMs = options.timeoutMs || cfg.timeoutMs;
  const maxAttempts = options.retryable ? 1 + cfg.maxRetries : 1;

  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        Authorization: `Token ${cfg.apiToken}`,
        Accept: "application/json",
      };

      let body: string | undefined;
      if (options.formBody !== undefined) {
        headers["Content-Type"] = options.contentType || "application/x-www-form-urlencoded";
        body = options.formBody;
      } else if (options.jsonBody !== undefined) {
        headers["Content-Type"] = options.contentType || "application/json";
        body = JSON.stringify(options.jsonBody);
      }

      const res = await fetch(url, {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: unknown = {};
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { raw: rawText };
        }
      }

      if (res.ok) {
        return { status: res.status, data: parsed as T, rawText };
      }

      // Retry transient 429/5xx ONLY when caller marked request retryable
      if (options.retryable && attempt < maxAttempts && (res.status === 429 || res.status >= 500)) {
        await sleep(300 * Math.pow(2, attempt - 1));
        continue;
      }

      const safeMessage = sanitizeSecret(
        typeof (parsed as { rmk?: string; error?: string; message?: string })?.rmk === "string"
          ? (parsed as { rmk: string }).rmk
          : typeof (parsed as { error?: string })?.error === "string"
            ? (parsed as { error: string }).error
            : typeof (parsed as { message?: string })?.message === "string"
              ? (parsed as { message: string }).message
              : `Delhivery request failed (HTTP ${res.status})`,
        cfg.apiToken
      );

      throw new DelhiveryError(
        safeMessage,
        res.status >= 400 && res.status < 500 ? res.status : 502,
        res.status === 401 || res.status === 403 ? "DELHIVERY_AUTH_FAILED" : "DELHIVERY_HTTP_ERROR",
        parsed
      );
    } catch (err) {
      if (err instanceof DelhiveryError) {
        throw err;
      }
      const isAbort = err instanceof Error && err.name === "AbortError";
      lastErr = err;

      if (options.retryable && attempt < maxAttempts) {
        await sleep(300 * Math.pow(2, attempt - 1));
        continue;
      }

      throw new DelhiveryError(
        isAbort
          ? "Delhivery API request timed out. For shipment creation, reconcile by order ID before retrying."
          : sanitizeSecret(
              err instanceof Error ? err.message : "Could not reach Delhivery API",
              cfg.apiToken
            ),
        isAbort ? 504 : 502,
        isAbort ? "DELHIVERY_TIMEOUT" : "DELHIVERY_NETWORK_ERROR"
      );
    } finally {
      clearTimeout(timer);
    }
  }

  throw new DelhiveryError(
    sanitizeSecret(lastErr instanceof Error ? lastErr.message : "Delhivery request failed", cfg.apiToken),
    502,
    "DELHIVERY_RETRY_EXHAUSTED"
  );
}
