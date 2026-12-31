/**
 * WhatsApp Cloud API — Shared pure utility helpers (unit-testable, zero side effects).
 */
import crypto from "crypto";

export const MESSAGE_STATUS_RANK = {
  pending: 0,
  failed: 1,
  received: 1,
  sent: 2,
  delivered: 3,
  read: 4,
} as const;

export type WhatsAppMessageStatus = keyof typeof MESSAGE_STATUS_RANK;

/**
 * Normalize a phone number to canonical digits-only E.164 format (no '+').
 * - Strips non-digit characters and leading zeroes.
 * - Prepends '91' for bare 10-digit Indian mobile numbers starting with 6-9.
 */
export function normalizeWhatsAppPhone(input: string): string {
  if (!input) return "";
  let digits = String(input).replace(/\D/g, "");
  if (!digits) return "";
  digits = digits.replace(/^0+/, "") || "0";
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    digits = `91${digits}`;
  }
  return digits;
}

export function isValidWhatsAppPhone(input: string): boolean {
  const normalized = normalizeWhatsAppPhone(input);
  return /^\d{10,15}$/.test(normalized);
}

export function formatPhoneDisplay(phone: string): string {
  const digits = normalizeWhatsAppPhone(phone);
  if (!digits) return "";
  if (digits.startsWith("91") && digits.length === 12) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

/**
 * Verify Meta webhook HMAC-SHA256 signature (`X-Hub-Signature-256`).
 * Uses constant-time comparison against the exact raw request body buffer.
 */
export function verifyMetaSignature(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined,
  appSecret: string
): { valid: boolean; reason?: string } {
  if (!appSecret) {
    return { valid: false, reason: "WHATSAPP_APP_SECRET is not configured" };
  }
  if (!rawBody || (Buffer.isBuffer(rawBody) ? rawBody.length === 0 : rawBody.length === 0)) {
    return { valid: false, reason: "Empty webhook request body" };
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return { valid: false, reason: "Missing or malformed X-Hub-Signature-256 header" };
  }

  const providedHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { valid: false, reason: "Invalid SHA-256 signature format" };
  }

  const computedHex = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex");

  const providedBuf = Buffer.from(providedHex, "hex");
  const computedBuf = Buffer.from(computedHex, "hex");
  if (providedBuf.length !== computedBuf.length) {
    return { valid: false, reason: "Signature length mismatch" };
  }

  const ok = crypto.timingSafeEqual(providedBuf, computedBuf);
  return ok ? { valid: true } : { valid: false, reason: "Signature mismatch" };
}

/**
 * Constant-time string comparison for webhook hub.verify_token.
 */
export function verifyTokenMatch(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Monotonic status progression so late out-of-order webhooks never downgrade
 * `read` -> `delivered` -> `sent`. `failed` only applies before `delivered`/`read`.
 */
export function shouldAdvanceMessageStatus(
  current: string | null | undefined,
  incoming: string
): boolean {
  if (!current) return true;
  if (current === incoming) return false;

  const curRank =
    current in MESSAGE_STATUS_RANK
      ? MESSAGE_STATUS_RANK[current as WhatsAppMessageStatus]
      : 0;
  const nextRank =
    incoming in MESSAGE_STATUS_RANK
      ? MESSAGE_STATUS_RANK[incoming as WhatsAppMessageStatus]
      : 0;

  if (incoming === "failed") {
    return curRank < MESSAGE_STATUS_RANK.delivered;
  }
  return nextRank > curRank;
}

/**
 * Compute whether the 24-hour WhatsApp customer service window is open.
 */
export function getSessionWindowInfo(sessionExpiresAt: string | null | undefined, now = Date.now()) {
  if (!sessionExpiresAt) {
    return { isOpen: false, expiresAt: null, remainingMs: 0, remainingLabel: "Closed" };
  }
  const expiresMs = new Date(sessionExpiresAt).getTime();
  if (!Number.isFinite(expiresMs)) {
    return { isOpen: false, expiresAt: null, remainingMs: 0, remainingLabel: "Closed" };
  }
  const remainingMs = Math.max(0, expiresMs - now);
  if (remainingMs <= 0) {
    return { isOpen: false, expiresAt: new Date(expiresMs).toISOString(), remainingMs: 0, remainingLabel: "Closed" };
  }
  const totalMinutes = Math.floor(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return {
    isOpen: true,
    expiresAt: new Date(expiresMs).toISOString(),
    remainingMs,
    remainingLabel: hours > 0 ? `${hours}h ${minutes}m left` : `${Math.max(1, minutes)}m left`,
  };
}

/**
 * Extract unique template placeholders such as `{{1}}`, `{{2}}`, or `{{customer_name}}`
 * sorted numerically when positional.
 */
export function extractTemplateVariables(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    matches.add(m[1]);
  }
  return [...matches].sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isInteger(an) && Number.isInteger(bn)) return an - bn;
    return a.localeCompare(b);
  });
}

