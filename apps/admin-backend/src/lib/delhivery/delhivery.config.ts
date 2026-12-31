import { DelhiveryError, type DelhiveryEnv } from "./delhivery.types";

function sanitizeEnv(v: string | undefined): string {
  if (!v) return "";
  let out = v.trim();
  if (
    out.length >= 2 &&
    ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("'") && out.endsWith("'")))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

const BASE_URLS: Record<DelhiveryEnv, string> = {
  staging: "https://staging-express.delhivery.com",
  production: "https://track.delhivery.com",
};

export interface DelhiveryConfig {
  env: DelhiveryEnv;
  baseUrl: string;
  apiToken: string;
  pickupLocation: string;
  webhookSecret: string;
  scanWebhookAuth: string;
  documentWebhookAuth: string;
  timeoutMs: number;
  maxRetries: number;
  internalServiceSecret: string;
}

/**
 * Load Delhivery configuration from backend environment variables.
 * NEVER auto-switches from staging to production.
 * NEVER throws at boot so unrelated e-commerce features keep working if unconfigured.
 */
export function getDelhiveryConfig(): DelhiveryConfig {
  const rawEnv = sanitizeEnv(process.env.DELHIVERY_ENV).toLowerCase();
  const env: DelhiveryEnv = rawEnv === "production" ? "production" : "staging";
  return {
    env,
    baseUrl: sanitizeEnv(process.env.DELHIVERY_BASE_URL) || BASE_URLS[env],
    apiToken: sanitizeEnv(process.env.DELHIVERY_API_TOKEN),
    pickupLocation: sanitizeEnv(process.env.DELHIVERY_PICKUP_LOCATION),
    webhookSecret: sanitizeEnv(process.env.DELHIVERY_WEBHOOK_SECRET),
    scanWebhookAuth: sanitizeEnv(process.env.DELHIVERY_SCAN_WEBHOOK_AUTH),
    documentWebhookAuth: sanitizeEnv(process.env.DELHIVERY_DOCUMENT_WEBHOOK_AUTH),
    timeoutMs: Math.max(3000, Math.min(30000, Number(process.env.DELHIVERY_TIMEOUT_MS || 12000))),
    maxRetries: Math.max(0, Math.min(3, Number(process.env.DELHIVERY_MAX_RETRIES || 2))),
    internalServiceSecret: sanitizeEnv(process.env.INTERNAL_SERVICE_SECRET),
  };
}

export function isDelhiveryConfigured(): boolean {
  const cfg = getDelhiveryConfig();
  return Boolean(cfg.apiToken);
}

export function getDelhiveryPublicStatus() {
  const cfg = getDelhiveryConfig();
  return {
    environment: cfg.env,
    configured: Boolean(cfg.apiToken),
    pickupLocationConfigured: Boolean(cfg.pickupLocation),
    pickupLocationName: cfg.pickupLocation || null,
    scanWebhookAuthConfigured: Boolean(cfg.scanWebhookAuth || cfg.webhookSecret),
    documentWebhookAuthConfigured: Boolean(cfg.documentWebhookAuth || cfg.webhookSecret),
    internalBridgeConfigured: Boolean(cfg.internalServiceSecret),
    baseHost: new URL(cfg.baseUrl).host,
  };
}

export function assertDelhiveryConfigured(): DelhiveryConfig {
  const cfg = getDelhiveryConfig();
  if (!cfg.apiToken) {
    throw new DelhiveryError(
      `Delhivery API token is not configured for ${cfg.env}. Set DELHIVERY_API_TOKEN in apps/admin-backend/.env.`,
      503,
      "DELHIVERY_NOT_CONFIGURED"
    );
  }
  return cfg;
}
