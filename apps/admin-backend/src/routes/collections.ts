import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const collectionSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(140).optional(),
  description: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
});

router.get("/", requireAdmin, async (_req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("collections")
      .select("*, collection_products(count)")
      .order("sort_order", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data: collection, error } = await supabase
      .from("collections")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!collection) return res.status(404).json({ error: "Collection not found" });

    const { data: links } = await supabase
      .from("collection_products")
      .select("sort_order, product:products(id, name, sku, price, cloudinary_image, is_active)")
      .eq("collection_id", collection.id)
      .order("sort_order", { ascending: true });

    res.json({
      ...collection,
      products: (links || []).map((l: { product?: unknown; sort_order: number }) => ({
        ...(l.product as object),
        sort_order: l.sort_order,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAdmin, async (req, res, next) => {
  try {
    const body = collectionSchema.parse(req.body);
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("collections")
      .insert({
        ...body,
        slug: body.slug || slugify(body.name),
        is_active: body.is_active ?? true,
        sort_order: body.sort_order ?? 0,
      })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.patch("/:id", requireAdmin, async (req, res, next) => {
  try {
    const body = collectionSchema.partial().parse(req.body);
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("collections")
      .update(body)
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Collection not found" });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.delete("/:id", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("collections")
      .update({ is_active: false })
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Collection not found" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/products", requireAdmin, async (req, res, next) => {
  try {
    const body = z
      .object({
        productId: z.string().uuid(),
        sortOrder: z.number().int().optional(),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { error } = await supabase.from("collection_products").upsert({
      collection_id: req.params.id,
      product_id: body.productId,
      sort_order: body.sortOrder ?? 0,
    });

    if (error) return res.status(400).json({ error: error.message });
    res.status(201).json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.delete("/:id/products/:productId", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { error } = await supabase
      .from("collection_products")
      .delete()
      .eq("collection_id", req.params.id)
      .eq("product_id", req.params.productId);

    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
