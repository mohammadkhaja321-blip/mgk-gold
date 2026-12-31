import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDelhiveryConfig } from "./delhivery.config";
import {
  canTransitionShipmentStatus,
  normalizeDelhiveryStatus,
  type NormalizedShipmentStatus,
} from "./delhivery.types";

function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * Verify webhook authentication header/query against configured secret.
 * In production, fails closed when secret is configured and header mismatches.
 */
export function verifyDelhiveryWebhookAuth(params: {
  webhookType: "scan" | "document";
  headers: Record<string, unknown>;
  query?: Record<string, unknown>;
}): { valid: boolean; reason?: string } {
  const cfg = getDelhiveryConfig();
  const expected =
    params.webhookType === "scan"
      ? cfg.scanWebhookAuth || cfg.webhookSecret
      : cfg.documentWebhookAuth || cfg.webhookSecret;

  if (!expected) {
    return cfg.env === "production"
      ? { valid: false, reason: "Webhook authentication secret is not configured in production." }
      : { valid: true };
  }

  const candidate =
    String(
      params.headers["x-delhivery-auth"] ||
        params.headers["x-webhook-secret"] ||
        params.headers["authorization"] ||
        params.query?.token ||
        ""
    ).replace(/^(Bearer|Token)\s+/i, "").trim();

  if (!candidate) {
    return { valid: false, reason: "Missing webhook authentication header." };
  }
  return constantTimeEquals(candidate, expected)
    ? { valid: true }
    : { valid: false, reason: "Invalid webhook authentication token." };
}

function makeDedupeKey(type: "scan" | "document", payload: unknown): string {
  return `${type}:${crypto.createHash("sha256").update(JSON.stringify(payload || {})).digest("hex")}`;
}

