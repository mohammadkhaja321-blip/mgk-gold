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

export function resolveAdminApiUrl(): string {
  const urls = getCentralUrls();
  const envUrl = process.env.NEXT_PUBLIC_ADMIN_API_URL
    ? normalizeOrigin(process.env.NEXT_PUBLIC_ADMIN_API_URL)
    : "";

  if (typeof window !== "undefined") {
    const origin = normalizeOrigin(window.location.origin);
    for (const group of [urls.local, urls.tunnel, urls.live]) {
      if (
        group?.adminFrontend &&
        group?.adminBackend &&
        normalizeOrigin(group.adminFrontend) === origin
      ) {
        return normalizeOrigin(group.adminBackend);
      }
    }
  }

  if (envUrl) return envUrl;
  if (process.env.NODE_ENV === "production" && urls.live?.adminBackend) {
    return normalizeOrigin(urls.live.adminBackend);
  }
  return normalizeOrigin(urls.local?.adminBackend || "http://localhost:4100");
}
