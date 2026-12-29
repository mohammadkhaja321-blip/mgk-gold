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

function buildCorsOrigins(envValue: string | undefined, key: keyof EnvUrls, fallback: string): string[] {
  const urls = loadCentralUrls();
  const seen = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const normalized = normalizeOrigin(value);
    if (normalized) seen.add(normalized);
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
  const value = process.env[name];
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

const parsedCloudinaryUrl = parseCloudinaryUrl(process.env.CLOUDINARY_URL);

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
    process.env.CLOUDINARY_CLOUD_NAME || parsedCloudinaryUrl.cloudName || "",
  cloudinaryApiKey:
    process.env.CLOUDINARY_API_KEY || parsedCloudinaryUrl.apiKey || "",
  cloudinaryApiSecret:
    process.env.CLOUDINARY_API_SECRET || parsedCloudinaryUrl.apiSecret || "",
  cloudinaryUploadPreset:
    process.env.CLOUDINARY_UPLOAD_PRESET || "ecommerce_products",
  cloudinaryAssetFolder:
    process.env.CLOUDINARY_ASSET_FOLDER || "ecommerce/products",
};
