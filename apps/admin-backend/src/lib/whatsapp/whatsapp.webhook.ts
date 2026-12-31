/**
 * WhatsApp Cloud API — Incoming Webhook Processor.
 * Handles:
 *  - Incoming customer messages (deduped by wamid, opens 24h window)
 *  - SMB message echoes
 *  - Delivery status updates (monotonic: pending -> sent -> delivered -> read)
 *  - Template status / quality / category updates
 *  - Account quality updates
 *  - Raw webhook event auditing & deduplication
 */
import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getOrCreateConversation,
  getOrEnsurePrimaryAccount,
  recordAccountHeartbeat,
} from "./whatsapp.account";
import {
  buildMessagePreview,
  normalizeWhatsAppPhone,
  parseWhatsAppTimestamp,
  shouldAdvanceMessageStatus,
} from "./whatsapp.utils";

const KNOWN_MSG_TYPES = new Set([
  "text",
  "template",
  "image",
  "video",
  "audio",
  "document",
  "interactive",
  "button",
  "location",
  "contacts",
  "sticker",
  "order",
]);

function extractInboundContent(message: Record<string, unknown>, msgType: string) {
  const content: Record<string, unknown> = { type: msgType };
  let bodyText: string | null = null;

  if (msgType === "text") {
    const textObj = message.text as Record<string, unknown> | undefined;
    const text = typeof textObj?.body === "string" ? textObj.body : "";
    content.text = text;
    bodyText = text;
  } else if (["image", "video", "audio", "document", "sticker"].includes(msgType)) {
    const media = (message[msgType] || {}) as Record<string, unknown>;
    content.id = media.id || null;
    content.mime_type = media.mime_type || null;
    content.sha256 = media.sha256 || null;
    content.caption = media.caption || null;
    content.filename = media.filename || null;
    bodyText = typeof media.caption === "string" ? media.caption : null;
  } else if (msgType === "location") {
    const loc = (message.location || {}) as Record<string, unknown>;
    content.latitude = loc.latitude;
    content.longitude = loc.longitude;
    content.name = loc.name || null;
    content.address = loc.address || null;
    bodyText = [loc.name, loc.address].filter(Boolean).join(" — ") || null;
  } else if (msgType === "interactive") {
    const interactive = (message.interactive || {}) as Record<string, unknown>;
    const intType = String(interactive.type || "");
    content.interactive_type = intType;
    if (intType === "button_reply") {
      const reply = (interactive.button_reply || {}) as Record<string, unknown>;
      content.button_id = reply.id;
      content.button_title = reply.title;
      bodyText = typeof reply.title === "string" ? reply.title : null;
    } else if (intType === "list_reply") {
      const reply = (interactive.list_reply || {}) as Record<string, unknown>;
      content.list_id = reply.id;
      content.list_title = reply.title;
      content.list_description = reply.description || null;
      bodyText = typeof reply.title === "string" ? reply.title : null;
    }
  } else if (msgType === "button") {
    const btn = (message.button || {}) as Record<string, unknown>;
    content.button_text = btn.text || "";
    content.button_payload = btn.payload || "";
    bodyText = typeof btn.text === "string" ? btn.text : null;
  } else if (msgType === "contacts") {
    content.contacts = message.contacts || [];
  } else if (msgType === "order") {
    const order = (message.order || {}) as Record<string, unknown>;
    content.catalog_id = order.catalog_id || null;
    content.text = order.text || null;
    content.product_items = order.product_items || [];
    bodyText = typeof order.text === "string" ? order.text : "WhatsApp Order";
  } else {
    content.raw = message;
  }

  return { content, bodyText };
}

function makeDedupeKey(parts: string[]): string {
  return crypto.createHash("sha256").update(parts.join("|")).digest("hex");
}

