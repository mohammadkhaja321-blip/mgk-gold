import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import { normalizeSearchText } from "../lib/search/normalize";
import {
  enqueueSearchIndexJob,
  getTypesenseConfig,
  processPendingSearchJobs,
  syncProductToTypesense,
} from "../lib/search/typesense";

const router = Router();

function isMissingSearchSchema(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /does not exist|schema cache/i.test(err.message || "")
  );
}

// ============================================
// SEARCH STATUS, SETTINGS & INDEX MANAGEMENT
// ============================================

router.get("/status", requireAdmin, async (_req, res) => {
  const supabase = createServiceClient();
  const ts = getTypesenseConfig();

  const [pendingRes, failedRes, settingsRes] = await Promise.all([
    supabase.from("search_index_jobs").select("id", { head: true, count: "exact" }).eq("status", "pending"),
    supabase.from("search_index_jobs").select("id", { head: true, count: "exact" }).eq("status", "failed"),
    supabase.from("search_settings").select("*").eq("id", true).maybeSingle(),
  ]);

  if (pendingRes.error && isMissingSearchSchema(pendingRes.error)) {
    return res.json({
      schemaMissing: true,
      engine: ts.configured ? "typesense" : "postgres_fallback",
      typesenseConfigured: ts.configured,
      pendingJobs: 0,
      failedJobs: 0,
      settings: null,
    });
  }

  return res.json({
    schemaMissing: false,
    engine: ts.configured ? "typesense" : "postgres_fallback",
    typesenseConfigured: ts.configured,
    collection: ts.collection,
    pendingJobs: pendingRes.count || 0,
    failedJobs: failedRes.count || 0,
    settings: settingsRes.data || null,
  });
});

router.patch("/settings", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        suggestions_enabled: z.boolean().optional(),
        max_suggestions: z.number().int().min(3).max(20).optional(),
        min_query_length: z.number().int().min(1).max(5).optional(),
        typo_tolerance_enabled: z.boolean().optional(),
        analytics_enabled: z.boolean().optional(),
      })
      .parse(req.body);
    const { data, error } = await createServiceClient()
      .from("search_settings")
      .upsert({ id: true, ...body, updated_by: req.user!.id })
      .select("*")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to save settings" });
  }
});

router.post("/reindex", requireAdmin, async (req, res) => {
  const supabase = createServiceClient();
  const productId = req.body?.productId ? String(req.body.productId) : null;
  if (productId) {
    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: productId,
      action: "upsert",
    });
    const ts = getTypesenseConfig();
    if (ts.configured) {
      try {
        const result = await syncProductToTypesense(supabase, productId);
        return res.json({ ok: true, mode: "typesense_immediate", result });
      } catch (err) {
        return res.json({
          ok: true,
          mode: "queued_retry",
          warning: err instanceof Error ? err.message : "Queued for retry",
        });
      }
    }
    return res.json({ ok: true, mode: "postgres_fallback" });
  }

  await enqueueSearchIndexJob(supabase, {
    entityType: "full_reindex",
    action: "reindex_all",
  });
  const processed = await processPendingSearchJobs(supabase, 50);
  return res.json({ ok: true, ...processed });
});

router.get("/jobs", requireAdmin, async (_req, res) => {
  const { data, error } = await createServiceClient()
    .from("search_index_jobs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    if (isMissingSearchSchema(error)) return res.json({ data: [], schemaMissing: true });
    return res.status(500).json({ error: error.message });
  }
  res.json({ data: data || [] });
});

router.post("/jobs/process", requireAdmin, async (_req, res) => {
  const result = await processPendingSearchJobs(createServiceClient(), 50);
  res.json(result);
});

// ============================================
// PRODUCT ALIASES (MULTILINGUAL)
// ============================================

router.get("/products/:productId/aliases", requireAdmin, async (req, res) => {
  const { data, error } = await createServiceClient()
    .from("product_search_aliases")
    .select("*")
    .eq("product_id", req.params.productId)
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingSearchSchema(error)) return res.json({ data: [], schemaMissing: true });
    return res.status(500).json({ error: error.message });
  }
  res.json({ data: data || [] });
});

const aliasSchema = z.object({
  alias: z.string().trim().min(1).max(160),
  language: z.enum(["en", "te", "hi", "hinglish", "tinglish", "other"]).default("en"),
  alias_type: z
    .enum(["alternate_name", "spelling", "regional", "phrase", "misspelling"])
    .default("alternate_name"),
});

router.post("/products/:productId/aliases", requireAdmin, async (req, res) => {
  try {
    const body = aliasSchema.parse(req.body);
    const normalized = normalizeSearchText(body.alias);
    if (!normalized) return res.status(400).json({ error: "Enter a valid alias term." });

    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("product_search_aliases")
      .insert({
        product_id: req.params.productId,
        alias: body.alias,
        normalized_alias: normalized,
        language: body.language,
        alias_type: body.alias_type,
        is_active: true,
        created_by: req.user!.id,
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "This alias already exists on this product." });
      }
      return res.status(400).json({ error: error.message });
    }

    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: req.params.productId,
      action: "upsert",
    });

    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to add alias" });
  }
});

