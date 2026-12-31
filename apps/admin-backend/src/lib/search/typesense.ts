import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeSearchText } from "./normalize";

export interface TypesenseConfig {
  host: string;
  port: string;
  protocol: "http" | "https";
  apiKey: string;
  collection: string;
  configured: boolean;
}

export function getTypesenseConfig(): TypesenseConfig {
  const host = (process.env.TYPESENSE_HOST || "").trim();
  const apiKey = (process.env.TYPESENSE_API_KEY || "").trim();
  const protocol = (process.env.TYPESENSE_PROTOCOL || "https").trim() === "http" ? "http" : "https";
  const port = (process.env.TYPESENSE_PORT || (protocol === "https" ? "443" : "8108")).trim();
  const collection = (process.env.TYPESENSE_COLLECTION || "mgk_products").trim();
  return { host, port, protocol, apiKey, collection, configured: Boolean(host && apiKey) };
}

function baseUrl(cfg: TypesenseConfig): string {
  return `${cfg.protocol}://${cfg.host}:${cfg.port}`;
}

async function typesenseFetch(
  path: string,
  options: { method?: string; body?: unknown; timeoutMs?: number } = {}
) {
  const cfg = getTypesenseConfig();
  if (!cfg.configured) {
    throw new Error("Typesense is not configured.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 6000);
  try {
    const res = await fetch(`${baseUrl(cfg)}${path}`, {
      method: options.method || "GET",
      headers: {
        "X-TYPESENSE-API-KEY": cfg.apiKey,
        "Content-Type": "application/json",
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureTypesenseCollection() {
  const cfg = getTypesenseConfig();
  if (!cfg.configured) return { ok: false, skipped: true };

  const exists = await typesenseFetch(`/collections/${encodeURIComponent(cfg.collection)}`);
  if (exists.ok) return { ok: true, created: false };

  const schema = {
    name: cfg.collection,
    fields: [
      { name: "id", type: "string" },
      { name: "name", type: "string" },
      { name: "slug", type: "string" },
      { name: "sku", type: "string" },
      { name: "category_id", type: "string", facet: true, optional: true },
      { name: "category_name", type: "string", facet: true, optional: true },
      { name: "category_slug", type: "string", optional: true },
      { name: "aliases", type: "string[]", optional: true },
      { name: "keywords", type: "string[]", optional: true },
      { name: "tags", type: "string[]", facet: true, optional: true },
      { name: "material", type: "string", facet: true, optional: true },
      { name: "finish", type: "string", facet: true, optional: true },
      { name: "short_description", type: "string", optional: true },
      { name: "description", type: "string", optional: true },
      { name: "price", type: "float", facet: true },
      { name: "review_count", type: "int32" },
      { name: "rating", type: "float" },
      { name: "is_featured", type: "bool", facet: true },
      { name: "is_bestseller", type: "bool", facet: true },
      { name: "is_visible_to_customers", type: "bool", facet: true },
      { name: "in_stock", type: "bool", facet: true },
    ],
    default_sorting_field: "review_count",
  };

  const created = await typesenseFetch("/collections", { method: "POST", body: schema });
  if (!created.ok) {
    throw new Error(`Typesense schema creation failed (HTTP ${created.status})`);
  }
  return { ok: true, created: true };
}

/** Enqueue an async search indexing job (NEVER throws so product writes never fail if search is down). */
export async function enqueueSearchIndexJob(
  supabase: SupabaseClient,
  params: {
    entityType: "product" | "category" | "synonym" | "full_reindex";
    entityId?: string | null;
    action: "upsert" | "delete" | "reindex_all";
  }
) {
  const dedupeKey =
    params.action === "reindex_all"
      ? "full_reindex"
      : `${params.entityType}:${params.entityId || "all"}:${params.action}`;

  await supabase
    .from("search_index_jobs")
    .upsert(
      {
        entity_type: params.entityType,
        entity_id: params.entityId || null,
        action: params.action,
        status: "pending",
        dedupe_key: dedupeKey,
        next_retry_at: new Date().toISOString(),
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true }
    )
    .then(() => undefined, () => undefined);
}

async function buildProductSearchDocument(supabase: SupabaseClient, productId: string) {
  const { data: product } = await supabase
    .from("products")
    .select("*, category:categories(id, name, slug, is_active, is_visible, is_archived)")
    .eq("id", productId)
    .maybeSingle();

  if (!product) return null;

  const { data: aliases } = await supabase
    .from("product_search_aliases")
    .select("alias")
    .eq("product_id", productId)
    .eq("is_active", true);

  const cat = product.category as {
    id?: string;
    name?: string;
    slug?: string;
    is_active?: boolean;
    is_visible?: boolean;
    is_archived?: boolean;
  } | null;

  const catVisible =
    !cat || (cat.is_active !== false && cat.is_visible !== false && cat.is_archived !== true);
  const productVisible =
    product.is_active === true && product.is_visible !== false && catVisible;

  return {
    id: String(product.id),
    name: String(product.name || ""),
    slug: String(product.slug || ""),
    sku: String(product.sku || ""),
    category_id: cat?.id || "",
    category_name: cat?.name || "",
    category_slug: cat?.slug || "",
    aliases: (aliases || []).map((a) => String(a.alias)),
    keywords: Array.isArray(product.search_keywords) ? product.search_keywords : [],
    tags: Array.isArray(product.tags) ? product.tags : [],
    material: String(product.material || ""),
    finish: String(product.finish || ""),
    short_description: String(product.short_description || ""),
    description: String(product.description || ""),
    price: Number(product.price || 0),
    review_count: Number(product.review_count || 0),
    rating: Number(product.rating || 0),
    is_featured: Boolean(product.is_featured),
    is_bestseller: Boolean(product.is_bestseller),
    is_visible_to_customers: productVisible,
    in_stock: Number(product.stock_quantity || 0) > 0,
  };
}

export async function syncProductToTypesense(supabase: SupabaseClient, productId: string) {
  const cfg = getTypesenseConfig();
  if (!cfg.configured) return { skipped: true };
  await ensureTypesenseCollection();
  const doc = await buildProductSearchDocument(supabase, productId);
  if (!doc || !doc.is_visible_to_customers) {
    await typesenseFetch(
      `/collections/${encodeURIComponent(cfg.collection)}/documents/${encodeURIComponent(productId)}`,
      { method: "DELETE" }
    );
    return { deleted: true };
  }
  const res = await typesenseFetch(
    `/collections/${encodeURIComponent(cfg.collection)}/documents?action=upsert`,
    { method: "POST", body: doc }
  );
  if (!res.ok) throw new Error(`Typesense upsert failed (HTTP ${res.status})`);
  return { upserted: true };
}

export async function syncSynonymsToTypesense(supabase: SupabaseClient) {
  const cfg = getTypesenseConfig();
  if (!cfg.configured) return { skipped: true };
  await ensureTypesenseCollection();
  const { data: synonyms } = await supabase
    .from("search_synonyms")
    .select("id, group_name, terms")
    .eq("is_active", true);

  for (const s of synonyms || []) {
    const terms = (s.terms || []).map(normalizeSearchText).filter(Boolean);
    if (terms.length < 2) continue;
    await typesenseFetch(
      `/collections/${encodeURIComponent(cfg.collection)}/synonyms/${encodeURIComponent(s.id)}`,
      { method: "PUT", body: { synonyms: terms } }
    );
  }
  return { count: (synonyms || []).length };
}

export async function processPendingSearchJobs(supabase: SupabaseClient, limit = 25) {
  const cfg = getTypesenseConfig();
  if (!cfg.configured) {
    return { processed: 0, failed: 0, mode: "postgres_fallback" };
  }

  const { data: jobs } = await supabase
    .from("search_index_jobs")
    .select("*")
    .eq("status", "pending")
    .lte("next_retry_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);

  let processed = 0;
  let failed = 0;

  for (const job of jobs || []) {
    await supabase
      .from("search_index_jobs")
      .update({ status: "processing", attempt_count: (job.attempt_count || 0) + 1 })
      .eq("id", job.id);

    try {
      if (job.action === "reindex_all") {
        await ensureTypesenseCollection();
        const { data: prods } = await supabase.from("products").select("id");
        for (const p of prods || []) {
          await syncProductToTypesense(supabase, p.id);
        }
        await syncSynonymsToTypesense(supabase);
      } else if (job.entity_type === "synonym") {
        await syncSynonymsToTypesense(supabase);
      } else if (job.entity_type === "category" && job.entity_id) {
        const { data: prods } = await supabase
          .from("products")
          .select("id")
          .eq("category_id", job.entity_id);
        for (const p of prods || []) {
          await syncProductToTypesense(supabase, p.id);
        }
      } else if (job.entity_type === "product" && job.entity_id) {
        if (job.action === "delete") {
          await typesenseFetch(
            `/collections/${encodeURIComponent(cfg.collection)}/documents/${encodeURIComponent(job.entity_id)}`,
            { method: "DELETE" }
          );
        } else {
          await syncProductToTypesense(supabase, job.entity_id);
        }
      }

      await supabase
        .from("search_index_jobs")
        .update({
          status: "completed",
          processed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", job.id);
      processed += 1;
    } catch (err) {
      const attempts = (job.attempt_count || 0) + 1;
      const msg = err instanceof Error ? err.message : "Indexing error";
      await supabase
        .from("search_index_jobs")
        .update({
          status: attempts >= 5 ? "failed" : "pending",
          last_error: msg,
          next_retry_at: new Date(Date.now() + attempts * 60_000).toISOString(),
        })
        .eq("id", job.id);
      failed += 1;
    }
  }

  return { processed, failed, mode: "typesense" };
}
