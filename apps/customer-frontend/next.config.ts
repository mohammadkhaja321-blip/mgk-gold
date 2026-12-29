import type { NextConfig } from "next";
import fs from "fs";
import path from "path";

type EnvUrls = {
  customerFrontend?: string;
  adminFrontend?: string;
  customerBackend?: string;
  adminBackend?: string;
};

type AppUrlsConfig = Partial<Record<"local" | "tunnel" | "live", EnvUrls>>;

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function loadCentralUrls(): AppUrlsConfig {
  let fileUrls: AppUrlsConfig = {};
  try {
    const jsonPath = path.resolve(process.cwd(), "../../packages/config/urls.json");
    if (fs.existsSync(jsonPath)) {
      fileUrls = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as AppUrlsConfig;
    }
  } catch {
    fileUrls = {};
  }

  const rootEnv = parseEnvFile(path.resolve(process.cwd(), "../../.env"));
  const readVar = (key: string) => process.env[key] || rootEnv[key] || "";
  const pick = (envVal: string, fallbackVal?: string) => envVal || fallbackVal || "";

  return {
    local: {
      customerFrontend: pick(readVar("MGK_LOCAL_CUSTOMER_FRONTEND_URL"), fileUrls.local?.customerFrontend),
      adminFrontend: pick(readVar("MGK_LOCAL_ADMIN_FRONTEND_URL"), fileUrls.local?.adminFrontend),
      customerBackend: pick(readVar("MGK_LOCAL_CUSTOMER_BACKEND_URL"), fileUrls.local?.customerBackend),
      adminBackend: pick(readVar("MGK_LOCAL_ADMIN_BACKEND_URL"), fileUrls.local?.adminBackend),
    },
    tunnel: {
      customerFrontend: pick(readVar("MGK_TUNNEL_CUSTOMER_FRONTEND_URL"), fileUrls.tunnel?.customerFrontend),
      adminFrontend: pick(readVar("MGK_TUNNEL_ADMIN_FRONTEND_URL"), fileUrls.tunnel?.adminFrontend),
      customerBackend: pick(readVar("MGK_TUNNEL_CUSTOMER_BACKEND_URL"), fileUrls.tunnel?.customerBackend),
      adminBackend: pick(readVar("MGK_TUNNEL_ADMIN_BACKEND_URL"), fileUrls.tunnel?.adminBackend),
    },
    live: {
      customerFrontend: pick(readVar("MGK_LIVE_CUSTOMER_FRONTEND_URL"), fileUrls.live?.customerFrontend),
      adminFrontend: pick(readVar("MGK_LIVE_ADMIN_FRONTEND_URL"), fileUrls.live?.adminFrontend),
      customerBackend: pick(readVar("MGK_LIVE_CUSTOMER_BACKEND_URL"), fileUrls.live?.customerBackend),
      adminBackend: pick(readVar("MGK_LIVE_ADMIN_BACKEND_URL"), fileUrls.live?.adminBackend),
    },
  };
}

function getAllowedDevOrigins(urls: AppUrlsConfig): string[] {
  const origins = new Set<string>();
  for (const env of [urls.local, urls.tunnel, urls.live]) {
    if (!env?.customerFrontend) continue;
    try {
      const parsed = new URL(env.customerFrontend);
      origins.add(parsed.host);
    } catch {
      // ignore invalid URL
    }
  }
  return [...origins];
}

const centralUrls = loadCentralUrls();
const rootEnv = parseEnvFile(path.resolve(process.cwd(), "../../.env"));

const nextConfig: NextConfig = {
  allowedDevOrigins: getAllowedDevOrigins(centralUrls),
  env: {
    NEXT_PUBLIC_APP_URLS_JSON: JSON.stringify(centralUrls),
    NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME:
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
      rootEnv.CLOUDINARY_CLOUD_NAME ||
      "",
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
    ],
  },
};

export default nextConfig;