async function logWebhookEvent(
  supabase: SupabaseClient,
  entry: {
    eventType: string;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    wamid?: string | null;
    dedupeKey?: string | null;
    signatureValid: boolean;
    processingStatus: "received" | "processed" | "duplicate" | "ignored" | "failed";
    errorMessage?: string | null;
    payload: Record<string, unknown>;
  }
) {
  await supabase
    .from("whatsapp_webhook_logs")
    .insert({
      event_type: entry.eventType,
      phone_number_id: entry.phoneNumberId || null,
      waba_id: entry.wabaId || null,
      wamid: entry.wamid || null,
      dedupe_key: entry.dedupeKey || null,
      signature_valid: entry.signatureValid,
      processing_status: entry.processingStatus,
      error_message: entry.errorMessage ? entry.errorMessage.slice(0, 500) : null,
      payload: entry.payload,
      processed_at: new Date().toISOString(),
    })
    .then(() => undefined, () => undefined);
}

export async function processIncomingWebhook(
  supabase: SupabaseClient,
  params: { payload: Record<string, unknown>; signatureValid: boolean }
) {
  const { payload, signatureValid } = params;
  const entries = Array.isArray(payload.entry)
    ? (payload.entry as Array<Record<string, unknown>>)
    : [];

  let messagesProcessed = 0;
  let statusesProcessed = 0;
  let templatesUpdated = 0;
  let duplicatesSkipped = 0;

  if (entries.length === 0) {
    await logWebhookEvent(supabase, {
      eventType: "empty",
      signatureValid,
      processingStatus: "ignored",
      errorMessage: "Webhook payload had no entries",
      payload,
    });
    return { messagesProcessed, statusesProcessed, templatesUpdated, duplicatesSkipped };
  }

  for (const entry of entries) {
    const wabaId = entry.id ? String(entry.id) : null;
    const changes = Array.isArray(entry.changes)
      ? (entry.changes as Array<Record<string, unknown>>)
      : [];

    for (const change of changes) {
      const field = String(change.field || "");
      const value = (change.value || {}) as Record<string, unknown>;
      const metadata = (value.metadata || {}) as Record<string, unknown>;
      const phoneNumberId = metadata.phone_number_id
        ? String(metadata.phone_number_id)
        : null;

      try {
        // 1. Template status updates
        if (field === "message_template_status_update") {
          const tplId = value.message_template_id ? String(value.message_template_id) : null;
          const tplName = value.message_template_name ? String(value.message_template_name) : null;
          const eventStatus = String(value.event || "").toUpperCase();
          const reason = typeof value.reason === "string" && value.reason !== "NONE" ? value.reason : null;

          if (eventStatus && (tplId || tplName)) {
            let query = supabase.from("whatsapp_templates").update({
              status: eventStatus,
              rejection_reason: reason,
              ...(eventStatus === "APPROVED" ? { approved_at: new Date().toISOString() } : {}),
            });
            query = tplId ? query.eq("meta_template_id", tplId) : query.eq("name", tplName!);
            await query;
            templatesUpdated += 1;
          }

          await logWebhookEvent(supabase, {
            eventType: field,
            wabaId,
            signatureValid,
            processingStatus: "processed",
            payload: value,
          });
          continue;
        }

        // 2. Template quality updates
        if (field === "message_template_quality_update") {
          const tplId = value.message_template_id ? String(value.message_template_id) : null;
          const tplName = value.message_template_name ? String(value.message_template_name) : null;
          if (tplId || tplName) {
            let query = supabase.from("whatsapp_templates").update({
              quality_score: { score: value.new_quality_score, updated_at: new Date().toISOString() },
            });
            query = tplId ? query.eq("meta_template_id", tplId) : query.eq("name", tplName!);
            await query;
            templatesUpdated += 1;
          }
          await logWebhookEvent(supabase, {
            eventType: field,
            wabaId,
            signatureValid,
            processingStatus: "processed",
            payload: value,
          });
          continue;
        }

        // 3. Account updates
        if (field === "account_update") {
          const account = await getOrEnsurePrimaryAccount(supabase, {
            phoneNumberIdOverride: phoneNumberId || undefined,
          });
          if (account) {
            const rating = value.quality_rating || value.current_quality_rating || value.new_quality_rating;
            if (rating) {
              await supabase
                .from("whatsapp_accounts")
                .update({ quality_rating: String(rating) })
                .eq("id", account.id);
            }
            await recordAccountHeartbeat(supabase, account.id, { inbound: true });
          }
          await logWebhookEvent(supabase, {
            eventType: field,
            phoneNumberId,
            wabaId,
            signatureValid,
            processingStatus: "processed",
            payload: value,
          });
          continue;
        }

        // 4. Message echoes (sent from WhatsApp Business app)
        if (field === "message_echoes" || field === "smb_message_echoes") {
          const account = await getOrEnsurePrimaryAccount(supabase, {
            phoneNumberIdOverride: phoneNumberId || undefined,
          });
          if (account) {
            const echoMessages = Array.isArray(value.message_echoes || value.messages)
              ? ((value.message_echoes || value.messages) as Array<Record<string, unknown>>)
              : [];
            for (const echo of echoMessages) {
              const wamid = echo.id ? String(echo.id) : null;
              const toPhone = normalizeWhatsAppPhone(String(echo.to || ""));
              if (!wamid || !toPhone) continue;
              const { data: dup } = await supabase
                .from("whatsapp_messages")
                .select("id")
                .eq("wamid", wamid)
                .maybeSingle();
              if (dup) {
                duplicatesSkipped += 1;
                continue;
              }
              const rawType = String(echo.type || "unknown");
              const msgType = KNOWN_MSG_TYPES.has(rawType) ? rawType : "unknown";
              const { content, bodyText } = extractInboundContent(echo, msgType);
              const ts = parseWhatsAppTimestamp(echo.timestamp as string | number | undefined);
              const conv = await getOrCreateConversation(supabase, {
                accountId: account.id,
                phone: toPhone,
              });
              await supabase.from("whatsapp_messages").insert({
                conversation_id: conv.id,
                account_id: account.id,
                wamid,
                direction: "echo",
                msg_type: msgType,
                content,
                body_text: bodyText,
                status: "sent",
                sent_at: ts,
                raw_payload: echo,
                created_at: ts,
              });
              await supabase
                .from("whatsapp_conversations")
                .update({
                  last_message_at: ts,
                  last_outbound_at: ts,
                  last_message_preview: buildMessagePreview(msgType, content, bodyText),
                  last_message_direction: "echo",
                })
                .eq("id", conv.id);
              messagesProcessed += 1;
            }
          }
          await logWebhookEvent(supabase, {
            eventType: field,
            phoneNumberId,
            wabaId,
            signatureValid,
            processingStatus: "processed",
            payload: value,
          });
          continue;
        }

        if (field !== "messages") {
          await logWebhookEvent(supabase, {
            eventType: field || "unknown",
            phoneNumberId,
            wabaId,
            signatureValid,
            processingStatus: "ignored",
            payload: value,
          });
          continue;
        }

        const account = await getOrEnsurePrimaryAccount(supabase, {
          phoneNumberIdOverride: phoneNumberId || undefined,
        });
        if (!account) {
          await logWebhookEvent(supabase, {
            eventType: "messages",
            phoneNumberId,
            wabaId,
            signatureValid,
            processingStatus: "ignored",
            errorMessage: "No active WhatsApp account configured for this phone_number_id",
            payload: value,
          });
          continue;
        }

        await recordAccountHeartbeat(supabase, account.id, { inbound: true });

        // 5. Delivery / read / failed status updates
        const statuses = Array.isArray(value.statuses)
          ? (value.statuses as Array<Record<string, unknown>>)
          : [];
        for (const st of statuses) {
          const wamid = st.id ? String(st.id) : null;
          const nextStatus = st.status ? String(st.status).toLowerCase() : null;
          if (!wamid || !nextStatus) continue;

          const ts = parseWhatsAppTimestamp(st.timestamp as string | number | undefined);
          const { data: msg } = await supabase
            .from("whatsapp_messages")
            .select("id, status, conversation_id")
            .eq("wamid", wamid)
            .maybeSingle();

          if (msg && shouldAdvanceMessageStatus(msg.status, nextStatus)) {
            const patch: Record<string, unknown> = { status: nextStatus };
            if (nextStatus === "sent") patch.sent_at = ts;
            if (nextStatus === "delivered") patch.delivered_at = ts;
            if (nextStatus === "read") patch.read_at = ts;
            if (nextStatus === "failed") {
              const errs = Array.isArray(st.errors)
                ? (st.errors as Array<Record<string, unknown>>)
                : [];
              const firstErr = errs[0];
              if (firstErr) {
                patch.error_code = firstErr.code !== undefined ? String(firstErr.code) : "FAILED";
                const title = String(firstErr.title || firstErr.message || "Delivery failed");
                const details = (firstErr.error_data as Record<string, unknown> | undefined)?.details;
                patch.error_message = details ? `${title} — ${String(details)}` : title;
              }
            }
            await supabase.from("whatsapp_messages").update(patch).eq("id", msg.id);
            statusesProcessed += 1;
          }

          await logWebhookEvent(supabase, {
            eventType: "status",
            phoneNumberId,
            wabaId,
            wamid,
            dedupeKey: makeDedupeKey(["status", wamid, nextStatus, String(st.timestamp || "")]),
            signatureValid,
            processingStatus: "processed",
            payload: st,
          });
        }

        // 6. Incoming customer messages
        const messages = Array.isArray(value.messages)
          ? (value.messages as Array<Record<string, unknown>>)
          : [];
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Array<Record<string, unknown>>)
          : [];

        for (const msg of messages) {
          const wamid = msg.id ? String(msg.id) : null;
          const fromPhone = normalizeWhatsAppPhone(String(msg.from || ""));
          if (!wamid || !fromPhone) continue;

          const { data: existingMsg } = await supabase
            .from("whatsapp_messages")
            .select("id")
            .eq("wamid", wamid)
            .maybeSingle();

          if (existingMsg) {
            duplicatesSkipped += 1;
            await logWebhookEvent(supabase, {
              eventType: "message",
              phoneNumberId,
              wabaId,
              wamid,
              dedupeKey: makeDedupeKey(["msg_dup", wamid]),
              signatureValid,
              processingStatus: "duplicate",
              payload: msg,
            });
            continue;
          }

          const contact = contacts.find((c) => normalizeWhatsAppPhone(String(c.wa_id || "")) === fromPhone);
          const profileObj = (contact?.profile || {}) as Record<string, unknown>;
          const customerName =
            typeof profileObj.name === "string" && profileObj.name.trim()
              ? profileObj.name.trim()
              : null;

          const conversation = await getOrCreateConversation(supabase, {
            accountId: account.id,
            phone: fromPhone,
            customerName,
          });

          const rawType = String(msg.type || "unknown");
          const msgType = KNOWN_MSG_TYPES.has(rawType) ? rawType : "unknown";
          const { content, bodyText } = extractInboundContent(msg, msgType);
          const ts = parseWhatsAppTimestamp(msg.timestamp as string | number | undefined);
          const sessionExpiresAt = new Date(new Date(ts).getTime() + 24 * 60 * 60 * 1000).toISOString();

          const { error: insErr } = await supabase.from("whatsapp_messages").insert({
            conversation_id: conversation.id,
            account_id: account.id,
            wamid,
            direction: "incoming",
            msg_type: msgType,
            content,
            body_text: bodyText,
            status: "received",
            raw_payload: msg,
            created_at: ts,
          });

          if (insErr) {
            if (insErr.code === "23505") {
              duplicatesSkipped += 1;
              continue;
            }
            throw new Error(insErr.message);
          }

          await supabase
            .from("whatsapp_conversations")
            .update({
              last_message_at: ts,
              last_inbound_at: ts,
              session_expires_at: sessionExpiresAt,
              last_message_preview: buildMessagePreview(msgType, content, bodyText),
              last_message_direction: "incoming",
              status: "open",
              closed_by_agent: false,
              unread_count: (conversation.unread_count || 0) + 1,
              ...(customerName && !conversation.customer_name ? { customer_name: customerName } : {}),
            })
            .eq("id", conversation.id);

          messagesProcessed += 1;
          await logWebhookEvent(supabase, {
            eventType: "message",
            phoneNumberId,
            wabaId,
            wamid,
            dedupeKey: makeDedupeKey(["msg", wamid]),
            signatureValid,
            processingStatus: "processed",
            payload: msg,
          });
        }
      } catch (err) {
        await logWebhookEvent(supabase, {
          eventType: field || "error",
          phoneNumberId,
          wabaId,
          signatureValid,
          processingStatus: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
          payload: value,
        });
      }
    }
  }

  return { messagesProcessed, statusesProcessed, templatesUpdated, duplicatesSkipped };
}
