/**
 * WhatsApp Cloud API — Configuration loader (backend-only).
 * Never throws on missing credentials so the admin backend always boots cleanly.
 * Secrets are never exposed via public status responses or frontend env vars.
 */

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  apiVersion: string;
  verifyToken: string;
  appSecret: string;
  appId: string;
  webhookBaseUrl: string;
  graphBaseUrl: string;
  timeoutMs: number;
}

export interface WhatsAppPublicStatus {
  configured: boolean;
  messagingReady: boolean;
  templatesReady: boolean;
  webhookVerifyReady: boolean;
  webhookSignatureReady: boolean;
  apiVersion: string;
  phoneNumberIdSet: boolean;
  phoneNumberIdMasked: string | null;
  wabaIdSet: boolean;
  wabaIdMasked: string | null;
  accessTokenSet: boolean;
  verifyTokenSet: boolean;
  appSecretSet: boolean;
  webhookCallbackUrl: string | null;
  missingEnv: string[];
}

function sanitizeEnv(raw: string | undefined): string {
  if (!raw) return "";
  let value = raw.trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function maskIdentifier(value: string): string | null {
  if (!value) return null;
  if (value.length <= 6) return "••••";
  return `${value.slice(0, 3)}••••${value.slice(-4)}`;
}

export function getWhatsAppConfig(): WhatsAppConfig {
  const apiVersionRaw = sanitizeEnv(process.env.WHATSAPP_API_VERSION) || "v23.0";
  const apiVersion = /^v\d+\.\d+$/.test(apiVersionRaw) ? apiVersionRaw : "v23.0";

  const webhookBaseUrl = (
    sanitizeEnv(process.env.WHATSAPP_WEBHOOK_BASE_URL) ||
    sanitizeEnv(process.env.ADMIN_BACKEND_PUBLIC_URL) ||
    sanitizeEnv(process.env.RENDER_EXTERNAL_URL) ||
    ""
  ).replace(/\/+$/, "");

  return {
    accessToken:
      sanitizeEnv(process.env.WHATSAPP_ACCESS_TOKEN) ||
      sanitizeEnv(process.env.WHATSAPP_TEMP_TOKEN),
    phoneNumberId: sanitizeEnv(process.env.WHATSAPP_PHONE_NUMBER_ID),
    wabaId: sanitizeEnv(process.env.WHATSAPP_WABA_ID),
    apiVersion,
    verifyToken: sanitizeEnv(process.env.WHATSAPP_VERIFY_TOKEN),
    appSecret:
      sanitizeEnv(process.env.WHATSAPP_APP_SECRET) ||
      sanitizeEnv(process.env.META_APP_SECRET),
    appId:
      sanitizeEnv(process.env.WHATSAPP_APP_ID) ||
      sanitizeEnv(process.env.META_APP_ID),
    webhookBaseUrl,
    graphBaseUrl: `https://graph.facebook.com/${apiVersion}`,
    timeoutMs: Math.min(
      30_000,
      Math.max(5_000, Number(sanitizeEnv(process.env.WHATSAPP_API_TIMEOUT_MS) || 15_000))
    ),
  };
}

export function getWhatsAppPublicStatus(): WhatsAppPublicStatus {
  const cfg = getWhatsAppConfig();
  const missingEnv: string[] = [];
  if (!cfg.accessToken) missingEnv.push("WHATSAPP_ACCESS_TOKEN");
  if (!cfg.phoneNumberId) missingEnv.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!cfg.wabaId) missingEnv.push("WHATSAPP_WABA_ID");
  if (!cfg.verifyToken) missingEnv.push("WHATSAPP_VERIFY_TOKEN");
  if (!cfg.appSecret) missingEnv.push("WHATSAPP_APP_SECRET");

  const messagingReady = Boolean(cfg.accessToken && cfg.phoneNumberId);
  const templatesReady = Boolean(cfg.accessToken && cfg.wabaId);
  const webhookVerifyReady = Boolean(cfg.verifyToken);
  const webhookSignatureReady = Boolean(cfg.appSecret);

  return {
    configured: messagingReady && templatesReady,
    messagingReady,
    templatesReady,
    webhookVerifyReady,
    webhookSignatureReady,
    apiVersion: cfg.apiVersion,
    phoneNumberIdSet: Boolean(cfg.phoneNumberId),
    phoneNumberIdMasked: maskIdentifier(cfg.phoneNumberId),
    wabaIdSet: Boolean(cfg.wabaId),
    wabaIdMasked: maskIdentifier(cfg.wabaId),
    accessTokenSet: Boolean(cfg.accessToken),
    verifyTokenSet: Boolean(cfg.verifyToken),
    appSecretSet: Boolean(cfg.appSecret),
    webhookCallbackUrl: cfg.webhookBaseUrl
      ? `${cfg.webhookBaseUrl}/api/webhooks/whatsapp`
      : null,
    missingEnv,
  };
}
