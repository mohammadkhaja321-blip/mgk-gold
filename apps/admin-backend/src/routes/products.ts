import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  cleanupUnreferencedPublicIds,
  extractPublicIdFromUrl,
} from "../lib/cloudinary";
import { resolveProductCommission } from "../lib/commissions";
import { enqueueSearchIndexJob } from "../lib/search/typesense";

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

export const NET_QUANTITY_UNITS = ["g", "kg", "pcs", "pair", "set", "ml", "L", "other"] as const;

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
  // ADMIN-ONLY internal product net quantity (strictly separate from inventory stock & packed courier weight)
  net_quantity: z
    .number()
    .min(0, "Net quantity cannot be negative")
    .max(99999999, "Net quantity is too large")
    .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, {
      message: "Net quantity supports up to 3 decimal places",
    })
    .nullable()
    .optional(),
  net_quantity_unit: z.enum(NET_QUANTITY_UNITS).nullable().optional(),
  net_quantity_unit_custom: z.string().trim().max(40).nullable().optional(),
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
  partner_commission_type: z.enum(["default", "custom"]).optional(),
  partner_commission_percentage: z.number().min(0).max(100).nullable().optional(),
});

async function getGlobalPartnerSettings(supabase: ReturnType<typeof createServiceClient>) {
  const { data } = await supabase
    .from("partner_settings")
    .select("default_commission_rate, sales_commission_type, sales_fixed_commission_amount")
    .eq("id", true)
    .maybeSingle();
  return {
    default_commission_rate: Number(data?.default_commission_rate ?? 10),
    sales_commission_type: (data?.sales_commission_type as "percentage" | "fixed") || "percentage",
    sales_fixed_commission_amount: Number(data?.sales_fixed_commission_amount ?? 0),
  };
}

