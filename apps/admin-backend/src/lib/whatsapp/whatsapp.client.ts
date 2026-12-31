/**
 * WhatsApp Cloud API — Meta Graph API HTTP Client.
 * Handles Bearer auth, timeouts, clean error parsing, and secret redaction.
 */
import { getWhatsAppConfig } from "./whatsapp.config";
import { redactSecrets } from "./whatsapp.utils";

export class WhatsAppApiError extends Error {
  statusCode: number;
  code: string;
  metaSubcode?: number;
  details?: unknown;

  constructor(
    message: string,
    options: { statusCode?: number; code?: string; metaSubcode?: number; details?: unknown } = {}
  ) {
    super(redactSecrets(message));
    this.name = "WhatsAppApiError";
    this.statusCode = options.statusCode ?? 500;
    this.code = options.code ?? "WHATSAPP_ERROR";
    this.metaSubcode = options.metaSubcode;
    this.details = options.details;
  }
}

export interface MetaRequestResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  errorCode?: string;
  errorSubcode?: number;
}

export async function metaGraphRequest<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: "GET" | "POST" | "DELETE";
    body?: unknown;
    query?: Record<string, string | number | undefined>;
    absoluteUrl?: string;
    accessTokenOverride?: string;
  } = {}
): Promise<MetaRequestResult<T>> {
  const cfg = getWhatsAppConfig();
  const token = options.accessTokenOverride || cfg.accessToken;
  if (!token) {
    return {
      ok: false,
      status: 503,
      error: "WHATSAPP_ACCESS_TOKEN is not configured on the backend.",
      errorCode: "NOT_CONFIGURED",
    };
  }

  let url: string;
  if (options.absoluteUrl) {
    url = options.absoluteUrl;
  } else {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const u = new URL(`${cfg.graphBaseUrl}${cleanPath}`);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined && value !== "") {
          u.searchParams.set(key, String(value));
        }
      }
    }
    url = u.toString();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    const init: RequestInit = {
      method: options.method || "GET",
      headers,
      signal: controller.signal,
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }

    const res = await fetch(url, init);
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { raw: text.slice(0, 400) };
      }
    }

    if (!res.ok) {
      const metaErr = (json.error && typeof json.error === "object"
        ? json.error
        : {}) as Record<string, unknown>;
      const title =
        (typeof metaErr.error_user_title === "string" && metaErr.error_user_title) || "";
      const userMsg =
        (typeof metaErr.error_user_msg === "string" && metaErr.error_user_msg) || "";
      const baseMsg =
        (typeof metaErr.message === "string" && metaErr.message) ||
        `Meta Graph API returned HTTP ${res.status}`;
      const combined = [baseMsg, title, userMsg].filter(Boolean).join(" — ");

      return {
        ok: false,
        status: res.status,
        data: json as T,
        error: redactSecrets(combined),
        errorCode:
          metaErr.code !== undefined ? String(metaErr.code) : `HTTP_${res.status}`,
        errorSubcode:
          typeof metaErr.error_subcode === "number" ? metaErr.error_subcode : undefined,
      };
    }

    return { ok: true, status: res.status, data: json as T };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      error: isAbort
        ? `Meta Graph API timed out after ${cfg.timeoutMs}ms`
        : redactSecrets(err instanceof Error ? err.message : String(err)),
      errorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchMetaPhoneNumberDetails(phoneNumberId: string) {
  return metaGraphRequest<{
    id: string;
    display_phone_number?: string;
    verified_name?: string;
    quality_rating?: string;
    messaging_limit_tier?: string;
    code_verification_status?: string;
  }>(`/${encodeURIComponent(phoneNumberId)}`, {
    method: "GET",
    query: {
      fields:
        "id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,code_verification_status",
    },
  });
}
