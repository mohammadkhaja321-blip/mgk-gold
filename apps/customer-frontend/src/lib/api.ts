import { createClient } from "@/lib/supabase/client";
import { resolveCustomerApiUrl } from "@/lib/urls";

const TOKEN_KEY = "mgk_customer_token";
const REFRESH_KEY = "mgk_customer_refresh";

export type AuthSession = {
  access_token: string;
  refresh_token: string;
};

export class CustomerApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "CustomerApiError";
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
  }
}

/** Persist JWT for API calls AND sync Supabase cookies for middleware */
export async function applySession(session: AuthSession | null) {
  if (typeof window === "undefined") return;

  if (!session?.access_token) {
    setToken(null);
    const supabase = createClient();
    await supabase.auth.signOut();
    return;
  }

  localStorage.setItem(TOKEN_KEY, session.access_token);
  localStorage.setItem(REFRESH_KEY, session.refresh_token);

  const supabase = createClient();
  const { error } = await supabase.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (error) {
    console.error("Failed to set Supabase session:", error.message);
    throw new Error(error.message);
  }
}

export async function clearSession() {
  await applySession(null);
}

const PUBLIC_AUTH_PATHS = new Set([
  "/api/auth/send-otp",
  "/api/auth/verify-otp",
  "/api/auth/login",
  "/api/auth/signup",
  "/api/auth/resend-confirmation",
]);

let refreshInFlight: Promise<string | null> | null = null;

function isTokenExpiredOrExpiring(token: string, skewSeconds = 30): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== "number") return false;
    return payload.exp * 1000 <= Date.now() + skewSeconds * 1000;
  } catch {
    return true;
  }
}

function saveTokens(session: AuthSession) {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, session.access_token);
  localStorage.setItem(REFRESH_KEY, session.refresh_token);
}

/** Single-flight token refresh shared across concurrent API requests */
export async function refreshAccessToken(
  { force = false }: { force?: boolean } = {}
): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const supabase = createClient();
    try {
      if (!force) {
        const { data: sessionData } = await supabase.auth.getSession();
        const existing = sessionData?.session;
        if (
          existing?.access_token &&
          existing.refresh_token &&
          !isTokenExpiredOrExpiring(existing.access_token)
        ) {
          saveTokens({
            access_token: existing.access_token,
            refresh_token: existing.refresh_token,
          });
          return existing.access_token;
        }
      }

      const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
      if (!refreshErr && refreshed?.session?.access_token && refreshed.session.refresh_token) {
        saveTokens({
          access_token: refreshed.session.access_token,
          refresh_token: refreshed.session.refresh_token,
        });
        return refreshed.session.access_token;
      }

      // Fallback to refresh token persisted in localStorage if cookie session was cleared
      const storedRefresh = localStorage.getItem(REFRESH_KEY);
      if (storedRefresh) {
        const { data: fallback, error: fallbackErr } = await supabase.auth.refreshSession({
          refresh_token: storedRefresh,
        });
        if (!fallbackErr && fallback?.session?.access_token && fallback.session.refresh_token) {
          saveTokens({
            access_token: fallback.session.access_token,
            refresh_token: fallback.session.refresh_token,
          });
          return fallback.session.access_token;
        }
      }

      return null;
    } catch (err) {
      console.error("Failed to refresh customer session:", err);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

function formatApiError(data: Record<string, unknown>, status: number): string {
  if (typeof data.error === "string" && data.error) return data.error;
  if (data.error && typeof data.error === "object") {
    const errObj = data.error as {
      formErrors?: unknown[];
      fieldErrors?: Record<string, unknown[]>;
    };
    const parts: string[] = [];
    if (Array.isArray(errObj.formErrors)) {
      for (const msg of errObj.formErrors) {
        if (typeof msg === "string" && msg) parts.push(msg);
      }
    }
    if (errObj.fieldErrors && typeof errObj.fieldErrors === "object") {
      for (const [field, msgs] of Object.entries(errObj.fieldErrors)) {
        if (Array.isArray(msgs) && typeof msgs[0] === "string" && msgs[0]) {
          parts.push(`${field.replaceAll("_", " ")}: ${msgs[0]}`);
        }
      }
    }
    if (parts.length > 0) return parts.join(" · ");
  }
  if (typeof data.message === "string" && data.message) return data.message;
  return `Request failed (${status})`;
}

export async function customerApi<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const isPublicAuth = PUBLIC_AUTH_PATHS.has(path.split("?")[0]);
  let token = getToken();

  if (!isPublicAuth && token && isTokenExpiredOrExpiring(token)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) token = refreshed;
  }

  const sendRequest = async (bearerToken: string | null) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (options.headers) {
      new Headers(options.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    if (bearerToken) {
      headers["Authorization"] = `Bearer ${bearerToken}`;
    } else {
      delete headers["Authorization"];
    }
    return fetch(`${resolveCustomerApiUrl()}${path}`, {
      ...options,
      headers,
      cache: "no-store",
    });
  };

  let res = await sendRequest(token);

  if (!isPublicAuth && res.status === 401) {
    const refreshed = await refreshAccessToken({ force: true });
    if (refreshed && refreshed !== token) {
      res = await sendRequest(refreshed);
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new CustomerApiError(formatApiError(data, res.status), res.status);
  }
  return data as T;
}

/** Server-safe fetch (no localStorage) — pass token explicitly if needed */
export async function customerApiServer<T = unknown>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<T> {
  const { token, ...rest } = options;
  const headers: HeadersInit = {
    "Content-Type": "application/json",
    ...(rest.headers || {}),
  };
  if (token) {
    (headers as Record<string, string>)["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${resolveCustomerApiUrl()}${path}`, {
    ...rest,
    headers,
    next: { revalidate: 30 },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new CustomerApiError(formatApiError(data, res.status), res.status);
  }
  return data as T;
}