/**
 * Normalize template name to Meta's required format: lowercase letters, digits, underscores.
 */
export function normalizeTemplateName(name: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

export function isValidTemplateName(name: string): boolean {
  return /^[a-z0-9_]{1,512}$/.test(name);
}

/**
 * Render template body preview with provided variable values.
 */
export function renderTemplatePreview(
  bodyText: string | null | undefined,
  params: string[] | Record<string, string> | null | undefined
): string {
  if (!bodyText) return "";
  if (!params) return bodyText;
  if (Array.isArray(params)) {
    return bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, numStr) => {
      const idx = Number(numStr) - 1;
      return idx >= 0 && params[idx] !== undefined && params[idx] !== ""
        ? params[idx]
        : match;
    });
  }
  return bodyText.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    return params[key] !== undefined && params[key] !== "" ? params[key] : match;
  });
}

/**
 * Parse Meta webhook Unix timestamp (string seconds) into ISO string.
 */
export function parseWhatsAppTimestamp(raw: string | number | undefined): string {
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    const ms = n < 1e12 ? n * 1000 : n;
    return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Redact potential Meta tokens or bearer strings before logging or returning errors.
 */
export function redactSecrets(input: string | undefined | null): string {
  if (!input) return "";
  return String(input)
    .replace(/EAA[A-Za-z0-9_-]{12,}/g, "[redacted_token]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/access_token=[^&\s]+/gi, "access_token=[redacted]")
    .slice(0, 600);
}

export function buildMessagePreview(msgType: string, content: Record<string, unknown>, bodyText?: string | null): string {
  if (bodyText && bodyText.trim()) return bodyText.trim().slice(0, 120);
  if (typeof content.text === "string" && content.text.trim()) return content.text.trim().slice(0, 120);
  if (typeof content.caption === "string" && content.caption.trim()) {
    return `[${msgType}] ${content.caption.trim()}`.slice(0, 120);
  }
  if (msgType === "template" && typeof content.template_name === "string") {
    return `Template: ${content.template_name}`.slice(0, 120);
  }
  if (msgType === "interactive") {
    const title = content.button_title || content.list_title || content.body;
    if (typeof title === "string" && title.trim()) return title.trim().slice(0, 120);
  }
  if (msgType === "button" && typeof content.button_text === "string") {
    return content.button_text.slice(0, 120);
  }
  if (msgType === "image") return "📷 Image";
  if (msgType === "video") return "🎬 Video";
  if (msgType === "audio") return "🎵 Audio";
  if (msgType === "document") return `📄 ${typeof content.filename === "string" ? content.filename : "Document"}`;
  if (msgType === "location") return "📍 Location";
  if (msgType === "sticker") return "Sticker";
  if (msgType === "order") return "🛍️ WhatsApp Cart Order";
  return `[${msgType}]`;
}
