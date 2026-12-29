import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

function isMissingSchemaError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the function|does not exist|schema cache/i.test(error.message || "")
  );
}

function decorateStockRow<T extends { stock_quantity: number; reserved_stock?: number | null }>(
  row: T
) {
  const totalStock = Math.max(0, Number(row.stock_quantity ?? 0));
  const reservedStock = Math.max(0, Number(row.reserved_stock ?? 0));
  const availableStock = Math.max(0, totalStock - reservedStock);
  return {
    ...row,
    total_stock: totalStock,
    reserved_stock: reservedStock,
    available_stock: availableStock,
  };
}

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const lowOnly = req.query.low === "true";

    let { data, error } = await supabase
      .from("products")
      .select(
        "id, name, sku, stock_quantity, reserved_stock, low_stock_threshold, is_active, cloudinary_image, updated_at"
      )
      .order("stock_quantity", { ascending: true })
      .limit(lowOnly ? 500 : 200);

    // Fallback cleanly before inventory_reservations.sql is applied
    if (error && isMissingSchemaError(error)) {
      const legacy = await supabase
        .from("products")
        .select(
          "id, name, sku, stock_quantity, low_stock_threshold, is_active, cloudinary_image, updated_at"
        )
        .order("stock_quantity", { ascending: true })
        .limit(lowOnly ? 500 : 200);
      data = (legacy.data || []).map((r) => ({ ...r, reserved_stock: 0 }));
      error = legacy.error;
    }

    if (error) return res.status(500).json({ error: error.message });

    const enriched = (data || []).map(decorateStockRow);
    if (lowOnly) {
      const filtered = enriched.filter(
        (p) => p.is_active && p.available_stock <= (p.low_stock_threshold ?? 5)
      );
      return res.json({ data: filtered });
    }

    res.json({ data: enriched });
  } catch (err) {
    next(err);
  }
});

router.post("/adjust", requireAdmin, async (req, res, next) => {
  try {
    const body = z
      .object({
        productId: z.string().uuid(),
        changeQuantity: z.number().int(),
        reason: z.string().min(2).max(200),
        referenceId: z.string().optional(),
      })
      .parse(req.body);

    if (body.changeQuantity === 0) {
      return res.status(400).json({ error: "changeQuantity cannot be 0" });
    }

    const supabase = createServiceClient();

    // Atomic RPC path: locks row and refuses to drop total_stock below reserved_stock
    const { data: rpcResult, error: rpcError } = await supabase.rpc("adjust_product_stock", {
      p_product_id: body.productId,
      p_change_quantity: body.changeQuantity,
      p_reason: body.reason,
      p_reference_id: body.referenceId || null,
      p_actor_id: req.user!.id,
    });

    if (!rpcError && rpcResult) {
      const { data: product } = await supabase
        .from("products")
        .select("*")
        .eq("id", body.productId)
        .maybeSingle();
      return res.json({
        product: product ? decorateStockRow(product) : null,
        newStock: (rpcResult as { total_stock?: number }).total_stock,
        reservedStock: (rpcResult as { reserved_stock?: number }).reserved_stock,
        availableStock: (rpcResult as { available_stock?: number }).available_stock,
      });
    }

    if (rpcError && !isMissingSchemaError(rpcError)) {
      const status = rpcError.code === "P0001" || rpcError.code === "22023" ? 409 : 500;
      return res.status(status).json({ error: rpcError.message });
    }

    // Pre-migration fallback with optimistic conditional update
    const { data: product, error: fetchError } = await supabase
      .from("products")
      .select("id, stock_quantity")
      .eq("id", body.productId)
      .maybeSingle();

    if (fetchError) return res.status(500).json({ error: fetchError.message });
    if (!product) return res.status(404).json({ error: "Product not found" });

    const nextQty = product.stock_quantity + body.changeQuantity;
    if (nextQty < 0) {
      return res.status(400).json({
        error: `Insufficient stock. Current: ${product.stock_quantity}`,
      });
    }

    const { data: updated, error: updateError } = await supabase
      .from("products")
      .update({ stock_quantity: nextQty })
      .eq("id", body.productId)
      .eq("stock_quantity", product.stock_quantity)
      .select()
      .maybeSingle();

    if (updateError) return res.status(500).json({ error: updateError.message });
    if (!updated) {
      return res.status(409).json({
        error: "Stock changed concurrently. Please refresh and try again.",
      });
    }

    await supabase.from("inventory_log").insert({
      product_id: body.productId,
      change_quantity: body.changeQuantity,
      reason: body.reason,
      reference_id: body.referenceId || null,
      created_by: req.user!.id,
    });

    res.json({
      product: decorateStockRow({ ...updated, reserved_stock: 0 }),
      newStock: nextQty,
      reservedStock: 0,
      availableStock: nextQty,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

router.get("/log", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const productId = req.query.productId
      ? String(req.query.productId)
      : undefined;

    let query = supabase
      .from("inventory_log")
      .select("*, product:products(id, name, sku)")
      .order("created_at", { ascending: false })
      .limit(100);

    if (productId) query = query.eq("product_id", productId);

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

/** GET /api/inventory/reservations — monitor ACTIVE / CONFIRMED / RELEASED / EXPIRED reservations */
router.get("/reservations", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const status = req.query.status ? String(req.query.status).toUpperCase() : undefined;

    let query = supabase
      .from("inventory_reservations")
      .select(
        "id, order_id, user_id, product_id, sku, quantity, status, payment_provider, created_at, expires_at, confirmed_at, released_at, release_reason, product:products(name, sku), order:orders(order_number, status, payment_status, reconciliation_status)"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (status && ["ACTIVE", "CONFIRMED", "RELEASED", "EXPIRED"].includes(status)) {
      query = query.eq("status", status);
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingSchemaError(error)) {
        return res.json({ data: [], migrationRequired: true });
      }
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [], migrationRequired: false });
  } catch (err) {
    next(err);
  }
});

/** POST /api/inventory/reservations/expire — trigger immediate expiration sweep */
router.post("/reservations/expire", requireAdmin, async (_req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("expire_inventory_reservations", {
      p_limit: 500,
    });
    if (error) {
      if (isMissingSchemaError(error)) {
        return res.status(503).json({
          error: "Run database/migrations/inventory_reservations.sql in Supabase first.",
        });
      }
      return res.status(500).json({ error: error.message });
    }
    res.json({ ok: true, expired: typeof data === "number" ? data : 0 });
  } catch (err) {
    next(err);
  }
});

/** POST /api/inventory/reservations/:orderId/release — manually release active reservation */
router.post("/reservations/:orderId/release", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("release_order_reservation", {
      p_order_id: req.params.orderId,
      p_target_status: "RELEASED",
      p_reason: "admin_manual_release",
      p_actor_id: req.user!.id,
      p_payment_status: "failed",
      p_order_status: "cancelled",
    });
    if (error) {
      if (isMissingSchemaError(error)) {
        return res.status(503).json({
          error: "Run database/migrations/inventory_reservations.sql in Supabase first.",
        });
      }
      return res.status(500).json({ error: error.message });
    }
    res.json({ ok: true, result: data });
  } catch (err) {
    next(err);
  }
});

export default router;
