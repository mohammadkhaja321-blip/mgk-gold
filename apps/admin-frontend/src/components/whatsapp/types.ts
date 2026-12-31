export interface WhatsAppSessionWindow {
  isOpen: boolean;
  expiresAt: string | null;
  remainingMs: number;
  remainingLabel: string;
}

export interface WhatsAppAccount {
  id: string;
  phone_number_id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  verified_name: string | null;
  business_name: string;
  api_version: string;
  quality_rating: string | null;
  messaging_limit_tier: string | null;
  code_verification_status: string | null;
  last_webhook_at: string | null;
  last_outbound_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  last_error_at: string | null;
}

export interface WhatsAppStatusResponse {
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
  migrationRequired: boolean;
  account: WhatsAppAccount | null;
  stats: {
    totalConversations: number;
    unreadMessages: number;
    approvedTemplates: number;
    pendingTemplates: number;
  };
}

export interface WhatsAppConversation {
  id: string;
  account_id: string;
  customer_phone: string;
  customer_name: string | null;
  user_id: string | null;
  status: "open" | "closed";
  closed_by_agent: boolean;
  unread_count: number;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  session_expires_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: "incoming" | "outgoing" | "echo" | null;
  needs_attention: boolean;
  notes: string | null;
  session_window?: WhatsAppSessionWindow;
}

export interface WhatsAppMessage {
  id: string;
  conversation_id: string;
  wamid: string | null;
  direction: "incoming" | "outgoing" | "echo";
  msg_type: string;
  template_name: string | null;
  template_category: string | null;
  content: Record<string, unknown>;
  body_text: string | null;
  status: "pending" | "sent" | "delivered" | "read" | "failed" | "received";
  error_code: string | null;
  error_message: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  created_at: string;
}

export interface WhatsAppTemplateComponent {
  type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
  format?: "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION";
  text?: string;
  buttons?: Array<Record<string, unknown>>;
  example?: Record<string, unknown>;
}

export interface WhatsAppTemplate {
  id: string;
  meta_template_id: string | null;
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  local_status: "DRAFT" | "SUBMITTED" | "ARCHIVED";
  status: string;
  components: WhatsAppTemplateComponent[];
  header_text: string | null;
  body_text: string | null;
  footer_text: string | null;
  variable_count: number;
  rejection_reason: string | null;
  quality_score: { score?: string } | string | null;
  last_synced_at: string | null;
  updated_at: string;
}

export interface WhatsAppWebhookLog {
  id: string;
  event_type: string;
  phone_number_id: string | null;
  waba_id: string | null;
  wamid: string | null;
  signature_valid: boolean;
  processing_status: string;
  error_message: string | null;
  received_at: string;
}

export interface CustomerOrderSummary {
  id: string;
  order_number: string | null;
  total: number;
  status: string;
  payment_status: string | null;
  created_at: string;
}

export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

export function extractTemplateVars(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) found.add(m[1]);
  return [...found].sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isInteger(an) && Number.isInteger(bn)) return an - bn;
    return a.localeCompare(b);
  });
}

export function renderTemplateBody(body: string | null | undefined, values: string[]): string {
  if (!body) return "";
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, numStr) => {
    const idx = Number(numStr) - 1;
    return idx >= 0 && values[idx] ? values[idx] : match;
  });
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}
