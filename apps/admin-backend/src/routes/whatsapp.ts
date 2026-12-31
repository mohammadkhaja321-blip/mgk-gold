/**
 * Admin WhatsApp Cloud API Routes (all protected by requireAdmin).
 * Mounted at /api/whatsapp
 */
import { Router, type Response } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  WhatsAppApiError,
  createDraftTemplate,
  deleteTemplate,
  getOrCreateConversation,
  getOrEnsurePrimaryAccount,
  getSessionWindowInfo,
  getWhatsAppPublicStatus,
  isMissingWhatsAppSchemaError,
  isValidWhatsAppPhone,
  markMessageReadOnMeta,
  normalizeWhatsAppPhone,
  sendInteractiveButtonsMessage,
  sendInteractiveListMessage,
  sendMediaMessage,
  sendTemplateMessage,
  sendTextMessage,
  submitTemplateToMeta,
  syncAccountDetailsFromMeta,
  syncTemplatesFromMeta,
  type TemplateComponent,
} from "../lib/whatsapp";

const router = Router();

function handleError(res: Response, err: unknown) {
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: "Invalid request data", details: err.flatten() });
  }
  if (err instanceof WhatsAppApiError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  const pgErr = err as { code?: string; message?: string };
  if (isMissingWhatsAppSchemaError(pgErr)) {
    return res.status(503).json({
      error:
        "WhatsApp database tables are not created yet. Run database/migrations/whatsapp_cloud_api.sql in Supabase SQL Editor.",
      code: "MIGRATION_REQUIRED",
    });
  }
  console.error("[whatsapp-route]", pgErr?.message || err);
  return res.status(500).json({ error: pgErr?.message || "WhatsApp operation failed" });
}

function decorateConversation(row: Record<string, unknown>) {
  return {
    ...row,
    session_window: getSessionWindowInfo(
      typeof row.session_expires_at === "string" ? row.session_expires_at : null
    ),
  };
}

// ============================================
// STATUS & ACCOUNT SYNC
// ============================================

