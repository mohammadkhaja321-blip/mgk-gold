import { Router } from "express";
import { createAnonClient } from "../lib/supabase";
import { enrichProductStock } from "../lib/inventory";

const router = Router();

const SEARCH_ALIASES: Record<string, string[]> = {
  jewellery: ["jewellery"],
  jewelery: ["jewellery"],
  jhumki: ["jhumka", "jumka"],
  jhumkaa: ["jhumka"],
  haar: ["haram", "necklace"],
  haram: ["haar", "necklace"],
  bangal: ["bangle"],
  bangles: ["bangle"],
  neckless: ["necklace"],
  necklesses: ["necklace"],
  earing: ["earring"],
  earings: ["earring"],
  jumka: ["jhumka", "jhumki"],
  jhumkas: ["jhumka", "jumka"],
  gajulu: ["bangle", "bangles"],
  gajju: ["bangle", "bangles"],
  vaddanam: ["waist belt", "vaddanam"],
  oddiyanam: ["waist belt", "vaddanam"],
  bottu: ["bindi", "pendant"],
  bottulu: ["bindi", "pendant"],
  kasu: ["coin", "necklace"],
  kasumalai: ["coin necklace", "necklace"],
  thali: ["mangalsutra", "necklace"],
  mangalsuthra: ["mangalsutra"],
};

function searchTokens(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
}

function searchVariants(token: string): string[] {
  const variants = new Set([token]);
  for (const alias of SEARCH_ALIASES[token] || []) variants.add(alias);
  if (token.length > 4) {
    variants.add(token.replace(/(.)\1+/g, "$1"));
    variants.add(token.replace(/[aeiou]+/g, "a"));
    for (let index = 0; index < token.length; index += 1) {
      variants.add(token.slice(0, index) + token.slice(index + 1));
      if (index > 0) {
        variants.add(token.slice(0, index - 1) + token[index] + token[index - 1] + token.slice(index + 1));
      }
    }
  }
  return [...variants].filter((value) => value.length > 1).slice(0, 24);
}

function relevanceScore(product: Record<string, unknown>, tokens: string[], phrase: string) {
  const fields = [
    product.name,
    product.slug,
    product.sku,
    product.description,
    product.short_description,
    product.material,
    product.finish,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
  const name = String(product.name || "").toLowerCase();
  let score = fields.includes(phrase) ? 100 : 0;
  for (const token of tokens) {
    if (name === token) score += 80;
    else if (name.startsWith(token)) score += 55;
    else if (name.includes(token)) score += 35;
    else if (fields.includes(token)) score += 15;
  }
  return score + Number(product.review_count || 0) / 1000;
}

router.get("/", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const {
      category,
      subcategory,
      minPrice,
      maxPrice,
      sortBy = "popular",
      search,
      page = "1",
      pageSize = "12",
      featured,
      bestseller,
      newArrival,
      festival,
    } = req.query;

    const pageNum = Math.max(1, Number(page) || 1);
    const size = Math.min(48, Math.max(1, Number(pageSize) || 12));
    const from = (pageNum - 1) * size;
    const to = from + size - 1;

    let query = supabase
      .from("products")
      .select("*, category:categories(*)", { count: "exact" })
      .eq("is_active", true);

    if (category) query = query.eq("category_id", String(category));
    if (subcategory) query = query.eq("subcategory_id", String(subcategory));
    if (minPrice) query = query.gte("price", Number(minPrice));
    if (maxPrice) query = query.lte("price", Number(maxPrice));
    if (featured === "true") query = query.eq("is_featured", true);
    if (bestseller === "true") query = query.eq("is_bestseller", true);
    if (newArrival === "true") query = query.eq("is_new_arrival", true);
    if (festival === "true") query = query.eq("is_festival_special", true);
    const rawSearch = typeof search === "string" ? search.replace(/[%_,]/g, " ") : "";
    const tokens = searchTokens(rawSearch);
    const isSearch = tokens.length > 0;
    if (isSearch) {
      for (const token of tokens) {
        const clauses = searchVariants(token)
          .flatMap((variant) => [
            `name.ilike.%${variant}%`,
            `slug.ilike.%${variant}%`,
            `sku.ilike.%${variant}%`,
            `description.ilike.%${variant}%`,
            `short_description.ilike.%${variant}%`,
            `material.ilike.%${variant}%`,
            `finish.ilike.%${variant}%`,
          ])
          .join(",");
        query = query.or(clauses);
      }
    }

    switch (String(sortBy)) {
      case "price_asc":
        query = query.order("price", { ascending: true });
        break;
      case "price_desc":
        query = query.order("price", { ascending: false });
        break;
      case "newest":
        query = query.order("created_at", { ascending: false });
        break;
      case "rating":
        query = query.order("rating", { ascending: false });
        break;
      default:
        query = query.order("review_count", { ascending: false });
    }

    query = query.range(from, isSearch ? Math.max(to, from + 47) : to);
    const { data, error, count } = await query;

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    let products = (data || []) as Record<string, unknown>[];
    if (isSearch) {
      const phrase = tokens.join(" ");
      products = products
        .sort((a, b) => relevanceScore(b, tokens, phrase) - relevanceScore(a, tokens, phrase))
        .slice(0, size);
    }

    res.json({
      data: products.map((product) => enrichProductStock(product)),
      total: count || 0,
      page: pageNum,
      pageSize: size,
      totalPages: Math.ceil((count || 0) / size),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/slug/:slug", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*), images:product_images(*)")
      .eq("slug", req.params.slug)
      .eq("is_active", true)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
    res.json(enrichProductStock(data as Record<string, unknown>));
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*), images:product_images(*)")
      .eq("id", req.params.id)
      .eq("is_active", true)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
    res.json(enrichProductStock(data as Record<string, unknown>));
  } catch (err) {
    next(err);
  }
});

export default router;
