import { Router } from "express";
import { createAnonClient } from "../lib/supabase";

const router = Router();

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(err.message || "")
  );
}

/**
 * Effective customer category visibility:
 *   is_active AND is_visible AND NOT is_archived AND has_visible_products
 * Single product aggregation query (no N+1 per category!).
 */
router.get("/", async (_req, res, next) => {
  try {
    const supabase = createAnonClient();

    let query = supabase
      .from("categories")
      .select("*")
      .eq("is_active", true)
      .is("parent_id", null)
      .or("is_visible.is.null,is_visible.eq.true")
      .or("is_archived.is.null,is_archived.eq.false")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    let { data, error } = await query;
    if (error && isMissingColumnError(error)) {
      const retry = await supabase
        .from("categories")
        .select("*")
        .eq("is_active", true)
        .is("parent_id", null)
        .order("sort_order", { ascending: true });
      data = retry.data;
      error = retry.error;
    }
    if (error) return res.status(500).json({ error: error.message });

    const categories = (data || []).filter(
      (c) => c.is_visible !== false && c.is_archived !== true
    );
    if (categories.length === 0) return res.json({ data: [] });

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("category_id, cloudinary_image, images:product_images(image_url, is_primary, sort_order)")
      .eq("is_active", true)
      .in("category_id", categories.map((c) => c.id));

    if (productsError) throw productsError;

    const counts = new Map<string, number>();
    const fallbackImages = new Map<string, string>();
    for (const product of products || []) {
      if (!product.category_id) continue;
      counts.set(product.category_id, (counts.get(product.category_id) || 0) + 1);
      if (!fallbackImages.has(product.category_id)) {
        const images = [...(product.images || [])].sort(
          (left, right) =>
            Number(right.is_primary) - Number(left.is_primary) ||
            left.sort_order - right.sort_order
        );
        const imageUrl = product.cloudinary_image || images[0]?.image_url;
        if (imageUrl) fallbackImages.set(product.category_id, imageUrl);
      }
    }

    // Automatically hide empty categories (0 active published products)
    const visibleCategories = categories
      .filter((c) => (counts.get(c.id) || 0) > 0)
      .map((c) => ({
        ...c,
        product_count: counts.get(c.id) || 0,
        fallback_image_url: fallbackImages.get(c.id) || null,
      }));

    res.json({ data: visibleCategories });
  } catch (err) {
    next(err);
  }
});

router.get("/:slug", async (req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("slug", req.params.slug)
      .eq("is_active", true)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data || data.is_visible === false || data.is_archived === true) {
      return res.status(404).json({ error: "Category not found" });
    }

    const { count } = await supabase
      .from("products")
      .select("id", { head: true, count: "exact" })
      .eq("category_id", data.id)
      .eq("is_active", true);

    if (!count || count <= 0) {
      return res.status(404).json({ error: "Category not found" });
    }

    res.json({ ...data, product_count: count });
  } catch (err) {
    next(err);
  }
});

export default router;