export async function processScanWebhookEvent(
  supabase: SupabaseClient,
  eventId: string,
  payload: Record<string, unknown>
): Promise<{ status: "processed" | "ignored" | "failed"; message?: string }> {
  const shipmentObj = ((payload.Shipment as Record<string, unknown>) || payload) as Record<string, unknown>;
  const awb = String(shipmentObj.AWB || shipmentObj.awb || shipmentObj.waybill || "").trim();
  const statusObj = (shipmentObj.Status as Record<string, unknown>) || {};

  if (!awb) {
    await supabase
      .from("shipping_webhook_events")
      .update({
        processing_status: "ignored",
        error_message: "Payload did not include an AWB",
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId);
    return { status: "ignored", message: "No AWB in payload" };
  }

  const { data: shipment } = await supabase
    .from("shipping_shipments")
    .select("*")
    .eq("awb", awb)
    .maybeSingle();

  if (!shipment) {
    await supabase
      .from("shipping_webhook_events")
      .update({
        processing_status: "ignored",
        error_message: `No shipment found for AWB ${awb}`,
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId);
    return { status: "ignored", message: `Unknown AWB ${awb}` };
  }

  const providerStatus = String(statusObj.Status || shipmentObj.status || "").trim();
  const providerStatusType = String(statusObj.StatusType || shipmentObj.status_type || "").trim();
  const nslCode = String(statusObj.StatusCode || statusObj.NSLCode || "").trim() || null;
  const location = String(statusObj.StatusLocation || "").trim() || null;
  const instructions = String(statusObj.Instructions || "").trim() || null;
  const occurredAtRaw = String(statusObj.StatusDateTime || new Date().toISOString());
  const occurredAt = Number.isNaN(Date.parse(occurredAtRaw))
    ? new Date().toISOString()
    : new Date(occurredAtRaw).toISOString();

  const normalized = normalizeDelhiveryStatus({
    status: providerStatus,
    statusType: providerStatusType,
    nslCode,
  });

  // Store deduplicated scan event regardless of transition rank (preserves full timeline)
  const eventKey = crypto
    .createHash("sha256")
    .update(`${awb}|${providerStatus}|${providerStatusType}|${nslCode || ""}|${occurredAt}|${location || ""}`)
    .digest("hex");

  await supabase.from("shipping_shipment_events").upsert(
    {
      shipment_id: shipment.id,
      awb,
      event_key: eventKey,
      normalized_status: normalized,
      provider_status: providerStatus || null,
      provider_status_type: providerStatusType || null,
      nsl_code: nslCode,
      location,
      instructions,
      source: "webhook_scan",
      occurred_at: occurredAt,
      raw_payload: payload,
    },
    { onConflict: "event_key" }
  );

  // Strict monotonic transition policy — never let an old webhook overwrite a newer valid state
  const currentStatus = shipment.status as NormalizedShipmentStatus;
  if (canTransitionShipmentStatus(currentStatus, normalized)) {
    const patch: Record<string, unknown> = {
      status: normalized,
      provider_status: providerStatus || null,
      provider_status_type: providerStatusType || null,
      provider_nsl_code: nslCode,
      provider_last_location: location,
      provider_last_instructions: instructions,
      provider_last_scan_at: occurredAt,
    };
    if (normalized === "PICKED_UP" && !shipment.picked_up_at) patch.picked_up_at = occurredAt;
    if (normalized === "DELIVERED" && !shipment.delivered_at) patch.delivered_at = occurredAt;
    if (normalized === "RTO_INITIATED" && !shipment.rto_initiated_at) patch.rto_initiated_at = occurredAt;
    if (normalized === "RTO_DELIVERED" && !shipment.rto_delivered_at) {
      patch.rto_delivered_at = occurredAt;
      patch.rto_inspection_status = "pending";
    }
    if (normalized === "CANCELLED" && !shipment.cancelled_at) patch.cancelled_at = occurredAt;

    await supabase.from("shipping_shipments").update(patch).eq("id", shipment.id);

    // Sync customer order status conservatively (ONLY for forward shipments)
    if (shipment.shipment_direction === "forward") {
      if (normalized === "DELIVERED") {
        await supabase.from("orders").update({ status: "delivered" }).eq("id", shipment.order_id);
        await supabase.rpc("sync_partner_commission_for_order", { p_order_id: shipment.order_id });
        // IMPORTANT: For COD, Delivered ONLY moves financial state to COLLECTION_PENDING — NEVER to Bank Credited!
        if (shipment.payment_mode === "COD") {
          await supabase
            .from("cod_collections")
            .update({ financial_state: "COLLECTION_PENDING" })
            .eq("shipment_id", shipment.id)
            .eq("financial_state", "COD_EXPECTED");
        }
      } else if (["PICKED_UP", "IN_TRANSIT", "AT_DESTINATION_HUB", "OUT_FOR_DELIVERY"].includes(normalized)) {
        await supabase
          .from("orders")
          .update({ status: "shipped" })
          .eq("id", shipment.order_id)
          .in("status", ["confirmed", "processing", "pending"]);
      }
    }

    // Create NDR record automatically when delivery fails
    if (normalized === "DELIVERY_ATTEMPTED") {
      const { count } = await supabase
        .from("shipping_ndr_records")
        .select("id", { head: true, count: "exact" })
        .eq("shipment_id", shipment.id);
      const attemptCount = (count || 0) + 1;
      await supabase.from("shipping_ndr_records").insert({
        shipment_id: shipment.id,
        awb,
        nsl_code: nslCode,
        failure_reason: instructions || providerStatus || "Delivery attempted failed",
        attempt_count: attemptCount,
        eligible_actions: attemptCount < 3 ? ["RE-ATTEMPT"] : [],
      });
    }
  }

  await supabase
    .from("shipping_webhook_events")
    .update({ processing_status: "processed", processed_at: new Date().toISOString() })
    .eq("id", eventId);

  return { status: "processed" };
}

export async function processDocumentWebhookEvent(
  supabase: SupabaseClient,
  eventId: string,
  payload: Record<string, unknown>
): Promise<{ status: "processed" | "ignored" | "failed"; message?: string }> {
  const awb = String(payload.waybill || payload.AWB || payload.awb || "").trim();
  const rawDocType = String(payload.doc_type || payload.document_type || "OTHER").toUpperCase();
  const allowedDocTypes = new Set([
    "LABEL",
    "SIGNATURE_URL",
    "RVP_QC_IMAGE",
    "EPOD",
    "SELLER_RETURN_IMAGE",
    "OTHER",
  ]);
  const docType = allowedDocTypes.has(rawDocType) ? rawDocType : "OTHER";
  const sourceUrl = String(payload.url || payload.document_url || payload.epod_url || "").trim() || null;

  if (!awb) {
    await supabase
      .from("shipping_webhook_events")
      .update({
        processing_status: "ignored",
        error_message: "Missing AWB in document webhook",
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId);
    return { status: "ignored", message: "No AWB" };
  }

  const { data: shipment } = await supabase
    .from("shipping_shipments")
    .select("id")
    .eq("awb", awb)
    .maybeSingle();

  if (!shipment) {
    await supabase
      .from("shipping_webhook_events")
      .update({
        processing_status: "ignored",
        error_message: `No shipment found for AWB ${awb}`,
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId);
    return { status: "ignored", message: `Unknown AWB ${awb}` };
  }

  await supabase.from("shipping_documents").insert({
    shipment_id: shipment.id,
    awb,
    doc_type: docType,
    source_url: sourceUrl,
    provider_response: payload,
  });

  await supabase
    .from("shipping_webhook_events")
    .update({ processing_status: "processed", processed_at: new Date().toISOString() })
    .eq("id", eventId);

  return { status: "processed" };
}

export async function archiveAndProcessWebhook(params: {
  supabase: SupabaseClient;
  webhookType: "scan" | "document";
  headers: Record<string, unknown>;
  payload: Record<string, unknown>;
  authValid: boolean;
  authReason?: string;
}) {
  const dedupeKey = makeDedupeKey(params.webhookType, params.payload);
  const shipmentObj = (params.payload.Shipment as Record<string, unknown>) || params.payload;
  const awb = String(shipmentObj.AWB || shipmentObj.awb || shipmentObj.waybill || "").trim() || null;

  const safeHeaders = {
    "content-type": params.headers["content-type"],
    "user-agent": params.headers["user-agent"],
  };

  const { data: inserted, error } = await params.supabase
    .from("shipping_webhook_events")
    .insert({
      provider_code: "delhivery",
      webhook_type: params.webhookType,
      dedupe_key: dedupeKey,
      awb,
      auth_valid: params.authValid,
      processing_status: params.authValid ? "received" : "ignored",
      attempt_count: 1,
      error_message: params.authValid ? null : params.authReason || "Auth failed",
      headers: safeHeaders,
      payload: params.payload,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      return { duplicate: true, status: "ignored" as const };
    }
    throw error;
  }

  if (!params.authValid) {
    return { duplicate: false, status: "ignored" as const, eventId: inserted.id };
  }

  try {
    const result =
      params.webhookType === "scan"
        ? await processScanWebhookEvent(params.supabase, inserted.id, params.payload)
        : await processDocumentWebhookEvent(params.supabase, inserted.id, params.payload);
    return { duplicate: false, eventId: inserted.id, ...result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Webhook processing failed";
    await params.supabase
      .from("shipping_webhook_events")
      .update({ processing_status: "failed", error_message: msg })
      .eq("id", inserted.id);
    return { duplicate: false, eventId: inserted.id, status: "failed" as const, message: msg };
  }
}