router.delete("/aliases/:aliasId", requireAdmin, async (req, res) => {
  const supabase = createServiceClient();
  const { data: existing } = await supabase
    .from("product_search_aliases")
    .select("id, product_id")
    .eq("id", req.params.aliasId)
    .maybeSingle();

  const { error } = await supabase
    .from("product_search_aliases")
    .delete()
    .eq("id", req.params.aliasId);
  if (error) return res.status(400).json({ error: error.message });

  if (existing?.product_id) {
    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: existing.product_id,
      action: "upsert",
    });
  }
  res.json({ ok: true });
});

// ============================================
// GLOBAL SYNONYM GROUPS
// ============================================

router.get("/synonyms", requireAdmin, async (_req, res) => {
  const { data, error } = await createServiceClient()
    .from("search_synonyms")
    .select("*")
    .order("group_name", { ascending: true });
  if (error) {
    if (isMissingSearchSchema(error)) return res.json({ data: [], schemaMissing: true });
    return res.status(500).json({ error: error.message });
  }
  res.json({ data: data || [] });
});

const synonymSchema = z.object({
  group_name: z.string().trim().min(2).max(120),
  terms: z.array(z.string().trim().min(1).max(80)).min(2).max(50),
  languages: z.array(z.string().trim().max(20)).optional(),
  is_active: z.boolean().optional(),
  notes: z.string().max(400).nullable().optional(),
});

router.post("/synonyms", requireAdmin, async (req, res) => {
  try {
    const body = synonymSchema.parse(req.body);
    const normalizedTerms = [...new Set(body.terms.map(normalizeSearchText).filter(Boolean))];
    if (normalizedTerms.length < 2) {
      return res.status(400).json({ error: "Provide at least 2 distinct synonym terms." });
    }
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("search_synonyms")
      .insert({
        group_name: body.group_name,
        terms: body.terms,
        normalized_terms: normalizedTerms,
        languages: body.languages || [],
        is_active: body.is_active ?? true,
        notes: body.notes || null,
        created_by: req.user!.id,
      })
      .select("*")
      .single();
    if (error) return res.status(400).json({ error: error.message });

    await enqueueSearchIndexJob(supabase, { entityType: "synonym", action: "upsert" });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to save synonym group" });
  }
});

router.patch("/synonyms/:id", requireAdmin, async (req, res) => {
  try {
    const body = synonymSchema.partial().parse(req.body);
    const patch: Record<string, unknown> = { ...body };
    if (body.terms) {
      patch.normalized_terms = [...new Set(body.terms.map(normalizeSearchText).filter(Boolean))];
    }
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("search_synonyms")
      .update(patch)
      .eq("id", req.params.id)
      .select("*")
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Synonym group not found" });

    await enqueueSearchIndexJob(supabase, { entityType: "synonym", action: "upsert" });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to update synonym group" });
  }
});

router.delete("/synonyms/:id", requireAdmin, async (req, res) => {
  const supabase = createServiceClient();
  const { error } = await supabase.from("search_synonyms").delete().eq("id", req.params.id);
  if (error) return res.status(400).json({ error: error.message });
  await enqueueSearchIndexJob(supabase, { entityType: "synonym", action: "upsert" });
  res.json({ ok: true });
});

// ============================================
// PRIVACY-CONSCIOUS SEARCH ANALYTICS
// ============================================

router.get("/analytics", requireAdmin, async (_req, res) => {
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("search_events")
    .select("query, normalized_query, result_count, is_zero_result, clicked_product_id, source, created_at")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    if (isMissingSearchSchema(error)) {
      return res.json({ schemaMissing: true, topQueries: [], zeroResultQueries: [], totalSearches: 0 });
    }
    return res.status(500).json({ error: error.message });
  }

  const events = data || [];
  const counts = new Map<string, { query: string; count: number; zeroCount: number; clicks: number }>();
  for (const e of events) {
    const key = e.normalized_query || e.query.toLowerCase();
    const cur = counts.get(key) || { query: e.query, count: 0, zeroCount: 0, clicks: 0 };
    cur.count += 1;
    if (e.is_zero_result) cur.zeroCount += 1;
    if (e.clicked_product_id) cur.clicks += 1;
    counts.set(key, cur);
  }

  const ranked = [...counts.values()].sort((a, b) => b.count - a.count);
  res.json({
    schemaMissing: false,
    totalSearches: events.length,
    topQueries: ranked.slice(0, 20),
    zeroResultQueries: ranked.filter((r) => r.zeroCount > 0).slice(0, 20),
  });
});

export default router;
