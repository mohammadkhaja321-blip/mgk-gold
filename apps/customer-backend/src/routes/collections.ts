import { Router } from "express";
import { createAnonClient } from "../lib/supabase";
import { enrichProductStock } from "../lib/inventory";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("collections")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.get("/:slug", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data: collection, error } = await supabase
      .from("collections")
      .select("*")
      .eq("slug", req.params.slug)
      .eq("is_active", true)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!collection) return res.status(404).json({ error: "Collection not found" });

    const { data: links, error: linkError } = await supabase
      .from("collection_products")
      .select("sort_order, product:products(*, category:categories(*))")
      .eq("collection_id", collection.id)
      .order("sort_order", { ascending: true });

    if (linkError) return res.status(500).json({ error: linkError.message });

    const products = (links || [])
      .map((row: { product?: unknown }) => row.product)
      .filter((p: unknown) => p && (p as { is_active?: boolean }).is_active !== false)
      .map((p) => enrichProductStock(p as Record<string, unknown>));

    res.json({ ...collection, products });
  } catch (err) {
    next(err);
  }
});

export default router;
