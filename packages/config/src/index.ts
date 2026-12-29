export type EnvName = "local" | "tunnel" | "live";

export type EnvUrls = {
  customerFrontend?: string;
  adminFrontend?: string;
  customerBackend?: string;
  adminBackend?: string;
};

export type AppUrlsConfig = Partial<Record<EnvName, EnvUrls>>;

export function normalizeOrigin(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function resolveFrontendBackendUrl(
  urls: AppUrlsConfig,
  frontendKey: "customerFrontend" | "adminFrontend",
  backendKey: "customerBackend" | "adminBackend",
  currentOrigin?: string,
  envOverride?: string
): string {
  if (currentOrigin) {
    const normalized = normalizeOrigin(currentOrigin);
    for (const group of [urls.local, urls.tunnel, urls.live]) {
      if (
        group?.[frontendKey] &&
        group?.[backendKey] &&
        normalizeOrigin(group[frontendKey]!) === normalized
      ) {
        return normalizeOrigin(group[backendKey]!);
      }
    }
  }
  if (envOverride) return normalizeOrigin(envOverride);
  if (urls.local?.[backendKey]) return normalizeOrigin(urls.local[backendKey]!);
  return backendKey === "adminBackend"
    ? "http://localhost:4100"
    : "http://localhost:4000";
}
