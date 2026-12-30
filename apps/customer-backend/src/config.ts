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

const VERCEL_CUSTOMER_PREVIEW_RE =
  /^https:\/\/mgk-gold-[a-z0-9-]+-mgk-gold\.vercel\.app$/;

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (config.corsOrigin.includes(normalized)) return true;
  return VERCEL_CUSTOMER_PREVIEW_RE.test(normalized);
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

function required(name: string): string {
  const value = sanitizeEnvValue(process.env[name]);
  if (!value) {
    console.warn(`[config] Missing env: ${name}`);
    return "";
  }
  return value;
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

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || "development",
  supabaseUrl: required("SUPABASE_URL"),
  supabaseAnonKey: required("SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
  corsOrigin: buildCorsOrigins(
    process.env.CORS_ORIGIN,
    "customerFrontend",
    "http://localhost:3000"
  ),

  /** development = fixed OTP / no SMS cost · production = SMSLocal */
  otpMode: (process.env.OTP_MODE || "development").toLowerCase() as
    | "development"
    | "production",
  otpDevCode: process.env.OTP_DEV_CODE || "123456",

  smslocalApiKey: process.env.SMSLOCAL_API_KEY || "",
  smslocalApiUrl:
    process.env.SMSLOCAL_API_URL || "https://app.smslocal.in/api/smsapi",
  smslocalRoute: Number(process.env.SMSLOCAL_ROUTE || 1),
  smslocalSender: process.env.SMSLOCAL_SENDER || "",
  smslocalTemplateId: process.env.SMSLOCAL_TEMPLATE_ID || "",
  smslocalMessageTemplate:
    process.env.SMSLOCAL_MESSAGE_TEMPLATE ||
    "Your MGK GOLD COVERING verification code is {otp}. This code is valid for 5 minutes. Do not share this code with anyone.",

  /** Razorpay */
  razorpayKeyId: required("RAZORPAY_KEY_ID"),
  razorpayKeySecret: required("RAZORPAY_KEY_SECRET"),
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",

  /** Inventory reservation defaults */
  reservationTtlMinutes: Math.min(
    60,
    Math.max(1, Number(process.env.RESERVATION_TTL_MINUTES || 10))
  ),
  reservationSweepIntervalMs: Math.max(
    10_000,
    Number(process.env.RESERVATION_SWEEP_INTERVAL_MS || 30_000)
  ),
};