router.get("/status", requireAdmin, async (_req, res) => {
  try {
    const publicStatus = getWhatsAppPublicStatus();
    const supabase = createServiceClient();

    const { data: account, error: accErr } = await supabase
      .from("whatsapp_accounts")
      .select("*")
      .eq("is_active", true)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (accErr && isMissingWhatsAppSchemaError(accErr)) {
      return res.json({
        ...publicStatus,
        migrationRequired: true,
        account: null,
        stats: { totalConversations: 0, unreadMessages: 0, approvedTemplates: 0, pendingTemplates: 0 },
      });
    }

    const [convCountRes, unreadRes, approvedTplRes, pendingTplRes] = await Promise.all([
      supabase.from("whatsapp_conversations").select("id", { count: "exact", head: true }),
      supabase
        .from("whatsapp_conversations")
        .select("unread_count")
        .gt("unread_count", 0),
      supabase
        .from("whatsapp_templates")
        .select("id", { count: "exact", head: true })
        .eq("status", "APPROVED")
        .eq("is_archived", false),
      supabase
        .from("whatsapp_templates")
        .select("id", { count: "exact", head: true })
        .in("status", ["PENDING", "DRAFT"])
        .eq("is_archived", false),
    ]);

    const unreadTotal = (unreadRes.data || []).reduce(
      (sum, row) => sum + (Number(row.unread_count) || 0),
      0
    );

    return res.json({
      ...publicStatus,
      migrationRequired: false,
      account: account || null,
      stats: {
        totalConversations: convCountRes.count || 0,
        unreadMessages: unreadTotal,
        approvedTemplates: approvedTplRes.count || 0,
        pendingTemplates: pendingTplRes.count || 0,
      },
    });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/account/sync", requireAdmin, async (_req, res) => {
  try {
    const supabase = createServiceClient();
    const account = await getOrEnsurePrimaryAccount(supabase, { syncFromMeta: true });
    if (!account) {
      throw new WhatsAppApiError(
        "Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN in backend env first.",
        { statusCode: 503, code: "NOT_CONFIGURED" }
      );
    }
    const synced = await syncAccountDetailsFromMeta(supabase, account);
    return res.json({ ok: true, account: synced });
  } catch (err) {
    return handleError(res, err);
  }
});

// ============================================
// CONVERSATIONS & INBOX
// ============================================

router.get("/conversations", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));

    let query = supabase
      .from("whatsapp_conversations")
      .select("*")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("updated_at", { ascending: false })
      .limit(limit);

    if (status === "open" || status === "closed") {
      query = query.eq("status", status);
    } else if (status === "unread") {
      query = query.gt("unread_count", 0);
    }

    if (search) {
      const safe = search.replace(/[%_,()]/g, " ").trim();
      if (safe) {
        query = query.or(
          `customer_phone.ilike.%${safe}%,customer_name.ilike.%${safe}%,last_message_preview.ilike.%${safe}%`
        );
      }
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingWhatsAppSchemaError(error)) {
        return res.json({ conversations: [], migrationRequired: true });
      }
      throw error;
    }

    return res.json({
      conversations: (data || []).map((row) =>
        decorateConversation(row as Record<string, unknown>)
      ),
      migrationRequired: false,
    });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/conversations/start", requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      phone: z.string().min(8).max(20),
      customerName: z.string().max(120).optional(),
    });
    const parsed = schema.parse(req.body);
    const normalized = normalizeWhatsAppPhone(parsed.phone);
    if (!isValidWhatsAppPhone(normalized)) {
      return res.status(400).json({ error: "Enter a valid mobile number (10–15 digits)." });
    }

    const supabase = createServiceClient();
    const account = await getOrEnsurePrimaryAccount(supabase);
    if (!account) {
      return res.status(503).json({
        error: "WhatsApp Business Account is not configured. Set WHATSAPP_PHONE_NUMBER_ID first.",
        code: "NOT_CONFIGURED",
      });
    }

    const conv = await getOrCreateConversation(supabase, {
      accountId: account.id,
      phone: normalized,
      customerName: parsed.customerName,
    });

    return res.json({ conversation: decorateConversation(conv as unknown as Record<string, unknown>) });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get("/conversations/:id/messages", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const conversationId = req.params.id;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));

    const { data: conversation, error: convErr } = await supabase
      .from("whatsapp_conversations")
      .select("*")
      .eq("id", conversationId)
      .maybeSingle();

    if (convErr) throw convErr;
    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const { data: messages, error: msgErr } = await supabase
      .from("whatsapp_messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .limit(limit);

    if (msgErr) throw msgErr;

    // Fetch customer order summary if linked to an MGK profile
    let customerOrders: Array<Record<string, unknown>> = [];
    if (conversation.user_id) {
      const { data: orders } = await supabase
        .from("orders")
        .select("id, order_number, total, status, payment_status, created_at")
        .eq("user_id", conversation.user_id)
        .order("created_at", { ascending: false })
        .limit(5);
      customerOrders = (orders || []) as Array<Record<string, unknown>>;
    }

    return res.json({
      conversation: decorateConversation(conversation as Record<string, unknown>),
      messages: messages || [],
      customerOrders,
    });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/conversations/:id/read", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const conversationId = req.params.id;

    const { data: conv } = await supabase
      .from("whatsapp_conversations")
      .select("id, account_id, whatsapp_accounts(phone_number_id)")
      .eq("id", conversationId)
      .maybeSingle();

    if (!conv) return res.status(404).json({ error: "Conversation not found" });

    // Best-effort read receipt on Meta for latest incoming message
    const { data: latestInbound } = await supabase
      .from("whatsapp_messages")
      .select("wamid")
      .eq("conversation_id", conversationId)
      .eq("direction", "incoming")
      .not("wamid", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const phoneNumberId = (conv.whatsapp_accounts as { phone_number_id?: string } | null)
      ?.phone_number_id;
    if (latestInbound?.wamid && phoneNumberId) {
      await markMessageReadOnMeta(phoneNumberId, String(latestInbound.wamid)).catch(() => undefined);
    }

    await supabase
      .from("whatsapp_conversations")
      .update({ unread_count: 0 })
      .eq("id", conversationId);

    return res.json({ ok: true });
  } catch (err) {
    return handleError(res, err);
  }
});