function attachCommissionPreview<T extends Record<string, unknown>>(
  row: T,
  settings: {
    default_commission_rate: number;
    sales_commission_type: "percentage" | "fixed";
    sales_fixed_commission_amount: number;
  }
) {
  const resolved = resolveProductCommission({
    unitPriceRupees: Number(row.price ?? 0),
    quantity: 1,
    productCommissionType: (row.partner_commission_type as string | null) ?? "default",
    productCommissionPercentage: (row.partner_commission_percentage as number | string | null) ?? null,
    globalDefaultRate: settings.default_commission_rate,
    salesCommissionType: settings.sales_commission_type,
    fixedCommissionRupees: settings.sales_fixed_commission_amount,
  });
  return {
    ...row,
    global_default_commission_rate: settings.default_commission_rate,
    effective_commission_rate: resolved.rate,
    commission_source: resolved.source,
    estimated_commission_paise: resolved.commission_paise,
    estimated_commission_rupees: resolved.commission_rupees,
  };
}

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const search = req.query.search ? String(req.query.search) : "";
    const activeOnly = req.query.active === "true";
    const commissionType = req.query.commissionType ? String(req.query.commissionType) : "";
    const netQuantityUnit = req.query.netQuantityUnit ? String(req.query.netQuantityUnit) : "";

    let query = supabase
      .from("products")
      .select("*, category:categories(*)", { count: "exact" })
      .order("updated_at", { ascending: false });

    if (activeOnly) query = query.eq("is_active", true);
    if (commissionType === "default" || commissionType === "custom") {
      query = query.eq("partner_commission_type", commissionType);
    }
    if ((NET_QUANTITY_UNITS as readonly string[]).includes(netQuantityUnit)) {
      query = query.eq("net_quantity_unit", netQuantityUnit);
    }
    if (search) {
      const q = search.replace(/[%_,]/g, "");
      query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);
    }

    query = query.range(from, to);
    const [{ data, error, count }, settings] = await Promise.all([
      query,
      getGlobalPartnerSettings(supabase),
    ]);

    if (error) return res.status(500).json({ error: error.message });
    res.json({
      data: (data || []).map((row) => attachCommissionPreview(row as Record<string, unknown>, settings)),
      globalDefaultCommissionRate: settings.default_commission_rate,
      salesCommissionType: settings.sales_commission_type,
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
    const [{ data, error }, settings] = await Promise.all([
      supabase
        .from("products")
        .select("*, category:categories(*), images:product_images(*)")
        .eq("id", req.params.id)
        .maybeSingle(),
      getGlobalPartnerSettings(supabase),
    ]);

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Product not found" });
    res.json(attachCommissionPreview(data as Record<string, unknown>, settings));
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAdmin, async (req, res, next) => {
  try {
    const body = productSchema.parse(req.body);
    const supabase = createServiceClient();

    const commType = body.partner_commission_type || "default";
    if (commType === "custom" && (body.partner_commission_percentage === null || body.partner_commission_percentage === undefined)) {
      return res.status(400).json({ error: "Enter a commission percentage when Custom Product Commission is enabled." });
    }
    if (body.net_quantity_unit === "other" && !body.net_quantity_unit_custom?.trim()) {
      return res.status(400).json({ error: "Enter a custom unit label when Net Quantity Unit is 'other'." });
    }

    const basePayload: Record<string, unknown> = {
      ...body,
      net_quantity: body.net_quantity ?? null,
      net_quantity_unit: body.net_quantity_unit ?? null,
      net_quantity_unit_custom:
        body.net_quantity_unit === "other" ? body.net_quantity_unit_custom?.trim() || null : null,
      slug: body.slug || slugify(body.name),
      stock_quantity: body.stock_quantity ?? 0,
      low_stock_threshold: body.low_stock_threshold ?? 5,
      is_active: body.is_active ?? true,
      partner_commission_type: commType,
      // Never duplicate the global default rate onto the product row
      partner_commission_percentage: commType === "custom" ? body.partner_commission_percentage : null,
      partner_commission_updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabase
      .from("products")
      .insert(basePayload)
      .select()
      .single();

    if (error && isMissingColumnError(error)) {
      const {
        cloudinary_public_id: _c,
        partner_commission_type: _pt,
        partner_commission_percentage: _pp,
        partner_commission_updated_at: _pu,
        net_quantity: _nq,
        net_quantity_unit: _nqu,
        net_quantity_unit_custom: _nqc,
        ...fallbackPayload
      } = basePayload;
      void _c; void _pt; void _pp; void _pu; void _nq; void _nqu; void _nqc;
      const retry = await supabase
        .from("products")
        .insert(fallbackPayload)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return res.status(400).json({ error: error.message });

    if (commType === "custom") {
      await supabase
        .from("product_commission_history")
        .insert({
          product_id: data.id,
          previous_type: null,
          previous_percentage: null,
          new_type: commType,
          new_percentage: body.partner_commission_percentage,
          changed_by: req.user!.id,
          reason: "initial_product_creation",
        })
        .then(() => undefined, () => undefined);
    }

    if ((Number(basePayload.stock_quantity) || 0) > 0) {
      await supabase.from("inventory_log").insert({
        product_id: data.id,
        change_quantity: basePayload.stock_quantity,
        reason: "initial_stock",
        created_by: req.user!.id,
      });
    }

    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: data.id,
      action: "upsert",
    });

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

    const { data: prev } = await supabase
      .from("products")
      .select("id, partner_commission_type, partner_commission_percentage")
      .eq("id", req.params.id)
      .maybeSingle();

    const patch: Record<string, unknown> = { ...body };
    if (body.net_quantity_unit === "other" && !body.net_quantity_unit_custom?.trim()) {
      return res.status(400).json({ error: "Enter a custom unit label when Net Quantity Unit is 'other'." });
    }
    if (body.net_quantity_unit !== undefined && body.net_quantity_unit !== "other") {
      patch.net_quantity_unit_custom = null;
    }
    if (body.net_quantity_unit === "other") {
      patch.net_quantity_unit_custom = body.net_quantity_unit_custom?.trim() || null;
    }
    const commissionChanged =
      body.partner_commission_type !== undefined || body.partner_commission_percentage !== undefined;

    if (body.partner_commission_type === "default") {
      // Never retain an old custom percentage when reverting to default
      patch.partner_commission_percentage = null;
      patch.partner_commission_updated_at = new Date().toISOString();
    } else if (body.partner_commission_type === "custom") {
      const nextPct =
        body.partner_commission_percentage ??
        (prev as { partner_commission_percentage?: number | null } | null)?.partner_commission_percentage ??
        null;
      if (nextPct === null || nextPct === undefined) {
        return res.status(400).json({ error: "Enter a commission percentage when Custom Product Commission is enabled." });
      }
      patch.partner_commission_percentage = nextPct;
      patch.partner_commission_updated_at = new Date().toISOString();
    } else if (body.partner_commission_percentage !== undefined) {
      patch.partner_commission_updated_at = new Date().toISOString();
    }

    let { data, error } = await supabase
      .from("products")
      .update(patch)
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const {
        cloudinary_public_id: _c,
        partner_commission_type: _pt,
        partner_commission_percentage: _pp,
        partner_commission_updated_at: _pu,
        net_quantity: _nq,
        net_quantity_unit: _nqu,
        net_quantity_unit_custom: _nqc,
        ...fallbackBody
      } = patch;
      void _c; void _pt; void _pp; void _pu; void _nq; void _nqu; void _nqc;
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

    if (commissionChanged && prev) {
      const prevType = (prev as { partner_commission_type?: string | null }).partner_commission_type || "default";
      const prevPct = (prev as { partner_commission_percentage?: number | null }).partner_commission_percentage ?? null;
      const nextType = (data as { partner_commission_type?: string }).partner_commission_type || "default";
      const nextPct = (data as { partner_commission_percentage?: number | null }).partner_commission_percentage ?? null;
      if (prevType !== nextType || Number(prevPct) !== Number(nextPct)) {
        await supabase
          .from("product_commission_history")
          .insert({
            product_id: data.id,
            previous_type: prevType,
            previous_percentage: prevPct,
            new_type: nextType,
            new_percentage: nextPct,
            changed_by: req.user!.id,
            reason: "admin_product_edit",
          })
          .then(() => undefined, () => undefined);
      }
    }

    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: data.id,
      action: "upsert",
    });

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
    await enqueueSearchIndexJob(supabase, {
      entityType: "product",
      entityId: data.id,
      action: "delete",
    });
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
