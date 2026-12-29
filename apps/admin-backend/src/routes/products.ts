import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  cleanupUnreferencedPublicIds,
  extractPublicIdFromUrl,
} from "../lib/cloudinary";

const router = Router();

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(error.message || "")
  );
}

const productSchema = z.object({
  name: z.string().min(2).max(200),
  slug: z.string().min(2).max(220).optional(),
  sku: z.string().min(2).max(64),
  category_id: z.string().uuid().nullable().optional(),
  subcategory_id: z.string().uuid().nullable().optional(),
  description: z.string().nullable().optional(),
  short_description: z.string().nullable().optional(),
  price: z.number().min(0),
  original_price: z.number().min(0).nullable().optional(),
  discount_percentage: z.number().min(0).max(100).nullable().optional(),
  material: z.string().nullable().optional(),
  weight: z.string().nullable().optional(),
  dimensions: z.string().nullable().optional(),
  finish: z.string().nullable().optional(),
  stock_quantity: z.number().int().min(0).optional(),
  low_stock_threshold: z.number().int().min(0).optional(),
  amazon_url: z.string().url().nullable().optional(),
  flipkart_url: z.string().url().nullable().optional(),
  is_featured: z.boolean().optional(),
  is_bestseller: z.boolean().optional(),
  is_new_arrival: z.boolean().optional(),
  is_festival_special: z.boolean().optional(),
  is_active: z.boolean().optional(),
  cloudinary_image: z.string().nullable().optional(),
  cloudinary_public_id: z.string().max(300).nullable().optional(),
});

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const search = req.query.search ? String(req.query.search) : "";
    const activeOnly = req.query.active === "true";

    let query = supabase
      .from("products")
      .select("*, category:categories(*)", { count: "exact" })
      .order("updated_at", { ascending: false });

    if (activeOnly) query = query.eq("is_active", true);
    if (search) {
      const q = search.replace(/[%_,]/g, "");
      query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);
    }

    query = query.range(from, to);
    const { data, error, count } = await query;

    if (error) return res.status(500).json({ error: error.message });
    res.json({
      data: data || [],
      total: count || 0,
      page,
      pageSize,
      totalPages: Math.ceil((count || 0) / pageSize),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(*), images:product_images(*)")
      .eq("id", req.params.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAdmin, async (req, res, next) => {
  try {
    const body = productSchema.parse(req.body);
    const supabase = createServiceClient();

    const basePayload = {
      ...body,
      slug: body.slug || slugify(body.name),
      stock_quantity: body.stock_quantity ?? 0,
      low_stock_threshold: body.low_stock_threshold ?? 5,
      is_active: body.is_active ?? true,
    };

    let { data, error } = await supabase
      .from("products")
      .insert(basePayload)
      .select()
      .single();

    if (error && isMissingColumnError(error) && "cloudinary_public_id" in basePayload) {
      const { cloudinary_public_id: _unused, ...fallbackPayload } = basePayload;
      void _unused;
      const retry = await supabase
        .from("products")
        .insert(fallbackPayload)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return res.status(400).json({ error: error.message });

    if ((basePayload.stock_quantity || 0) > 0) {
      await supabase.from("inventory_log").insert({
        product_id: data.id,
        change_quantity: basePayload.stock_quantity,
        reason: "initial_stock",
        created_by: req.user!.id,
      });
    }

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
    const body = productSchema.partial().parse(req.body);
    const supabase = createServiceClient();

    let { data, error } = await supabase
      .from("products")
      .update(body)
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error && isMissingColumnError(error) && "cloudinary_public_id" in body) {
      const { cloudinary_public_id: _unused, ...fallbackBody } = body;
      void _unused;
      const retry = await supabase
        .from("products")
        .update(fallbackBody)
        .eq("id", req.params.id)
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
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
    // Soft delete — keep order history and media intact so past orders display properly.
    const { data, error } = await supabase
      .from("products")
      .update({ is_active: false })
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
    res.json({ ok: true, product: data });
  } catch (err) {
    next(err);
  }
});

// ============================================
// PRODUCT MEDIA (images + videos)
// ============================================

const mediaSchema = z.object({
  items: z
    .array(
      z.object({
        url: z.string().trim().min(1),
        public_id: z.string().trim().max(300).nullable().optional(),
        media_type: z.enum(["image", "video"]).default("image"),
        sort_order: z.number().int().min(0),
        is_primary: z.boolean().optional(),
      })
    )
    .max(10),
});

/** PUT /api/products/:id/media — replace all media for a product, then safely clean up removed Cloudinary assets */
router.put("/:id/media", requireAdmin, async (req, res, next) => {
  try {
    const body = mediaSchema.parse(req.body);
    const supabase = createServiceClient();

    // Verify product exists and capture old image references before modifying DB
    const { data: product } = await supabase
      .from("products")
      .select("id, cloudinary_image")
      .eq("id", req.params.id)
      .maybeSingle();

    if (!product) return res.status(404).json({ error: "Product not found" });

    const { data: previousMedia, error: prevError } = await supabase
      .from("product_images")
      .select("*")
      .eq("product_id", req.params.id);

    if (prevError) return res.status(500).json({ error: prevError.message });

    // Deduplicate incoming URLs while preserving order
    const seenUrls = new Set<string>();
    const normalizedItems = body.items
      .filter((item) => {
        if (seenUrls.has(item.url)) return false;
        seenUrls.add(item.url);
        return true;
      })
      .map((item, index) => ({
        url: item.url,
        public_id: item.public_id ?? extractPublicIdFromUrl(item.url),
        media_type: item.media_type,
        sort_order: index,
        is_primary: Boolean(item.is_primary),
      }));

    // Ensure exactly one primary item when items exist (prefer marked image, else first image, else index 0)
    let primaryIndex = normalizedItems.findIndex(
      (i) => i.is_primary && i.media_type === "image"
    );
    if (primaryIndex < 0) {
      primaryIndex = normalizedItems.findIndex((i) => i.media_type === "image");
    }
    if (primaryIndex < 0 && normalizedItems.length > 0) {
      primaryIndex = 0;
    }

    // Build rows with public_id (gracefully retry without public_id if migration not run yet)
    if (normalizedItems.length > 0) {
      const rowsWithPublicId = normalizedItems.map((item, index) => ({
        product_id: req.params.id,
        image_url: item.url,
        public_id: item.public_id || null,
        media_type: item.media_type,
        sort_order: index,
        is_primary: index === primaryIndex,
      }));

      // Delete existing rows only after validating input; if insert fails, restore previous rows
      const { error: deleteErr } = await supabase
        .from("product_images")
        .delete()
        .eq("product_id", req.params.id);
      if (deleteErr) return res.status(500).json({ error: deleteErr.message });

      let { error: insertError } = await supabase
        .from("product_images")
        .insert(rowsWithPublicId);

      if (insertError && isMissingColumnError(insertError)) {
        const rowsWithoutPublicId = rowsWithPublicId.map(
          ({ public_id: _unused, ...rest }) => {
            void _unused;
            return rest;
          }
        );
        const retry = await supabase
          .from("product_images")
          .insert(rowsWithoutPublicId);
        insertError = retry.error;
      }

      if (insertError) {
        // Attempt rollback to previous media records so product never loses existing images
        if (previousMedia && previousMedia.length > 0) {
          const restoreRows = previousMedia.map((row) => {
            const { id: _id, created_at: _createdAt, ...rest } = row as Record<string, unknown>;
            void _id;
            void _createdAt;
            return rest;
          });
          await supabase.from("product_images").insert(restoreRows);
        }
        return res.status(400).json({ error: insertError.message });
      }
    } else {
      const { error: deleteErr } = await supabase
        .from("product_images")
        .delete()
        .eq("product_id", req.params.id);
      if (deleteErr) return res.status(500).json({ error: deleteErr.message });
    }

    // Sync products.cloudinary_image (and cloudinary_public_id when column exists)
    const primaryImage =
      primaryIndex >= 0 && normalizedItems[primaryIndex]?.media_type === "image"
        ? normalizedItems[primaryIndex]
        : normalizedItems.find((i) => i.media_type === "image") || null;

    const productPatch: Record<string, string | null> = {
      cloudinary_image: primaryImage ? primaryImage.url : null,
      cloudinary_public_id: primaryImage ? primaryImage.public_id || null : null,
    };

    const { error: patchErr } = await supabase
      .from("products")
      .update(productPatch)
      .eq("id", req.params.id);

    if (patchErr && isMissingColumnError(patchErr)) {
      await supabase
        .from("products")
        .update({ cloudinary_image: productPatch.cloudinary_image })
        .eq("id", req.params.id);
    }

    // ONLY AFTER DB update succeeds: safely clean up removed Cloudinary assets
    const retainedPublicIds = new Set(
      normalizedItems.map((i) => i.public_id).filter((id): id is string => Boolean(id))
    );
    const removedCandidates: Array<string | null> = [];
    for (const prev of previousMedia || []) {
      const prevRow = prev as { public_id?: string | null; image_url?: string | null };
      const pid = prevRow.public_id || extractPublicIdFromUrl(prevRow.image_url);
      if (pid && !retainedPublicIds.has(pid)) {
        removedCandidates.push(pid);
      }
    }
    const prevPrimaryPid = extractPublicIdFromUrl(product.cloudinary_image);
    if (prevPrimaryPid && !retainedPublicIds.has(prevPrimaryPid)) {
      removedCandidates.push(prevPrimaryPid);
    }

    const cleanup =
      removedCandidates.length > 0
        ? await cleanupUnreferencedPublicIds(supabase, removedCandidates)
        : { deleted: [], skipped: [], failed: [] };

    const { data: media } = await supabase
      .from("product_images")
      .select("*")
      .eq("product_id", req.params.id)
      .order("sort_order", { ascending: true });

    res.json({ data: media || [], cleanup });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

/** GET /api/products/:id/media — get all media for a product */
router.get("/:id/media", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("product_images")
      .select("*")
      .eq("product_id", req.params.id)
      .order("sort_order", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

export default router;
