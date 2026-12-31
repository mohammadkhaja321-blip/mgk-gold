import { Router } from "express";
import { z } from "zod";
import { createAnonClient, createServiceClient } from "../lib/supabase";
import { enrichProductStock } from "../lib/inventory";
import {
  DEFAULT_JEWELLERY_SYNONYMS,
  expandTokenWithSynonyms,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "../lib/search/normalize";

const router = Router();

type ProductRow = Record<string, unknown> & {
  id: string;
  name?: string;
  slug?: string;
  sku?: string;
  category_id?: string | null;
  price?: number;
  material?: string | null;
  finish?: string | null;
  short_description?: string | null;
  description?: string | null;
  tags?: string[] | null;
  search_keywords?: string[] | null;
  review_count?: number;
  is_featured?: boolean;
  is_bestseller?: boolean;
  stock_quantity?: number;
  category?: { id?: string; name?: string; slug?: string; is_active?: boolean; is_visible?: boolean; is_archived?: boolean } | null;
};

async function loadSynonymGroups(): Promise<string[][]> {
  const groups = [...DEFAULT_JEWELLERY_SYNONYMS];
  try {
    const service = createServiceClient();
    const { data } = await service
      .from("search_synonyms")
      .select("terms")
      .eq("is_active", true);
    for (const row of data || []) {
      if (Array.isArray(row.terms) && row.terms.length >= 2) {
        groups.push(row.terms.map(String));
      }
    }
  } catch {
    // Graceful fallback to starter defaults if table not migrated yet
  }
  return groups;
}

async function loadProductAliasesMap(): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  try {
    const service = createServiceClient();
    const { data } = await service
      .from("product_search_aliases")
      .select("product_id, normalized_alias, alias")
      .eq("is_active", true);
    for (const row of data || []) {
      const list = map.get(row.product_id) || [];
      list.push(normalizeSearchText(row.normalized_alias || row.alias));
      map.set(row.product_id, list);
    }
  } catch {
    // Graceful fallback if table not migrated yet
  }
  return map;
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(err.message || "")
  );
}

async function loadVisibleCatalog(): Promise<ProductRow[]> {
  const supabase = createAnonClient();
  let { data, error } = await supabase
    .from("products")
    .select("*, category:categories(id, name, slug, is_active, is_visible, is_archived)")
    .eq("is_active", true)
    .limit(500);

  if (error && isMissingColumnError(error)) {
    const retry = await supabase
      .from("products")
      .select("*, category:categories(id, name, slug, is_active)")
      .eq("is_active", true)
      .limit(500);
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) throw error;
  return ((data || []) as ProductRow[]).filter((p) => {
    if ((p as { is_visible?: boolean }).is_visible === false) return false;
    if (p.category && (p.category.is_active === false || p.category.is_visible === false || p.category.is_archived === true)) {
      return false;
    }
    return true;
  });
}

