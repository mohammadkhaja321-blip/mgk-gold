type EnvUrls = {
  customerFrontend?: string;
  adminFrontend?: string;
  customerBackend?: string;
  adminBackend?: string;
};

type AppUrlsConfig = Partial<Record<"local" | "tunnel" | "live", EnvUrls>>;

function normalizeOrigin(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function getCentralUrls(): AppUrlsConfig {
  const raw = process.env.NEXT_PUBLIC_APP_URLS_JSON;
  if (!raw) return {};
  try {
    return JSON.parse(raw) as AppUrlsConfig;
  } catch {
    return {};
  }
}

export function resolveCustomerApiUrl(): string {
  const urls = getCentralUrls();
  const envUrl = process.env.NEXT_PUBLIC_CUSTOMER_API_URL
    ? normalizeOrigin(process.env.NEXT_PUBLIC_CUSTOMER_API_URL)
    : "";

  if (typeof window !== "undefined") {
    const origin = normalizeOrigin(window.location.origin);
    for (const group of [urls.local, urls.tunnel, urls.live]) {
      if (
        group?.customerFrontend &&
        group?.customerBackend &&
        normalizeOrigin(group.customerFrontend) === origin
      ) {
        return normalizeOrigin(group.customerBackend);
      }
    }
  }

  if (envUrl) return envUrl;
  if (process.env.NODE_ENV === "production" && urls.live?.customerBackend) {
    return normalizeOrigin(urls.live.customerBackend);
  }
  return normalizeOrigin(urls.local?.customerBackend || "http://localhost:4000");
}
