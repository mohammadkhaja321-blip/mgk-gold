import dotenv from "dotenv";
import fs from "fs";
import path from "path";

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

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

function loadCentralUrls(): AppUrlsConfig {
  const fromEnv: AppUrlsConfig = {
    local: {
      customerFrontend: process.env.MGK_LOCAL_CUSTOMER_FRONTEND_URL,
      adminFrontend: process.env.MGK_LOCAL_ADMIN_FRONTEND_URL,
      customerBackend: process.env.MGK_LOCAL_CUSTOMER_BACKEND_URL,
      adminBackend: process.env.MGK_LOCAL_ADMIN_BACKEND_URL,
    },
    tunnel: {
      customerFrontend: process.env.MGK_TUNNEL_CUSTOMER_FRONTEND_URL,
      adminFrontend: process.env.MGK_TUNNEL_ADMIN_FRONTEND_URL,
      customerBackend: process.env.MGK_TUNNEL_CUSTOMER_BACKEND_URL,
      adminBackend: process.env.MGK_TUNNEL_ADMIN_BACKEND_URL,
    },
    live: {
      customerFrontend: process.env.MGK_LIVE_CUSTOMER_FRONTEND_URL,
      adminFrontend: process.env.MGK_LIVE_ADMIN_FRONTEND_URL,
      customerBackend: process.env.MGK_LIVE_CUSTOMER_BACKEND_URL,
      adminBackend: process.env.MGK_LIVE_ADMIN_BACKEND_URL,
    },
  };

  try {
    const filePath = path.resolve(__dirname, "../../../packages/config/urls.json");
    if (!fs.existsSync(filePath)) return fromEnv;
    const fileUrls = JSON.parse(fs.readFileSync(filePath, "utf8")) as AppUrlsConfig;
    return {
      local: { ...fileUrls.local, ...Object.fromEntries(Object.entries(fromEnv.local || {}).filter(([, v]) => Boolean(v))) },
      tunnel: { ...fileUrls.tunnel, ...Object.fromEntries(Object.entries(fromEnv.tunnel || {}).filter(([, v]) => Boolean(v))) },
      live: { ...fileUrls.live, ...Object.fromEntries(Object.entries(fromEnv.live || {}).filter(([, v]) => Boolean(v))) },
    };
  } catch (err) {
    console.warn("[config] Could not read packages/config/urls.json:", err);
    return fromEnv;
  }
}

function sanitizeEnvValue(value: string | undefined): string {
  if (!value) return "";
  let cleaned = value.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildCorsWildcardRegexes(envValue: string | undefined): RegExp[] {
  const regexes: RegExp[] = [];
  for (const rawPart of (envValue || "").split(",")) {
    const pattern = normalizeOrigin(sanitizeEnvValue(rawPart));
    if (!pattern.includes("*") || !pattern.startsWith("https://")) continue;
    const hostPart = pattern.slice("https://".length);
    if (hostPart.includes("/")) continue;
    const labels = hostPart.split(".");
    // Require a concrete domain suffix (at least 3 labels total, no wildcard in last 2 labels,
    // and not a bare "*.vercel.app" wildcard).
    if (labels.length < 3) continue;
    if (labels[labels.length - 1].includes("*") || labels[labels.length - 2].includes("*")) continue;
    const withoutWildcard = labels.filter((l) => l !== "*");
    if (withoutWildcard.length < 2) continue;
    const isBareSingleSubdomain =
      labels[0] === "*" && labels.slice(1).join(".") === "vercel.app";
    if (isBareSingleSubdomain) continue;
    const expr = "^https://" + hostPart.split("*").map(escapeRegExp).join("[a-z0-9-]+") + "$";
    regexes.push(new RegExp(expr, "i"));
  }
  return regexes;
}

function buildCorsOrigins(envValue: string | undefined, key: keyof EnvUrls, fallback: string): string[] {
  const urls = loadCentralUrls();
  const seen = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const normalized = normalizeOrigin(sanitizeEnvValue(value));
    if (normalized && !normalized.includes("*")) seen.add(normalized);
  };

  for (const part of (envValue || "").split(",")) {
    add(part);
  }
  add(urls.local?.[key]);
  add(urls.tunnel?.[key]);
  add(urls.live?.[key]);
  if (seen.size === 0) add(fallback);

  return [...seen];
}