router.patch("/conversations/:id", requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      status: z.enum(["open", "closed"]).optional(),
      notes: z.string().max(2000).nullable().optional(),
      customer_name: z.string().max(120).nullable().optional(),
      needs_attention: z.boolean().optional(),
    });
    const parsed = schema.parse(req.body);
    const patch: Record<string, unknown> = { ...parsed };
    if (parsed.status === "closed") patch.closed_by_agent = true;
    if (parsed.status === "open") patch.closed_by_agent = false;

    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("whatsapp_conversations")
      .update(patch)
      .eq("id", req.params.id)
      .select("*")
      .maybeSingle();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Conversation not found" });

    return res.json({ conversation: decorateConversation(data as Record<string, unknown>) });
  } catch (err) {
    return handleError(res, err);
  }
});

// ============================================
// OUTBOUND MESSAGING
// ============================================

router.post("/send/text", requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      conversationId: z.string().uuid().optional(),
      to: z.string().optional(),
      customerName: z.string().optional(),
      text: z.string().min(1).max(4096),
      previewUrl: z.boolean().optional(),
    });
    const parsed = schema.parse(req.body);
    const result = await sendTextMessage(createServiceClient(), {
      ...parsed,
      sentBy: req.user?.id || null,
    });
    return res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/send/template", requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      conversationId: z.string().uuid().optional(),
      to: z.string().optional(),
      customerName: z.string().optional(),
      templateName: z.string().min(1).max(512),
      language: z.string().min(2).max(20).optional(),
      bodyParams: z.array(z.string()).optional(),
      namedBodyParams: z.record(z.string()).optional(),
      headerText: z.string().optional(),
      headerImageUrl: z.string().url().optional(),
      headerVideoUrl: z.string().url().optional(),
      headerDocumentUrl: z.string().url().optional(),
      headerDocumentFilename: z.string().optional(),
      buttonParams: z
        .array(
          z.object({
            index: z.number().int().min(0).max(9),
            subType: z.enum(["url", "quick_reply", "copy_code"]),
            value: z.string().min(1).max(200),
          })
        )
        .optional(),
    });
    const parsed = schema.parse(req.body);
    const result = await sendTemplateMessage(createServiceClient(), {
      ...parsed,
      sentBy: req.user?.id || null,
    });
    return res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/send/media", requireAdmin, async (req, res) => {
  try {
    const schema = z.object({
      conversationId: z.string().uuid().optional(),
      to: z.string().optional(),
      mediaType: z.enum(["image", "video", "audio", "document"]),
      mediaUrl: z.string().url().optional(),
      mediaId: z.string().optional(),
      caption: z.string().max(1024).optional(),
      filename: z.string().max(240).optional(),
    });
    const parsed = schema.parse(req.body);
    const result = await sendMediaMessage(createServiceClient(), {
      ...parsed,
      sentBy: req.user?.id || null,
    });
    return res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/send/interactive", requireAdmin, async (req, res) => {
  try {
    const buttonSchema = z.object({
      type: z.literal("button"),
      conversationId: z.string().uuid().optional(),
      to: z.string().optional(),
      bodyText: z.string().min(1).max(1024),
      headerText: z.string().max(60).optional(),
      headerImageUrl: z.string().url().optional(),
      footerText: z.string().max(60).optional(),
      buttons: z
        .array(z.object({ id: z.string().min(1), title: z.string().min(1).max(20) }))
        .min(1)
        .max(3),
    });

    const listSchema = z.object({
      type: z.literal("list"),
      conversationId: z.string().uuid().optional(),
      to: z.string().optional(),
      bodyText: z.string().min(1).max(1024),
      buttonText: z.string().min(1).max(20),
      headerText: z.string().max(60).optional(),
      footerText: z.string().max(60).optional(),
      sections: z
        .array(
          z.object({
            title: z.string().min(1).max(24),
            rows: z
              .array(
                z.object({
                  id: z.string().min(1),
                  title: z.string().min(1).max(24),
                  description: z.string().max(72).optional(),
                })
              )
              .min(1)
              .max(10),
          })
        )
        .min(1)
        .max(10),
    });

    const parsed = z.discriminatedUnion("type", [buttonSchema, listSchema]).parse(req.body);
    const supabase = createServiceClient();

    const result =
      parsed.type === "button"
        ? await sendInteractiveButtonsMessage(supabase, {
            ...parsed,
            sentBy: req.user?.id || null,
          })
        : await sendInteractiveListMessage(supabase, {
            ...parsed,
            sentBy: req.user?.id || null,
          });

    return res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// ============================================
// TEMPLATES
// ============================================

router.get("/templates", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
    const category = typeof req.query.category === "string" ? req.query.category.toUpperCase() : "";

    let query = supabase
      .from("whatsapp_templates")
      .select("*")
      .eq("is_archived", false)
      .order("updated_at", { ascending: false });

    if (status && status !== "ALL") query = query.eq("status", status);
    if (category && category !== "ALL") query = query.eq("category", category);

    const { data, error } = await query;
    if (error) {
      if (isMissingWhatsAppSchemaError(error)) {
        return res.json({ templates: [], migrationRequired: true });
      }
      throw error;
    }

    return res.json({ templates: data || [], migrationRequired: false });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/templates/sync", requireAdmin, async (_req, res) => {
  try {
    const result = await syncTemplatesFromMeta(createServiceClient());
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/templates", requireAdmin, async (req, res) => {
  try {
    const componentSchema = z.object({
      type: z.enum(["HEADER", "BODY", "FOOTER", "BUTTONS"]),
      format: z.enum(["TEXT", "IMAGE", "VIDEO", "DOCUMENT", "LOCATION"]).optional(),
      text: z.string().optional(),
      buttons: z.array(z.record(z.unknown())).optional(),
      example: z.record(z.unknown()).optional(),
    });

    const schema = z.object({
      name: z.string().min(1).max(512),
      language: z.string().min(2).max(20).default("en_US"),
      category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]),
      components: z.array(componentSchema).min(1),
      submitNow: z.boolean().optional(),
    });

    const parsed = schema.parse(req.body);
    const supabase = createServiceClient();
    const draft = await createDraftTemplate(supabase, {
      name: parsed.name,
      language: parsed.language,
      category: parsed.category,
      components: parsed.components as TemplateComponent[],
      createdBy: req.user?.id || null,
    });

    if (parsed.submitNow && draft?.id) {
      try {
        const submitted = await submitTemplateToMeta(supabase, String(draft.id));
        return res.status(201).json({ template: submitted, submitted: true });
      } catch (submitErr) {
        const msg = submitErr instanceof Error ? submitErr.message : "Meta submission failed";
        return res.status(201).json({
          template: draft,
          submitted: false,
          submitError: msg,
        });
      }
    }

    return res.status(201).json({ template: draft, submitted: false });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post("/templates/:id/submit", requireAdmin, async (req, res) => {
  try {
    const updated = await submitTemplateToMeta(createServiceClient(), req.params.id);
    return res.json({ template: updated });
  } catch (err) {
    return handleError(res, err);
  }
});

router.delete("/templates/:id", requireAdmin, async (req, res) => {
  try {
    const result = await deleteTemplate(createServiceClient(), req.params.id);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// ============================================
// WEBHOOK LOGS & CUSTOMER LOOKUP
// ============================================

router.get("/webhooks/logs", requireAdmin, async (req, res) => {
  try {
    const supabase = createServiceClient();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
    const { data, error } = await supabase
      .from("whatsapp_webhook_logs")
      .select("id, event_type, phone_number_id, waba_id, wamid, signature_valid, processing_status, error_message, received_at, processed_at")
      .order("received_at", { ascending: false })
      .limit(limit);

    if (error) {
      if (isMissingWhatsAppSchemaError(error)) {
        return res.json({ logs: [], migrationRequired: true });
      }
      throw error;
    }

    return res.json({ logs: data || [], migrationRequired: false });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get("/customers/search", requireAdmin, async (req, res) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const safe = q.replace(/[%_,()]/g, " ").trim();
    const supabase = createServiceClient();

    let query = supabase
      .from("profiles")
      .select("id, full_name, phone, email")
      .not("phone", "is", null)
      .limit(15);

    if (safe) {
      query = query.or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%,email.ilike.%${safe}%`);
    }

    const { data, error } = await query;
    if (error) throw error;
    return res.json({ customers: data || [] });
  } catch (err) {
    return handleError(res, err);
  }
});

export default router;
