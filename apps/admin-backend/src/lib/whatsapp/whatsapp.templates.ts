/**
 * WhatsApp Cloud API — Template Management Service.
 * Handles paginated Meta sync, draft creation/editing, submission for Meta approval,
 * deletion (local + Meta), archiving, and duplication.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { metaGraphRequest, WhatsAppApiError } from "./whatsapp.client";
import { getWhatsAppConfig } from "./whatsapp.config";
import { getOrEnsurePrimaryAccount } from "./whatsapp.account";
import {
  extractTemplateVariables,
  isValidTemplateName,
  normalizeTemplateName,
} from "./whatsapp.utils";

export interface TemplateComponent {
  type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
  format?: "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION";
  text?: string;
  buttons?: Array<Record<string, unknown>>;
  example?: Record<string, unknown>;
  add_security_recommendation?: boolean;
}

export interface CreateTemplateInput {
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  components: TemplateComponent[];
  createdBy?: string | null;
}

function extractComponentText(components: TemplateComponent[], type: string): string {
  const found = components.find((c) => String(c.type || "").toUpperCase() === type.toUpperCase());
  return typeof found?.text === "string" ? found.text : "";
}

function validateAndSanitizeComponents(
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION",
  components: TemplateComponent[]
): TemplateComponent[] {
  const body = components.find((c) => c.type === "BODY");
  if (!body || (category !== "AUTHENTICATION" && !body.text?.trim())) {
    throw new WhatsAppApiError("Template BODY text is required.", {
      statusCode: 400,
      code: "MISSING_BODY",
    });
  }

  return components.map((comp) => {
    const clean: TemplateComponent = { type: comp.type };
    if (comp.type === "HEADER") {
      clean.format = comp.format || "TEXT";
      if (clean.format === "TEXT") {
        clean.text = (comp.text || "").trim().slice(0, 60);
      }
      if (comp.example) clean.example = comp.example;
    } else if (comp.type === "BODY") {
      if (category === "AUTHENTICATION") {
        clean.add_security_recommendation = true;
      } else {
        clean.text = (comp.text || "").trim().slice(0, 1024);
        const vars = extractTemplateVariables(clean.text);
        if (vars.length > 0 && !comp.example) {
          clean.example = {
            body_text: [vars.map((v, i) => `Sample ${i + 1}`)],
          };
        } else if (comp.example) {
          clean.example = comp.example;
        }
      }
    } else if (comp.type === "FOOTER") {
      if (comp.text?.trim()) {
        clean.text = comp.text.trim().slice(0, 60);
      }
    } else if (comp.type === "BUTTONS" && Array.isArray(comp.buttons)) {
      clean.buttons = comp.buttons.slice(0, 10).map((btn) => {
        const bType = String(btn.type || "QUICK_REPLY").toUpperCase();
        const bText = String(btn.text || "").trim().slice(0, 25);
        if (bType === "URL") {
          return {
            type: "URL",
            text: bText,
            url: String(btn.url || "").trim(),
            ...(btn.example ? { example: btn.example } : {}),
          };
        }
        if (bType === "PHONE_NUMBER") {
          return {
            type: "PHONE_NUMBER",
            text: bText,
            phone_number: String(btn.phone_number || "").trim(),
          };
        }
        if (bType === "COPY_CODE") {
          return {
            type: "COPY_CODE",
            example: String(btn.example || "MGK10").trim().slice(0, 15),
          };
        }
        return {
          type: "QUICK_REPLY",
          text: bText || "Reply",
        };
      });
    }
    return clean;
  });
}

export async function syncTemplatesFromMeta(supabase: SupabaseClient) {
  const cfg = getWhatsAppConfig();
  const account = await getOrEnsurePrimaryAccount(supabase);
  if (!account) {
    throw new WhatsAppApiError("WhatsApp Business Account is not configured.", {
      statusCode: 503,
      code: "NOT_CONFIGURED",
    });
  }
  const wabaId = account.waba_id || cfg.wabaId;
  if (!wabaId || !cfg.accessToken) {
    throw new WhatsAppApiError(
      "WHATSAPP_WABA_ID and WHATSAPP_ACCESS_TOKEN are required to sync templates from Meta.",
      { statusCode: 503, code: "NOT_CONFIGURED" }
    );
  }

  let nextUrl: string | null = null;
  let pages = 0;
  const maxPages = 20;
  const fetched: Array<Record<string, unknown>> = [];

  while (pages < maxPages) {
    pages += 1;
    const res: Awaited<
      ReturnType<
        typeof metaGraphRequest<{
          data?: Array<Record<string, unknown>>;
          paging?: { next?: string };
        }>
      >
    > = nextUrl
      ? await metaGraphRequest("", { method: "GET", absoluteUrl: nextUrl })
      : await metaGraphRequest(`/${encodeURIComponent(wabaId)}/message_templates`, {
          method: "GET",
          query: {
            limit: 100,
            fields:
              "id,name,status,category,language,components,rejected_reason,quality_score",
          },
        });

    if (!res.ok) {
      throw new WhatsAppApiError(res.error || "Failed to fetch templates from Meta", {
        statusCode: res.status || 502,
        code: res.errorCode || "META_SYNC_FAILED",
      });
    }

    const items = Array.isArray(res.data?.data) ? res.data.data : [];
    fetched.push(...items);
    nextUrl = res.data?.paging?.next || null;
    if (!nextUrl) break;
  }

  const now = new Date().toISOString();
  let created = 0;
  let updated = 0;

  for (const tpl of fetched) {
    const name = String(tpl.name || "");
    const language = String(tpl.language || "en_US");
    if (!name) continue;

    const components = (Array.isArray(tpl.components) ? tpl.components : []) as TemplateComponent[];
    const bodyText = extractComponentText(components, "BODY");
    const headerText = extractComponentText(components, "HEADER");
    const footerText = extractComponentText(components, "FOOTER");
    const variableCount = extractTemplateVariables(bodyText).length;
    const status = String(tpl.status || "PENDING").toUpperCase();
    const categoryRaw = String(tpl.category || "UTILITY").toUpperCase();
    const category = ["UTILITY", "MARKETING", "AUTHENTICATION"].includes(categoryRaw)
      ? categoryRaw
      : "UTILITY";

    const { data: existing } = await supabase
      .from("whatsapp_templates")
      .select("id, status, submitted_at, approved_at")
      .eq("account_id", account.id)
      .eq("name", name)
      .eq("language", language)
      .maybeSingle();

    const rowData = {
      account_id: account.id,
      meta_template_id: tpl.id ? String(tpl.id) : null,
      name,
      language,
      category,
      local_status: "SUBMITTED",
      status,
      components,
      header_text: headerText || null,
      body_text: bodyText || null,
      footer_text: footerText || null,
      variable_count: variableCount,
      rejection_reason:
        typeof tpl.rejected_reason === "string" && tpl.rejected_reason !== "NONE"
          ? tpl.rejected_reason
          : null,
      quality_score: tpl.quality_score ?? null,
      is_archived: false,
      last_synced_at: now,
      approved_at:
        status === "APPROVED" ? existing?.approved_at || now : existing?.approved_at || null,
    };

    if (existing) {
      await supabase.from("whatsapp_templates").update(rowData).eq("id", existing.id);
      updated += 1;
    } else {
      await supabase.from("whatsapp_templates").insert(rowData);
      created += 1;
    }
  }

  return {
    success: true,
    synced: fetched.length,
    created,
    updated,
    pages,
    syncedAt: now,
  };
}

export async function createDraftTemplate(
  supabase: SupabaseClient,
  input: CreateTemplateInput
) {
  const account = await getOrEnsurePrimaryAccount(supabase);
  if (!account) {
    throw new WhatsAppApiError(
      "WhatsApp Business Account is not configured yet. Set WHATSAPP_PHONE_NUMBER_ID first.",
      { statusCode: 503, code: "NOT_CONFIGURED" }
    );
  }

  const normalizedName = normalizeTemplateName(input.name);
  if (!isValidTemplateName(normalizedName)) {
    throw new WhatsAppApiError(
      "Template name must contain only lowercase letters, numbers, and underscores.",
      { statusCode: 400, code: "INVALID_TEMPLATE_NAME" }
    );
  }

  const cleanComponents = validateAndSanitizeComponents(input.category, input.components);
  const bodyText = extractComponentText(cleanComponents, "BODY");
  const headerText = extractComponentText(cleanComponents, "HEADER");
  const footerText = extractComponentText(cleanComponents, "FOOTER");
  const variableCount = extractTemplateVariables(bodyText).length;

  const { data: existing } = await supabase
    .from("whatsapp_templates")
    .select("id, is_archived")
    .eq("account_id", account.id)
    .eq("name", normalizedName)
    .eq("language", input.language)
    .maybeSingle();

  if (existing && !existing.is_archived) {
    throw new WhatsAppApiError(
      `Template '${normalizedName}' (${input.language}) already exists.`,
      { statusCode: 409, code: "DUPLICATE_TEMPLATE" }
    );
  }

  const payload = {
    account_id: account.id,
    name: normalizedName,
    language: input.language,
    category: input.category,
    local_status: "DRAFT",
    status: "DRAFT",
    components: cleanComponents,
    header_text: headerText || null,
    body_text: bodyText || null,
    footer_text: footerText || null,
    variable_count: variableCount,
    is_archived: false,
    rejection_reason: null,
    created_by: input.createdBy || null,
  };

  const result = existing
    ? await supabase
        .from("whatsapp_templates")
        .update(payload)
        .eq("id", existing.id)
        .select("*")
        .single()
    : await supabase.from("whatsapp_templates").insert(payload).select("*").single();

  if (result.error) {
    throw new WhatsAppApiError(result.error.message, { statusCode: 500, code: "DB_ERROR" });
  }
  return result.data;
}

export async function submitTemplateToMeta(supabase: SupabaseClient, templateId: string) {
  const { data: tpl, error } = await supabase
    .from("whatsapp_templates")
    .select("*, whatsapp_accounts(id, waba_id)")
    .eq("id", templateId)
    .maybeSingle();

  if (error || !tpl) {
    throw new WhatsAppApiError("Template not found", { statusCode: 404, code: "NOT_FOUND" });
  }

  const cfg = getWhatsAppConfig();
  const relAccount = tpl.whatsapp_accounts as { waba_id?: string } | null;
  const wabaId = relAccount?.waba_id || cfg.wabaId;
  if (!wabaId || !cfg.accessToken) {
    throw new WhatsAppApiError(
      "WHATSAPP_WABA_ID and WHATSAPP_ACCESS_TOKEN are required to submit templates to Meta.",
      { statusCode: 503, code: "NOT_CONFIGURED" }
    );
  }

  const rawComponents = (Array.isArray(tpl.components) ? tpl.components : []) as TemplateComponent[];
  const sanitized = validateAndSanitizeComponents(
    tpl.category as "UTILITY" | "MARKETING" | "AUTHENTICATION",
    rawComponents
  ).filter((c) => {
    if (tpl.category === "AUTHENTICATION" && c.type === "FOOTER") return false;
    return true;
  });

  const metaRes = await metaGraphRequest<{ id?: string; status?: string; category?: string }>(
    `/${encodeURIComponent(wabaId)}/message_templates`,
    {
      method: "POST",
      body: {
        name: tpl.name,
        category: tpl.category,
        language: tpl.language,
        allow_category_change: true,
        components: sanitized,
      },
    }
  );

  if (!metaRes.ok || !metaRes.data?.id) {
    throw new WhatsAppApiError(
      metaRes.error || "Meta rejected template submission",
      { statusCode: metaRes.status || 502, code: metaRes.errorCode || "META_SUBMIT_FAILED" }
    );
  }

  const now = new Date().toISOString();
  const status = String(metaRes.data.status || "PENDING").toUpperCase();
  const { data: updated } = await supabase
    .from("whatsapp_templates")
    .update({
      meta_template_id: metaRes.data.id,
      status,
      category: metaRes.data.category || tpl.category,
      local_status: "SUBMITTED",
      submitted_at: now,
      approved_at: status === "APPROVED" ? now : null,
      rejection_reason: null,
    })
    .eq("id", templateId)
    .select("*")
    .single();

  return updated;
}

export async function deleteTemplate(supabase: SupabaseClient, templateId: string) {
  const { data: tpl } = await supabase
    .from("whatsapp_templates")
    .select("*, whatsapp_accounts(waba_id)")
    .eq("id", templateId)
    .maybeSingle();

  if (!tpl) {
    throw new WhatsAppApiError("Template not found", { statusCode: 404, code: "NOT_FOUND" });
  }

  const cfg = getWhatsAppConfig();
  const relAccount = tpl.whatsapp_accounts as { waba_id?: string } | null;
  const wabaId = relAccount?.waba_id || cfg.wabaId;
  let metaWarning: string | undefined;

  if ((tpl.meta_template_id || tpl.local_status === "SUBMITTED") && wabaId && cfg.accessToken) {
    const query: Record<string, string> = { name: String(tpl.name) };
    if (tpl.meta_template_id) query.hsm_id = String(tpl.meta_template_id);
    const delRes = await metaGraphRequest(
      `/${encodeURIComponent(wabaId)}/message_templates`,
      { method: "DELETE", query }
    );
    if (!delRes.ok) {
      metaWarning = `Deleted locally, but Meta returned: ${delRes.error}`;
    }
  }

  await supabase.from("whatsapp_templates").delete().eq("id", templateId);
  return { success: true, metaWarning };
}