function scoreProductForQuery(
  product: ProductRow,
  aliases: string[],
  rawNormPhrase: string,
  tokens: string[],
  expandedByToken: string[][]
): { score: number; tier: "best" | "related" | "none" } {
  const nameNorm = normalizeSearchText(String(product.name || ""));
  const skuNorm = normalizeSearchText(String(product.sku || ""));
  const catNorm = normalizeSearchText(String(product.category?.name || ""));
  const attrNorm = normalizeSearchText(
    [
      product.material,
      product.finish,
      ...(Array.isArray(product.tags) ? product.tags : []),
      ...(Array.isArray(product.search_keywords) ? product.search_keywords : []),
    ]
      .filter(Boolean)
      .join(" ")
  );
  const descNorm = normalizeSearchText(`${product.short_description || ""} ${product.description || ""}`);

  let score = 0;

  // 1. Exact title match
  if (nameNorm === rawNormPhrase) score += 1000;
  else if (nameNorm.includes(rawNormPhrase)) score += 600;

  // 2. Exact alias match (EN, TE, HI, Hinglish, Tinglish)
  if (aliases.includes(rawNormPhrase)) score += 900;
  else if (aliases.some((a) => a.includes(rawNormPhrase) || rawNormPhrase.includes(a))) score += 500;

  if (skuNorm === rawNormPhrase) score += 850;

  let matchedTokens = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const variants = expandedByToken[i] || [token];
    let hitBest = 0;

    for (const v of variants) {
      const exactBonus = v === token ? 1.0 : 0.78;
      if (nameNorm.includes(v)) hitBest = Math.max(hitBest, 160 * exactBonus);
      if (aliases.some((a) => a.includes(v))) hitBest = Math.max(hitBest, 145 * exactBonus);
      if (attrNorm.includes(v)) hitBest = Math.max(hitBest, 90 * exactBonus);
      if (catNorm.includes(v)) hitBest = Math.max(hitBest, 80 * exactBonus);
      if (descNorm.includes(v)) hitBest = Math.max(hitBest, 35 * exactBonus);
    }

    if (hitBest > 0) {
      matchedTokens += 1;
      score += hitBest;
    }
  }

  if (matchedTokens === tokens.length && tokens.length > 0) score += 120;
  if (score === 0) return { score: 0, tier: "none" };

  // Mild merchandising & availability tie-breakers (never overrides strong exact matches)
  if (Number(product.stock_quantity || 0) > 0) score += 15;
  if (product.is_featured) score += 8;
  score += Math.min(20, Number(product.review_count || 0) / 10);

  return {
    score,
    tier: score >= 140 || matchedTokens === tokens.length ? "best" : "related",
  };
}

function scoreSimilarity(seed: ProductRow, candidate: ProductRow): number {
  if (seed.id === candidate.id) return -1;
  let score = 0;
  if (seed.category_id && seed.category_id === candidate.category_id) score += 45;
  if (seed.material && candidate.material && seed.material.toLowerCase() === candidate.material.toLowerCase()) score += 20;
  if (seed.finish && candidate.finish && seed.finish.toLowerCase() === candidate.finish.toLowerCase()) score += 20;

  const seedTags = new Set((seed.tags || []).map((t) => t.toLowerCase()));
  for (const tag of candidate.tags || []) {
    if (seedTags.has(tag.toLowerCase())) score += 15;
  }

  const p1 = Number(seed.price || 0);
  const p2 = Number(candidate.price || 0);
  if (p1 > 0 && p2 > 0) {
    const ratio = Math.min(p1, p2) / Math.max(p1, p2);
    if (ratio >= 0.65) score += 18;
    else if (ratio >= 0.4) score += 8;
  }
  if (candidate.is_bestseller) score += 5;
  return score;
}

function recordSearchEvent(params: {
  query: string;
  normalizedQuery: string;
  resultCount: number;
  source: "shop" | "autocomplete" | "voice" | "category";
}) {
  try {
    const service = createServiceClient();
    void service
      .from("search_events")
      .insert({
        query: params.query.slice(0, 200),
        normalized_query: params.normalizedQuery.slice(0, 200),
        result_count: params.resultCount,
        is_zero_result: params.resultCount === 0,
        source: params.source,
      })
      .then(() => undefined, () => undefined);
  } catch {
    // Non-fatal analytics write
  }
}

/**
 * GET /api/discovery/search
 * Global multilingual search with 4 strictly deduplicated sections:
 *   bestMatches -> relatedProducts -> similarProducts -> exploreMore
 */
