import { Router } from "express";
import { createAnonClient } from "../lib/supabase";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const supabase = createAnonClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("is_active", true)
      .is("parent_id", null)
      .order("sort_order", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });

    const categories = data || [];
    const categoriesWithProducts = await Promise.all(
      categories.map(async (category) => {
        const { count, error: productCountError } = await supabase
          .from("products")
          .select("id", { count: "exact", head: true })
          .eq("category_id", category.id)
          .eq("is_active", true);

        if (productCountError) throw productCountError;
        return count ? category : null;
      })
    );

    const categoriesWithProductsOnly = categoriesWithProducts.filter(
      (category) => category !== null
    );
    if (categoriesWithProductsOnly.length === 0) {
      return res.json({ data: [] });
    }

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("category_id, cloudinary_image, images:product_images(image_url, is_primary, sort_order)")
      .eq("is_active", true)
      .in(
        "category_id",
        categoriesWithProductsOnly.map((category) => category.id)
      );

    if (productsError) throw productsError;

    const fallbackImages = new Map<string, string>();
    for (const product of products || []) {
      if (!product.category_id || fallbackImages.has(product.category_id)) continue;

      const images = [...(product.images || [])].sort(
        (left, right) =>
          Number(right.is_primary) - Number(left.is_primary) ||
          left.sort_order - right.sort_order
      );
      const imageUrl = product.cloudinary_image || images[0]?.image_url;
      if (imageUrl) fallbackImages.set(product.category_id, imageUrl);
    }

    res.json({
      data: categoriesWithProductsOnly.map((category) => ({
        ...category,
        fallback_image_url: fallbackImages.get(category.id) || null,
      })),
    });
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
    if (!data) return res.status(404).json({ error: "Category not found" });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

export default router;