function required(name: string): string {
  const value = sanitizeEnvValue(process.env[name]);
  if (!value) {
    console.warn(`[config] Missing env: ${name}`);
    return "";
  }
  return value;
}

function parseCloudinaryUrl(rawUrl: string | undefined): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
} {
  if (!rawUrl) return { cloudName: "", apiKey: "", apiSecret: "" };
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "cloudinary:") {
      return { cloudName: "", apiKey: "", apiSecret: "" };
    }
    return {
      cloudName: decodeURIComponent(parsed.hostname || ""),
      apiKey: decodeURIComponent(parsed.username || ""),
      apiSecret: decodeURIComponent(parsed.password || ""),
    };
  } catch {
    return { cloudName: "", apiKey: "", apiSecret: "" };
  }
}

const parsedCloudinaryUrl = parseCloudinaryUrl(sanitizeEnvValue(process.env.CLOUDINARY_URL));
const corsWildcardRegexes = buildCorsWildcardRegexes(process.env.CORS_ORIGIN);

export const config = {
  port: Number(process.env.PORT || 4100),
  nodeEnv: process.env.NODE_ENV || "development",
  supabaseUrl: required("SUPABASE_URL"),
  supabaseAnonKey: required("SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
  corsOrigin: buildCorsOrigins(
    process.env.CORS_ORIGIN,
    "adminFrontend",
    "http://localhost:3001"
  ),
  cloudinaryCloudName:
    sanitizeEnvValue(process.env.CLOUDINARY_CLOUD_NAME) || parsedCloudinaryUrl.cloudName || "",
  cloudinaryApiKey:
    sanitizeEnvValue(process.env.CLOUDINARY_API_KEY) || parsedCloudinaryUrl.apiKey || "",
  cloudinaryApiSecret:
    sanitizeEnvValue(process.env.CLOUDINARY_API_SECRET) || parsedCloudinaryUrl.apiSecret || "",
  cloudinaryUploadPreset:
    sanitizeEnvValue(process.env.CLOUDINARY_UPLOAD_PRESET) || "ecommerce_products",
  cloudinaryAssetFolder:
    sanitizeEnvValue(process.env.CLOUDINARY_ASSET_FOLDER) || "ecommerce/products",
};

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (config.corsOrigin.includes(normalized)) return true;
  return corsWildcardRegexes.some((re) => re.test(normalized));
}

export function getRawSupabaseEnvDiagnostics() {
  const rawUrl = process.env.SUPABASE_URL ?? "";
  const rawAnon = process.env.SUPABASE_ANON_KEY ?? "";
  const rawService = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const hasWrappingQuotes = (v: string) =>
    v.trim().length >= 2 &&
    ((v.trim().startsWith('"') && v.trim().endsWith('"')) ||
      (v.trim().startsWith("'") && v.trim().endsWith("'")));
  let urlProtocol = "empty";
  let urlValid = false;
  if (config.supabaseUrl) {
    try {
      const parsed = new URL(config.supabaseUrl);
      urlProtocol = parsed.protocol;
      urlValid = parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      urlProtocol = "invalid";
    }
  }
  return {
    nodeVersion: process.version,
    urlValid,
    urlProtocol,
    urlLength: config.supabaseUrl.length,
    rawUrlHadQuotes: hasWrappingQuotes(rawUrl),
    rawUrlHadWhitespace: rawUrl !== rawUrl.trim(),
    anonKeyLength: config.supabaseAnonKey.length,
    anonKeyIsJwt: config.supabaseAnonKey.split(".").length === 3,
    anonKeyIsPublishable: config.supabaseAnonKey.startsWith("sb_"),
    rawAnonHadQuotes: hasWrappingQuotes(rawAnon),
    serviceKeyLength: config.supabaseServiceRoleKey.length,
    serviceKeyIsJwt: config.supabaseServiceRoleKey.split(".").length === 3,
    serviceKeyIsSecret: config.supabaseServiceRoleKey.startsWith("sb_"),
    rawServiceHadQuotes: hasWrappingQuotes(rawService),
  };
}
