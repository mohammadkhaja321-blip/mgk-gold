/**
 * WhatsApp Cloud API — Outbound Messaging Service.
 * Supports: text, template (with header/body/button params), media (image/video/audio/document),
 * interactive reply buttons (max 3), interactive lists, and read receipts.
 *
 * All outbound sends are persisted to whatsapp_messages and update conversation previews/timestamps.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { metaGraphRequest, WhatsAppApiError } from "./whatsapp.client";
import { getWhatsAppConfig } from "./whatsapp.config";
import {
  getOrCreateConversation,
  getOrEnsurePrimaryAccount,
  recordAccountHeartbeat,
  type WhatsAppAccountRow,
  type WhatsAppConversationRow,
} from "./whatsapp.account";
import {
  buildMessagePreview,
  getSessionWindowInfo,
  isValidWhatsAppPhone,
  normalizeWhatsAppPhone,
  renderTemplatePreview,
} from "./whatsapp.utils";

interface SendBaseInput {
  to?: string;
  conversationId?: string;
  customerName?: string;
  sentBy?: string | null;
}

interface OutboundResult {
  success: boolean;
  wamid: string | null;
  conversationId: string;
  message: Record<string, unknown>;
  error?: string;
  errorCode?: string;
}

async function resolveAccountAndConversation(
  supabase: SupabaseClient,
  input: SendBaseInput
): Promise<{ account: WhatsAppAccountRow; conversation: WhatsAppConversationRow; recipient: string }> {
  let conversation: WhatsAppConversationRow | null = null;
  if (input.conversationId) {
    const { data } = await supabase
      .from("whatsapp_conversations")
      .select("*")
      .eq("id", input.conversationId)
      .maybeSingle();
    if (!data) {
      throw new WhatsAppApiError("Conversation not found", {
        statusCode: 404,
        code: "CONVERSATION_NOT_FOUND",
      });
    }
    conversation = data as WhatsAppConversationRow;
  }

  let account: WhatsAppAccountRow | null = null;
  if (conversation) {
    const { data } = await supabase
      .from("whatsapp_accounts")
      .select("*")
      .eq("id", conversation.account_id)
      .maybeSingle();
    account = (data as WhatsAppAccountRow) || null;
  } else {
    account = await getOrEnsurePrimaryAccount(supabase);
  }

  if (!account) {
    throw new WhatsAppApiError(
      "WhatsApp Business Account is not configured. Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.",
      { statusCode: 503, code: "WHATSAPP_NOT_CONFIGURED" }
    );
  }

  const recipient = normalizeWhatsAppPhone(input.to || conversation?.customer_phone || "");
  if (!isValidWhatsAppPhone(recipient)) {
    throw new WhatsAppApiError("Enter a valid recipient mobile number (10–15 digits).", {
      statusCode: 400,
      code: "INVALID_PHONE",
    });
  }

  if (!conversation) {
    conversation = await getOrCreateConversation(supabase, {
      accountId: account.id,
      phone: recipient,
      customerName: input.customerName,
    });
  }

  return { account, conversation, recipient };
}

async function dispatchAndPersist(
  supabase: SupabaseClient,
  params: {
    account: WhatsAppAccountRow;
    conversation: WhatsAppConversationRow;
    payload: Record<string, unknown>;
    msgType: string;
    content: Record<string, unknown>;
    bodyText?: string | null;
    templateName?: string | null;
    templateCategory?: string | null;
    sentBy?: string | null;
  }
): Promise<OutboundResult> {
  const cfg = getWhatsAppConfig();
  if (!cfg.accessToken || !params.account.phone_number_id) {
    throw new WhatsAppApiError(
      "WhatsApp Cloud API credentials are missing (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID).",
      { statusCode: 503, code: "NOT_CONFIGURED" }
    );
  }

  const apiRes = await metaGraphRequest<{
    messages?: Array<{ id?: string; message_status?: string }>;
  }>(`/${encodeURIComponent(params.account.phone_number_id)}/messages`, {
    method: "POST",
    body: params.payload,
  });

  const wamid = apiRes.data?.messages?.[0]?.id || null;
  const now = new Date().toISOString();
  const status = apiRes.ok ? "sent" : "failed";
  const preview = buildMessagePreview(params.msgType, params.content, params.bodyText);

  const { data: msgRow, error: insertErr } = await supabase
    .from("whatsapp_messages")
    .insert({
      conversation_id: params.conversation.id,
      account_id: params.account.id,
      wamid,
      direction: "outgoing",
      msg_type: params.msgType,
      template_name: params.templateName || null,
      template_category: params.templateCategory || null,
      content: params.content,
      body_text: params.bodyText || null,
      status,
      error_code: apiRes.ok ? null : apiRes.errorCode || "SEND_FAILED",
      error_message: apiRes.ok ? null : apiRes.error || "Meta API send failed",
      raw_payload: apiRes.data || null,
      sent_by: params.sentBy || null,
      sent_at: apiRes.ok ? now : null,
      created_at: now,
    })
    .select("*")
    .single();

  if (insertErr) {
    throw new WhatsAppApiError(`Failed to store message: ${insertErr.message}`, {
      statusCode: 500,
      code: "DB_ERROR",
    });
  }

  await supabase
    .from("whatsapp_conversations")
    .update({
      last_message_at: now,
      last_outbound_at: apiRes.ok ? now : params.conversation.last_outbound_at,
      last_message_preview: preview,
      last_message_direction: "outgoing",
      status: "open",
      closed_by_agent: false,
      unread_count: 0,
    })
    .eq("id", params.conversation.id);

  await recordAccountHeartbeat(supabase, params.account.id, {
    outbound: apiRes.ok,
    error: apiRes.ok ? undefined : { code: apiRes.errorCode, message: apiRes.error },
  });

  return {
    success: apiRes.ok,
    wamid,
    conversationId: params.conversation.id,
    message: msgRow as Record<string, unknown>,
    error: apiRes.ok ? undefined : apiRes.error,
    errorCode: apiRes.ok ? undefined : apiRes.errorCode,
  };
}

function assertSessionOpenForFreeform(conversation: WhatsAppConversationRow) {
  if (conversation.closed_by_agent) {
    throw new WhatsAppApiError(
      "This conversation was closed. Reopen it first or send an approved template message.",
      { statusCode: 409, code: "CONVERSATION_CLOSED" }
    );
  }
  const win = getSessionWindowInfo(conversation.session_expires_at);
  if (!win.isOpen) {
    throw new WhatsAppApiError(
      "The 24-hour customer service window is closed. Meta requires an approved template message to start or re-engage this chat.",
      { statusCode: 409, code: "SESSION_WINDOW_CLOSED" }
    );
  }
}

export async function sendTextMessage(
  supabase: SupabaseClient,
  input: SendBaseInput & { text: string; previewUrl?: boolean; bypassWindowCheck?: boolean }
): Promise<OutboundResult> {
  const { account, conversation, recipient } = await resolveAccountAndConversation(supabase, input);
  if (!input.bypassWindowCheck) {
    assertSessionOpenForFreeform(conversation);
  }

  const body = input.text.trim();
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "text",
    text: {
      preview_url: Boolean(input.previewUrl),
      body,
    },
  };

  return dispatchAndPersist(supabase, {
    account,
    conversation,
    payload,
    msgType: "text",
    content: { text: body, preview_url: Boolean(input.previewUrl) },
    bodyText: body,
    sentBy: input.sentBy,
  });
}

export interface TemplateSendInput extends SendBaseInput {
  templateName: string;
  language?: string;
  bodyParams?: string[];
  namedBodyParams?: Record<string, string>;
  headerText?: string;
  headerImageUrl?: string;
  headerVideoUrl?: string;
  headerDocumentUrl?: string;
  headerDocumentFilename?: string;
  buttonParams?: Array<{
    index: number;
    subType: "url" | "quick_reply" | "copy_code";
    value: string;
  }>;
}

export async function sendTemplateMessage(
  supabase: SupabaseClient,
  input: TemplateSendInput
): Promise<OutboundResult> {
  const { account, conversation, recipient } = await resolveAccountAndConversation(supabase, input);
  const languageCode = input.language || "en_US";

  // Look up synced template metadata for preview + category + auto button handling
  const { data: tplRow } = await supabase
    .from("whatsapp_templates")
    .select("*")
    .eq("account_id", account.id)
    .eq("name", input.templateName)
    .eq("language", languageCode)
    .maybeSingle();

  const components: Array<Record<string, unknown>> = [];

  if (input.headerImageUrl) {
    components.push({
      type: "header",
      parameters: [{ type: "image", image: { link: input.headerImageUrl } }],
    });
  } else if (input.headerVideoUrl) {
    components.push({
      type: "header",
      parameters: [{ type: "video", video: { link: input.headerVideoUrl } }],
    });
  } else if (input.headerDocumentUrl) {
    const doc: Record<string, string> = { link: input.headerDocumentUrl };
    if (input.headerDocumentFilename) doc.filename = input.headerDocumentFilename;
    components.push({
      type: "header",
      parameters: [{ type: "document", document: doc }],
    });
  } else if (input.headerText) {
    components.push({
      type: "header",
      parameters: [{ type: "text", text: input.headerText }],
    });
  }

  if (input.namedBodyParams && Object.keys(input.namedBodyParams).length > 0) {
    components.push({
      type: "body",
      parameters: Object.entries(input.namedBodyParams).map(([name, value]) => ({
        type: "text",
        parameter_name: name,
        text: String(value),
      })),
    });
  } else if (input.bodyParams && input.bodyParams.length > 0) {
    components.push({
      type: "body",
      parameters: input.bodyParams.map((value) => ({
        type: "text",
        text: String(value),
      })),
    });
  }

  if (input.buttonParams && input.buttonParams.length > 0) {
    for (const btn of input.buttonParams) {
      if (btn.subType === "copy_code") {
        components.push({
          type: "button",
          sub_type: "copy_code",
          index: String(btn.index),
          parameters: [{ type: "coupon_code", coupon_code: btn.value }],
        });
      } else if (btn.subType === "url") {
        components.push({
          type: "button",
          sub_type: "url",
          index: String(btn.index),
          parameters: [{ type: "text", text: btn.value }],
        });
      } else if (btn.subType === "quick_reply") {
        components.push({
          type: "button",
          sub_type: "quick_reply",
          index: String(btn.index),
          parameters: [{ type: "payload", payload: btn.value }],
        });
      }
    }
  }

  const templateObj: Record<string, unknown> = {
    name: input.templateName,
    language: { code: languageCode },
  };
  if (components.length > 0) {
    templateObj.components = components;
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "template",
    template: templateObj,
  };

  const renderedBody = tplRow?.body_text
    ? renderTemplatePreview(
        String(tplRow.body_text),
        input.namedBodyParams || input.bodyParams || null
      )
    : `Template: ${input.templateName}`;

  const schemaButtons = Array.isArray(tplRow?.components)
    ? (tplRow.components as Array<Record<string, unknown>>)
        .find((c) => String(c.type || "").toUpperCase() === "BUTTONS")
        ?.buttons
    : null;

  return dispatchAndPersist(supabase, {
    account,
    conversation,
    payload,
    msgType: "template",
    templateName: input.templateName,
    templateCategory: (tplRow?.category as string) || null,
    bodyText: renderedBody,
    content: {
      template_name: input.templateName,
      language: languageCode,
      body: renderedBody,
      raw_body: tplRow?.body_text || null,
      header: input.headerText || tplRow?.header_text || null,
      header_image_url: input.headerImageUrl || null,
      header_video_url: input.headerVideoUrl || null,
      header_document_url: input.headerDocumentUrl || null,
      footer: tplRow?.footer_text || null,
      body_params: input.bodyParams || (input.namedBodyParams ? Object.values(input.namedBodyParams) : []),
      buttons: Array.isArray(schemaButtons) ? schemaButtons : null,
    },
    sentBy: input.sentBy,
  });
}

export async function sendMediaMessage(
  supabase: SupabaseClient,
  input: SendBaseInput & {
    mediaType: "image" | "video" | "audio" | "document";
    mediaUrl?: string;
    mediaId?: string;
    caption?: string;
    filename?: string;
  }
): Promise<OutboundResult> {
  const { account, conversation, recipient } = await resolveAccountAndConversation(supabase, input);
  assertSessionOpenForFreeform(conversation);

  if (!input.mediaUrl && !input.mediaId) {
    throw new WhatsAppApiError("Provide either a public media URL or a Meta media ID.", {
      statusCode: 400,
      code: "MISSING_MEDIA",
    });
  }

  const mediaObj: Record<string, string> = {};
  if (input.mediaId) mediaObj.id = input.mediaId;
  else if (input.mediaUrl) mediaObj.link = input.mediaUrl;

  if (input.caption && input.mediaType !== "audio") {
    mediaObj.caption = input.caption.trim();
  }
  if (input.filename && input.mediaType === "document") {
    mediaObj.filename = input.filename.trim();
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: input.mediaType,
    [input.mediaType]: mediaObj,
  };

  return dispatchAndPersist(supabase, {
    account,
    conversation,
    payload,
    msgType: input.mediaType,
    bodyText: input.caption?.trim() || null,
    content: {
      media_type: input.mediaType,
      url: input.mediaUrl || null,
      id: input.mediaId || null,
      caption: input.caption?.trim() || null,
      filename: input.filename?.trim() || null,
    },
    sentBy: input.sentBy,
  });
}

export async function sendInteractiveButtonsMessage(
  supabase: SupabaseClient,
  input: SendBaseInput & {
    bodyText: string;
    headerText?: string;
    headerImageUrl?: string;
    footerText?: string;
    buttons: Array<{ id: string; title: string }>;
  }
): Promise<OutboundResult> {
  const { account, conversation, recipient } = await resolveAccountAndConversation(supabase, input);
  assertSessionOpenForFreeform(conversation);

  const formattedButtons = input.buttons.slice(0, 3).map((b, i) => ({
    type: "reply",
    reply: {
      id: (b.id || `btn_${i + 1}`).slice(0, 256),
      title: b.title.trim().slice(0, 20),
    },
  }));

  const interactive: Record<string, unknown> = {
    type: "button",
    body: { text: input.bodyText.trim() },
    action: { buttons: formattedButtons },
  };
  if (input.headerImageUrl) {
    interactive.header = { type: "image", image: { link: input.headerImageUrl } };
  } else if (input.headerText) {
    interactive.header = { type: "text", text: input.headerText.trim().slice(0, 60) };
  }
  if (input.footerText) {
    interactive.footer = { text: input.footerText.trim().slice(0, 60) };
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive,
  };

  return dispatchAndPersist(supabase, {
    account,
    conversation,
    payload,
    msgType: "interactive",
    bodyText: input.bodyText.trim(),
    content: {
      interactive_type: "button",
      header: input.headerText || null,
      header_image_url: input.headerImageUrl || null,
      body: input.bodyText.trim(),
      footer: input.footerText || null,
      buttons: formattedButtons.map((b) => b.reply),
    },
    sentBy: input.sentBy,
  });
}

export async function sendInteractiveListMessage(
  supabase: SupabaseClient,
  input: SendBaseInput & {
    bodyText: string;
    buttonText: string;
    headerText?: string;
    footerText?: string;
    sections: Array<{
      title: string;
      rows: Array<{ id: string; title: string; description?: string }>;
    }>;
  }
): Promise<OutboundResult> {
  const { account, conversation, recipient } = await resolveAccountAndConversation(supabase, input);
  assertSessionOpenForFreeform(conversation);

  const normalizedSections = input.sections.slice(0, 10).map((sec) => ({
    title: sec.title.trim().slice(0, 24),
    rows: sec.rows.slice(0, 10).map((row, idx) => ({
      id: (row.id || `row_${idx + 1}`).slice(0, 200),
      title: row.title.trim().slice(0, 24),
      ...(row.description ? { description: row.description.trim().slice(0, 72) } : {}),
    })),
  }));

  const interactive: Record<string, unknown> = {
    type: "list",
    body: { text: input.bodyText.trim() },
    action: {
      button: input.buttonText.trim().slice(0, 20),
      sections: normalizedSections,
    },
  };
  if (input.headerText) {
    interactive.header = { type: "text", text: input.headerText.trim().slice(0, 60) };
  }
  if (input.footerText) {
    interactive.footer = { text: input.footerText.trim().slice(0, 60) };
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive,
  };

  return dispatchAndPersist(supabase, {
    account,
    conversation,
    payload,
    msgType: "interactive",
    bodyText: input.bodyText.trim(),
    content: {
      interactive_type: "list",
      header: input.headerText || null,
      body: input.bodyText.trim(),
      footer: input.footerText || null,
      button: input.buttonText.trim(),
      sections: normalizedSections,
    },
    sentBy: input.sentBy,
  });
}

export async function markMessageReadOnMeta(phoneNumberId: string, wamid: string) {
  return metaGraphRequest(`/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    body: {
      messaging_product: "whatsapp",
      status: "read",
      message_id: wamid,
    },
  });
}
