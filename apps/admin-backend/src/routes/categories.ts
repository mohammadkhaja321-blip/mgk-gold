import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import { enqueueSearchIndexJob } from "../lib/search/typesense";

const router = Router();

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(err.message || "")
  );
}

const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(140).optional(),
  description: z.string().max(1000).nullable().optional(),
  image_url: z.string().nullable().optional(),
  banner_url: z.string().nullable().optional(),
  parent_id: z.string().uuid().nullable().optional(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
  is_visible: z.boolean().optional(),
  is_featured: z.boolean().optional(),
  is_archived: z.boolean().optional(),
  show_in_nav: z.boolean().optional(),
  seo_title: z.string().max(160).nullable().optional(),
  seo_description: z.string().max(320).nullable().optional(),
});

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const includeArchived = req.query.includeArchived === "true";

    let query = supabase
      .from("categories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (!includeArchived) {
      query = query.or("is_archived.is.null,is_archived.eq.false");
    }

    let { data, error } = await query;
    if (error && isMissingColumnError(error)) {
      const retry = await supabase
        .from("categories")
        .select("*")
        .order("sort_order", { ascending: true });
      data = retry.data;
      error = retry.error;
    }
    if (error) return res.status(500).json({ error: error.message });

    // Single aggregate query (eliminates N+1 product counts)
    const { data: prods } = await supabase
      .from("products")
      .select("category_id, is_active");

    const counts = new Map<string, { total: number; active: number }>();
    for (const p of prods || []) {
      if (!p.category_id) continue;
      const cur = counts.get(p.category_id) || { total: 0, active: 0 };
      cur.total += 1;
      if (p.is_active) cur.active += 1;
      counts.set(p.category_id, cur);
    }

    const enriched = (data || []).map((c) => {
      const stat = counts.get(c.id) || { total: 0, active: 0 };
      const isVisible = c.is_visible !== false;
      const isArchived = Boolean(c.is_archived);
      const effectiveVisible =
        Boolean(c.is_active) && isVisible && !isArchived && stat.active > 0;
      return {
        ...c,
        is_visible: isVisible,
        is_featured: Boolean(c.is_featured),
        is_archived: isArchived,
        show_in_nav: c.show_in_nav !== false,
        product_count: stat.total,
        active_product_count: stat.active,
        effective_visible: effectiveVisible,
        hidden_reason: !c.is_active
          ? "Inactive"
          : isArchived
            ? "Archived"
            : !isVisible
              ? "Hidden by admin"
              : stat.active === 0
                ? "Auto-hidden (no active products)"
                : null,
      };
    });

    res.json({ data: enriched });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAdmin, async (req, res, next) => {
  try {
    const body = categorySchema.parse(req.body);
    const supabase = createServiceClient();
    const cleanSlug = slugify(body.slug || body.name);
    if (!cleanSlug) {
      return res.status(400).json({ error: "Category name must produce a valid URL slug." });
    }

    const payload: Record<string, unknown> = {
      ...body,
      slug: cleanSlug,
      is_active: body.is_active ?? true,
      is_visible: body.is_visible ?? true,
      is_featured: body.is_featured ?? false,
      is_archived: false,
      show_in_nav: body.show_in_nav ?? true,
      sort_order: body.sort_order ?? 0,
    };

    let { data, error } = await supabase
      .from("categories")
      .insert(payload)
      .select()
      .single();

    if (error && isMissingColumnError(error)) {
      const {
        banner_url: _b,
        is_visible: _v,
        is_featured: _f,
        is_archived: _a,
        show_in_nav: _s,
        seo_title: _st,
        seo_description: _sd,
        ...fallback
      } = payload;
      void _b; void _v; void _f; void _a; void _s; void _st; void _sd;
      const retry = await supabase.from("categories").insert(fallback).select().single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "A category with this name or slug already exists." });
      }
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.post("/reorder", requireAdmin, async (req, res, next) => {
  try {
    const body = z
      .object({
        orderedIds: z.array(z.string().uuid()).min(1).max(200),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    await Promise.all(
      body.orderedIds.map((id, idx) =>
        supabase.from("categories").update({ sort_order: idx }).eq("id", id)
      )
    );
    res.json({ ok: true, count: body.orderedIds.length });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.patch("/:id", requireAdmin, async (req, res, next) => {
  try {
    const body = categorySchema.partial().parse(req.body);
    if (body.parent_id && body.parent_id === req.params.id) {
      return res.status(400).json({ error: "A category cannot be its own parent." });
    }
    const supabase = createServiceClient();
    const patch: Record<string, unknown> = { ...body };
    if (body.slug !== undefined) patch.slug = slugify(body.slug);

    let { data, error } = await supabase
      .from("categories")
      .update(patch)
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const {
        banner_url: _b,
        is_visible: _v,
        is_featured: _f,
        is_archived: _a,
        show_in_nav: _s,
        seo_title: _st,
        seo_description: _sd,
        ...fallback
      } = patch;
      void _b; void _v; void _f; void _a; void _s; void _st; void _sd;
      const retry = await supabase
        .from("categories")
        .update(fallback)
        .eq("id", req.params.id)
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "Another category already uses this name or slug." });
      }
      return res.status(400).json({ error: error.message });
    }
    if (!data) return res.status(404).json({ error: "Category not found" });

    // Re-sync search docs for products in this category when visibility/name changes
    await enqueueSearchIndexJob(supabase, {
      entityType: "category",
      entityId: data.id,
      action: "upsert",
    });

    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

/**
 * Bulk-remove unused categories (categories with 0 products).
 * Optionally accepts { ids: string[] } to remove only a subset; skips any category
 * that still has products assigned.
 */
router.post("/remove-unused", requireAdmin, async (req, res, next) => {
  try {
    const body = z
      .object({
        ids: z.array(z.string().uuid()).max(200).optional(),
      })
      .optional()
      .parse(req.body);

    const supabase = createServiceClient();
    const [{ data: cats, error: catErr }, { data: prods, error: prodErr }] = await Promise.all([
      supabase.from("categories").select("id, name, parent_id"),
      supabase.from("products").select("category_id").not("category_id", "is", null),
    ]);
    if (catErr) return res.status(500).json({ error: catErr.message });
    if (prodErr) return res.status(500).json({ error: prodErr.message });

    const usedIds = new Set<string>();
    for (const p of prods || []) {
      if (p.category_id) usedIds.add(String(p.category_id));
    }

    const filterSet = body?.ids?.length ? new Set(body.ids) : null;
    const removable = (cats || []).filter((c) => {
      if (filterSet && !filterSet.has(c.id)) return false;
      return !usedIds.has(c.id);
    });

    if (removable.length === 0) {
      return res.json({ ok: true, deletedCount: 0, deletedNames: [] });
    }

    const removableIds = removable.map((c) => c.id);

    // Detach any child categories whose parent_id points to a category being removed
    await supabase
      .from("categories")
      .update({ parent_id: null })
      .in("parent_id", removableIds);

    const { error: delErr } = await supabase
      .from("categories")
      .delete()
      .in("id", removableIds);

    if (delErr) return res.status(400).json({ error: delErr.message });

    res.json({
      ok: true,
      deletedCount: removable.length,
      deletedIds: removableIds,
      deletedNames: removable.map((c) => c.name),
    });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

/**
 * Safe category delete / archive:
 * - Blocks hard delete when products reference the category unless reassignTo is passed:
 *   - reassignTo=<uuid>: moves products to that category, then deletes.
 *   - reassignTo=none: unassigns products (category_id = null), then deletes.
 * - mode=archive (default) preserves historical associations safely.
 */
router.delete("/:id", requireAdmin, async (req, res, next) => {
  try {
    const mode = String(req.query.mode || "archive");
    const reassignTo = req.query.reassignTo ? String(req.query.reassignTo) : null;
    const supabase = createServiceClient();

    const { data: affectedProds, error: prodErr } = await supabase
      .from("products")
      .select("id")
      .eq("category_id", req.params.id);
    if (prodErr) return res.status(500).json({ error: prodErr.message });
    const prodCount = (affectedProds || []).length;

    if (mode === "delete") {
      if (prodCount > 0) {
        if (!reassignTo) {
          return res.status(409).json({
            error: `Cannot delete: ${prodCount} product(s) still reference this category. Choose another category to reassign them, select Unassign (Uncategorized), or archive instead.`,
            productCount: prodCount,
          });
        }
        if (reassignTo === req.params.id) {
          return res.status(400).json({ error: "Cannot reassign products to the same category." });
        }
        const nextCategoryId = reassignTo === "none" ? null : reassignTo;
        const { error: moveErr } = await supabase
          .from("products")
          .update({ category_id: nextCategoryId })
          .eq("category_id", req.params.id);
        if (moveErr) return res.status(400).json({ error: moveErr.message });
      }

      // Detach any child categories referencing this parent before deletion
      await supabase
        .from("categories")
        .update({ parent_id: null })
        .eq("parent_id", req.params.id);

      const { error: delErr } = await supabase.from("categories").delete().eq("id", req.params.id);
      if (delErr) return res.status(400).json({ error: delErr.message });

      // Refresh search index for affected products if any
      for (const p of affectedProds || []) {
        await enqueueSearchIndexJob(supabase, {
          entityType: "product",
          entityId: p.id,
          action: "upsert",
        }).catch(() => undefined);
      }

      return res.json({
        ok: true,
        mode: "deleted",
        reassigned: reassignTo === "none" ? 0 : prodCount,
        unassigned: reassignTo === "none" ? prodCount : 0,
      });
    }

    // Safe archive / deactivate
    let { data, error } = await supabase
      .from("categories")
      .update({ is_active: false, is_visible: false, is_archived: true })
      .eq("id", req.params.id)
      .select()
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const retry = await supabase
        .from("categories")
        .update({ is_active: false })
        .eq("id", req.params.id)
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Category not found" });

    await enqueueSearchIndexJob(supabase, {
      entityType: "category",
      entityId: data.id,
      action: "upsert",
    });

    res.json({ ok: true, mode: "archived", category: data });
  } catch (err) {
    next(err);
  }
});

export default router;
