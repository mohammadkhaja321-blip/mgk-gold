/**
 * WhatsApp Cloud API — Account & Conversation repository helpers.
 * Single-store architecture: keeps one primary whatsapp_accounts row synced
 * with env credentials (no secrets are ever written to the database).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getWhatsAppConfig } from "./whatsapp.config";
import { fetchMetaPhoneNumberDetails } from "./whatsapp.client";
import { normalizeWhatsAppPhone } from "./whatsapp.utils";

export interface WhatsAppAccountRow {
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
  is_active: boolean;
  is_primary: boolean;
  last_webhook_at: string | null;
  last_outbound_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  last_error_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppConversationRow {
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
  opted_out: boolean;
  tags: string[];
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function isMissingWhatsAppSchemaError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    err.code === "42703" ||
    /does not exist|schema cache|could not find/i.test(err.message || "")
  );
}

/**
 * Resolve the primary active WhatsApp account row.
 * If env has WHATSAPP_PHONE_NUMBER_ID and the DB row does not exist yet, creates it safely.
 */
export async function getOrEnsurePrimaryAccount(
  supabase: SupabaseClient,
  options: { phoneNumberIdOverride?: string; syncFromMeta?: boolean } = {}
): Promise<WhatsAppAccountRow | null> {
  const cfg = getWhatsAppConfig();
  const targetPhoneId = options.phoneNumberIdOverride || cfg.phoneNumberId;

  if (targetPhoneId) {
    const { data: existing } = await supabase
      .from("whatsapp_accounts")
      .select("*")
      .eq("phone_number_id", targetPhoneId)
      .maybeSingle();

    if (existing) {
      if (options.syncFromMeta && cfg.accessToken) {
        return syncAccountDetailsFromMeta(supabase, existing as WhatsAppAccountRow);
      }
      // Keep waba_id/api_version aligned with env if newly populated
      const patch: Record<string, unknown> = {};
      if (!existing.waba_id && cfg.wabaId) patch.waba_id = cfg.wabaId;
      if (existing.api_version !== cfg.apiVersion) patch.api_version = cfg.apiVersion;
      if (Object.keys(patch).length > 0) {
        const { data: updated } = await supabase
          .from("whatsapp_accounts")
          .update(patch)
          .eq("id", existing.id)
          .select("*")
          .single();
        return (updated || existing) as WhatsAppAccountRow;
      }
      return existing as WhatsAppAccountRow;
    }

    // Only auto-create when matching the configured env phone_number_id
    if (cfg.phoneNumberId && targetPhoneId === cfg.phoneNumberId) {
      await supabase
        .from("whatsapp_accounts")
        .update({ is_primary: false })
        .eq("is_primary", true);

      const { data: created, error } = await supabase
        .from("whatsapp_accounts")
        .insert({
          phone_number_id: cfg.phoneNumberId,
          waba_id: cfg.wabaId || null,
          api_version: cfg.apiVersion,
          business_name: "MGK Gold Covering",
          is_active: true,
          is_primary: true,
        })
        .select("*")
        .single();

      if (error) {
        const { data: retry } = await supabase
          .from("whatsapp_accounts")
          .select("*")
          .eq("phone_number_id", cfg.phoneNumberId)
          .maybeSingle();
        return (retry as WhatsAppAccountRow) || null;
      }

      if (options.syncFromMeta && cfg.accessToken && created) {
        return syncAccountDetailsFromMeta(supabase, created as WhatsAppAccountRow);
      }
      return created as WhatsAppAccountRow;
    }
  }

  const { data: primary } = await supabase
    .from("whatsapp_accounts")
    .select("*")
    .eq("is_active", true)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (primary && options.syncFromMeta && cfg.accessToken) {
    return syncAccountDetailsFromMeta(supabase, primary as WhatsAppAccountRow);
  }
  return (primary as WhatsAppAccountRow) || null;
}

