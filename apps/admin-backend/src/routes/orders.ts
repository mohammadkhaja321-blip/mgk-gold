import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
] as const;

const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"] as const;

function isMissingRpcError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function|does not exist/i.test(error.message || "")
  );
}

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const supabase = createServiceClient();
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const status = req.query.status ? String(req.query.status) : undefined;

    let query = supabase
      .from("orders")
      .select("*, items:order_items(*)", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (status) query = query.eq("status", status);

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
      .from("orders")
      .select("*, items:order_items(*)")
      .eq("id", req.params.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Order not found" });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id/status", requireAdmin, async (req, res, next) => {
  try {
    const body = z
      .object({
        status: z.enum(ORDER_STATUSES).optional(),
        payment_status: z.enum(PAYMENT_STATUSES).optional(),
        /** Explicit flag for returns: only restock if item passed inspection */
        restock: z.boolean().optional(),
      })
      .refine((v) => v.status || v.payment_status, {
        message: "Provide status and/or payment_status",
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const { data: existing, error: fetchError } = await supabase
      .from("orders")
      .select("id, status, payment_status, payment_id, payment_provider")
      .eq("id", req.params.id)
      .maybeSingle();

    if (fetchError) return res.status(500).json({ error: fetchError.message });
    if (!existing) return res.status(404).json({ error: "Order not found" });

    // Confirm reservation & permanently deduct stock when admin marks an order paid (e.g. COD collected)
    if (body.payment_status === "paid" && existing.payment_status !== "paid") {
      const { error: confirmErr } = await supabase.rpc("confirm_order_reservation", {
        p_order_id: existing.id,
        p_payment_id: existing.payment_id || `admin-paid-${existing.id.slice(0, 8)}`,
      });
      if (confirmErr && !isMissingRpcError(confirmErr)) {
        return res.status(500).json({ error: confirmErr.message });
      }
      const { error: cpnErr } = await supabase.rpc("confirm_coupon_redemption", {
        p_order_id: existing.id,
      });
      if (cpnErr && !isMissingRpcError(cpnErr)) {
        console.error("[admin/orders] confirm_coupon_redemption failed:", cpnErr.message);
      }
    }

    // Release or restore inventory on cancellation
    if (body.status === "cancelled" && existing.status !== "cancelled") {
      const { error: restoreErr } = await supabase.rpc("restore_confirmed_order_inventory", {
        p_order_id: existing.id,
        p_reason: "admin_cancelled_order",
        p_actor_id: req.user!.id,
        p_restock: true,
      });
      if (restoreErr && !isMissingRpcError(restoreErr)) {
        return res.status(500).json({ error: restoreErr.message });
      }
      const { error: revErr } = await supabase.rpc("handle_coupon_order_reversal", {
        p_order_id: existing.id,
        p_is_full_refund: false,
        p_refunded_paise: 0,
      });
      if (revErr && !isMissingRpcError(revErr)) {
        console.error("[admin/orders] handle_coupon_order_reversal failed:", revErr.message);
      }
    }

    // Handle full refund coupon reversal
    if (body.payment_status === "refunded" && existing.payment_status !== "refunded") {
      const { error: revErr } = await supabase.rpc("handle_coupon_order_reversal", {
        p_order_id: existing.id,
        p_is_full_refund: true,
        p_refunded_paise: 0,
      });
      if (revErr && !isMissingRpcError(revErr)) {
        console.error("[admin/orders] refund coupon reversal failed:", revErr.message);
      }
    }

    // For returns, NEVER auto-restock unless admin explicitly confirms condition (restock: true)
    if (body.status === "returned" && existing.status !== "returned") {
      const shouldRestock = body.restock === true;
      const { error: returnErr } = await supabase.rpc("restore_confirmed_order_inventory", {
        p_order_id: existing.id,
        p_reason: shouldRestock ? "order_returned_restocked" : "order_returned_damaged_no_restock",
        p_actor_id: req.user!.id,
        p_restock: shouldRestock,
      });
      if (returnErr && !isMissingRpcError(returnErr)) {
        return res.status(500).json({ error: returnErr.message });
      }
    }

    const updatePayload: Record<string, string> = {};
    if (body.status) updatePayload.status = body.status;
    if (body.payment_status) updatePayload.payment_status = body.payment_status;

    const { data, error } = await supabase
      .from("orders")
      .update(updatePayload)
      .eq("id", req.params.id)
      .select("*, items:order_items(*)")
      .maybeSingle();

    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Order not found" });

    if (body.payment_status === "paid") {
      await supabase.rpc("create_partner_commission_for_order", { p_order_id: req.params.id });
    }
    if (body.status || body.payment_status) {
      await supabase.rpc("sync_partner_commission_for_order", { p_order_id: req.params.id });
    }
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

export default router;