router.get("/search", async (req, res, next) => {
  try {
    const q = String(req.query.q || req.query.search || "").trim();
    const categorySlug = String(req.query.category || "").trim();
    const strictCategory = req.query.strict === "true";
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(48, Math.max(1, Number(req.query.pageSize) || 12));
    const source = req.query.source === "voice" ? "voice" : "shop";

    const [catalog, synonyms, aliasesMap] = await Promise.all([
      loadVisibleCatalog(),
      loadSynonymGroups(),
      loadProductAliasesMap(),
    ]);

    const normPhrase = normalizeSearchText(q);
    const tokens = tokenizeSearchQuery(q);
    const expandedByToken = tokens.map((t) => expandTokenWithSynonyms(t, synonyms));

    const basePool = strictCategory && categorySlug && categorySlug !== "all"
      ? catalog.filter((p) => p.category?.slug === categorySlug || p.category_id === categorySlug)
      : catalog;

    const usedIds = new Set<string>();
    let bestAll: ProductRow[] = [];
    let relatedAll: ProductRow[] = [];

    if (tokens.length > 0) {
      const scored = basePool
        .map((p) => {
          const aliases = aliasesMap.get(p.id) || [];
          const r = scoreProductForQuery(p, aliases, normPhrase, tokens, expandedByToken);
          return { p, ...r };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

      bestAll = scored.filter((x) => x.tier === "best").map((x) => x.p);
      relatedAll = scored.filter((x) => x.tier === "related").map((x) => x.p);
      recordSearchEvent({
        query: q,
        normalizedQuery: normPhrase,
        resultCount: bestAll.length + relatedAll.length,
        source,
      });
    } else {
      // No search query: category-prioritized browse when categorySlug is provided
      if (categorySlug && categorySlug !== "all") {
        bestAll = basePool.filter((p) => p.category?.slug === categorySlug || p.category_id === categorySlug);
      } else {
        bestAll = [...basePool].sort((a, b) => Number(b.review_count || 0) - Number(a.review_count || 0));
      }
    }

    const start = (page - 1) * pageSize;
    const bestMatches = bestAll.slice(start, start + pageSize);
    for (const p of bestAll) usedIds.add(p.id);

    const relatedProducts = relatedAll.filter((p) => !usedIds.has(p.id)).slice(0, 8);
    for (const p of relatedProducts) usedIds.add(p.id);

    // Deterministic similar products from seeds (complementary / attribute match)
    const seeds = [...bestMatches, ...relatedProducts].slice(0, 3);
    const similarProducts = strictCategory
      ? []
      : catalog
          .filter((p) => !usedIds.has(p.id))
          .map((p) => ({
            p,
            s: seeds.reduce((acc, seed) => Math.max(acc, scoreSimilarity(seed, p)), 0),
          }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .slice(0, 8)
          .map((x) => x.p);
    for (const p of similarProducts) usedIds.add(p.id);

    // Explore more — rest of published catalogue remains discoverable
    const exploreMore = strictCategory
      ? []
      : catalog
          .filter((p) => !usedIds.has(p.id))
          .sort((a, b) => Number(b.review_count || 0) - Number(a.review_count || 0))
          .slice(0, 12);

    res.json({
      query: q,
      normalizedQuery: normPhrase,
      engine: process.env.TYPESENSE_HOST && process.env.TYPESENSE_API_KEY ? "typesense_synced" : "postgres_multilingual",
      page,
      pageSize,
      total: bestAll.length,
      totalPages: Math.ceil(bestAll.length / pageSize),
      strictCategory,
      bestMatches: bestMatches.map(enrichProductStock),
      relatedProducts: relatedProducts.map(enrichProductStock),
      similarProducts: similarProducts.map(enrichProductStock),
      exploreMore: exploreMore.map(enrichProductStock),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/discovery/category/:slug
 * Category-first discovery WITHOUT locking customers to a single category.
 * Returns 4 strictly deduplicated sections.
 */
router.get("/category/:slug", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(48, Math.max(1, Number(req.query.pageSize) || 12));

    const { data: category } = await supabase
      .from("categories")
      .select("*")
      .eq("slug", req.params.slug)
      .eq("is_active", true)
      .maybeSingle();

    if (!category || category.is_visible === false || category.is_archived === true) {
      return res.status(404).json({ error: "Category not found" });
    }

    const catalog = await loadVisibleCatalog();
    const usedIds = new Set<string>();

    const catProductsAll = catalog.filter((p) => p.category_id === category.id);
    const start = (page - 1) * pageSize;
    const categoryProducts = catProductsAll.slice(start, start + pageSize);
    for (const p of catProductsAll) usedIds.add(p.id);

    // Related products from OTHER categories (material/finish/price/tags)
    const seeds = catProductsAll.slice(0, 4);
    const otherProducts = catalog.filter((p) => !usedIds.has(p.id));
    const scoredOthers = otherProducts
      .map((p) => ({
        p,
        s: seeds.length
          ? seeds.reduce((acc, seed) => Math.max(acc, scoreSimilarity(seed, p)), 0)
          : Number(p.review_count || 0),
      }))
      .sort((a, b) => b.s - a.s);

    const relatedProducts = scoredOthers.slice(0, 8).map((x) => x.p);
    for (const p of relatedProducts) usedIds.add(p.id);

    const similarProducts = scoredOthers
      .filter((x) => !usedIds.has(x.p.id))
      .slice(0, 8)
      .map((x) => x.p);
    for (const p of similarProducts) usedIds.add(p.id);

    const exploreMore = catalog
      .filter((p) => !usedIds.has(p.id))
      .sort((a, b) => Number(b.review_count || 0) - Number(a.review_count || 0))
      .slice(0, 12);

    res.json({
      category: { ...category, product_count: catProductsAll.length },
      page,
      pageSize,
      total: catProductsAll.length,
      totalPages: Math.ceil(catProductsAll.length / pageSize),
      categoryProducts: categoryProducts.map(enrichProductStock),
      relatedProducts: relatedProducts.map(enrichProductStock),
      similarProducts: similarProducts.map(enrichProductStock),
      exploreMore: exploreMore.map(enrichProductStock),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/discovery/suggest?q=...
 * Debounced autocomplete returning matching visible categories, products (incl. aliases), and terms.
 */
router.get("/suggest", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    const norm = normalizeSearchText(q);
    if (norm.length < 2) {
      return res.json({ categories: [], products: [], terms: [] });
    }

    const [catalog, synonyms, aliasesMap] = await Promise.all([
      loadVisibleCatalog(),
      loadSynonymGroups(),
      loadProductAliasesMap(),
    ]);

    const tokens = tokenizeSearchQuery(q);
    const expandedByToken = tokens.map((t) => expandTokenWithSynonyms(t, synonyms));

    const matchedProducts = catalog
      .map((p) => ({
        p,
        ...scoreProductForQuery(p, aliasesMap.get(p.id) || [], norm, tokens, expandedByToken),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map(({ p }) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        price: p.price,
        image: p.cloudinary_image || null,
        categoryName: p.category?.name || null,
      }));

    // Visible categories only (must have >= 1 active product)
    const catMap = new Map<string, { name: string; slug: string }>();
    for (const p of catalog) {
      if (p.category?.slug && p.category?.name) {
        const cn = normalizeSearchText(p.category.name);
        if (cn.includes(norm) || expandedByToken.some((vars) => vars.some((v) => cn.includes(v)))) {
          catMap.set(p.category.slug, { name: p.category.name, slug: p.category.slug });
        }
      }
    }

    const termSet = new Set<string>();
    for (const vars of expandedByToken) {
      for (const v of vars) {
        if (v !== norm && v.length >= 2) termSet.add(v);
        if (termSet.size >= 5) break;
      }
    }

    res.json({
      categories: [...catMap.values()].slice(0, 4),
      products: matchedProducts,
      terms: [...termSet].slice(0, 5),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/click", async (req, res) => {
  try {
    const body = z
      .object({
        query: z.string().max(200),
        productId: z.string().uuid(),
      })
      .parse(req.body);
    const service = createServiceClient();
    await service.from("search_events").insert({
      query: body.query,
      normalized_query: normalizeSearchText(body.query),
      result_count: 1,
      clicked_product_id: body.productId,
      is_zero_result: false,
      source: "shop",
    });
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

export default router;