export async function syncAccountDetailsFromMeta(
  supabase: SupabaseClient,
  account: WhatsAppAccountRow
): Promise<WhatsAppAccountRow> {
  const details = await fetchMetaPhoneNumberDetails(account.phone_number_id);
  if (!details.ok || !details.data) {
    await supabase
      .from("whatsapp_accounts")
      .update({
        last_error_code: details.errorCode || "SYNC_FAILED",
        last_error_message: details.error || "Could not sync phone number details from Meta",
        last_error_at: new Date().toISOString(),
      })
      .eq("id", account.id);
    return account;
  }

  const patch = {
    display_phone_number: details.data.display_phone_number ?? account.display_phone_number,
    verified_name: details.data.verified_name ?? account.verified_name,
    quality_rating: details.data.quality_rating ?? account.quality_rating,
    messaging_limit_tier: details.data.messaging_limit_tier ?? account.messaging_limit_tier,
    code_verification_status:
      details.data.code_verification_status ?? account.code_verification_status,
    last_error_code: null,
    last_error_message: null,
  };

  const { data: updated } = await supabase
    .from("whatsapp_accounts")
    .update(patch)
    .eq("id", account.id)
    .select("*")
    .single();

  return (updated as WhatsAppAccountRow) || { ...account, ...patch };
}

/**
 * Best-effort lookup to match an incoming/outgoing WhatsApp phone number to an
 * existing MGK customer profile (compares normalized or last-10-digit Indian mobile).
 */
export async function findCustomerProfileByPhone(
  supabase: SupabaseClient,
  phone: string
): Promise<{ id: string; full_name: string | null } | null> {
  const canonical = normalizeWhatsAppPhone(phone);
  if (!canonical) return null;
  const last10 = canonical.length >= 10 ? canonical.slice(-10) : canonical;
  const candidates = [...new Set([canonical, `+${canonical}`, last10, `+91${last10}`, `91${last10}`])];

  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, phone")
    .in("phone", candidates)
    .limit(1)
    .maybeSingle();

  if (data) {
    return {
      id: String(data.id),
      full_name: typeof data.full_name === "string" ? data.full_name : null,
    };
  }
  return null;
}

export async function getOrCreateConversation(
  supabase: SupabaseClient,
  params: {
    accountId: string;
    phone: string;
    customerName?: string | null;
    userId?: string | null;
  }
): Promise<WhatsAppConversationRow> {
  const canonical = normalizeWhatsAppPhone(params.phone);
  if (!canonical) {
    throw new Error("Invalid recipient phone number");
  }

  const { data: existing } = await supabase
    .from("whatsapp_conversations")
    .select("*")
    .eq("account_id", params.accountId)
    .eq("customer_phone", canonical)
    .maybeSingle();

  if (existing) {
    const patch: Record<string, unknown> = {};
    if (params.customerName && !existing.customer_name) {
      patch.customer_name = params.customerName.trim();
    }
    if (params.userId && !existing.user_id) {
      patch.user_id = params.userId;
    }
    if (Object.keys(patch).length > 0) {
      const { data: updated } = await supabase
        .from("whatsapp_conversations")
        .update(patch)
        .eq("id", existing.id)
        .select("*")
        .single();
      return (updated || existing) as WhatsAppConversationRow;
    }
    return existing as WhatsAppConversationRow;
  }

  const matchedCustomer = params.userId
    ? null
    : await findCustomerProfileByPhone(supabase, canonical).catch(() => null);

  const { data: created, error } = await supabase
    .from("whatsapp_conversations")
    .insert({
      account_id: params.accountId,
      customer_phone: canonical,
      customer_name: params.customerName?.trim() || matchedCustomer?.full_name || null,
      user_id: params.userId || matchedCustomer?.id || null,
      status: "open",
      closed_by_agent: false,
      unread_count: 0,
    })
    .select("*")
    .single();

  if (error) {
    // Handle concurrent insert race gracefully
    const { data: retry } = await supabase
      .from("whatsapp_conversations")
      .select("*")
      .eq("account_id", params.accountId)
      .eq("customer_phone", canonical)
      .maybeSingle();
    if (retry) return retry as WhatsAppConversationRow;
    throw new Error(error.message);
  }

  return created as WhatsAppConversationRow;
}

export async function recordAccountHeartbeat(
  supabase: SupabaseClient,
  accountId: string,
  opts: { inbound?: boolean; outbound?: boolean; error?: { code?: string; message?: string } }
) {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {};
  if (opts.inbound) patch.last_webhook_at = now;
  if (opts.outbound) patch.last_outbound_at = now;
  if (opts.error) {
    patch.last_error_code = opts.error.code || "ERROR";
    patch.last_error_message = (opts.error.message || "").slice(0, 400);
    patch.last_error_at = now;
  }
  if (Object.keys(patch).length === 0) return;
  await supabase
    .from("whatsapp_accounts")
    .update(patch)
    .eq("id", accountId)
    .then(() => undefined, () => undefined);
}
