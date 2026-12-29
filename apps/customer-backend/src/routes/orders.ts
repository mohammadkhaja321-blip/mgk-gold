import { Router } from "express";
import { z } from "zod";
import { config } from "../config";
import { requireAuth } from "../middleware/auth";
import { createUserClient, createServiceClient } from "../lib/supabase";
import {
  expireOverdueReservations,
  isMissingReservationRpcError,
  releaseOrderReservation,
  restoreOrderInventory,
} from "../lib/inventory";

const router = Router();

router.get("/", requireAuth, async (req, res, next) => {
  try {
    try {
      await expireOverdueReservations(100);
    } catch {
      // Non-fatal: listing orders still succeeds even if cleanup RPC is unavailable
    }

    const supabase = createUserClient(req.accessToken!);
    const { data, error } = await supabase
      .from("orders")
      .select("*, items:order_items(*, product:products(slug, cloudinary_image))")
      .eq("user_id", req.user!.id)
      .order("created_at", { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const { data, error } = await supabase
      .from("orders")
      .select("*, items:order_items(*, product:products(slug, cloudinary_image))")
      .eq("id", req.params.id)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Order not found" });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        addressId: z.string().uuid(),
        paymentProvider: z.enum(["razorpay", "cod"]).default("cod"),
        notes: z.string().max(500).optional(),
        partnerSessionId: z.string().min(12).max(120).optional(),
        idempotencyKey: z.string().min(8).max(120).optional(),
      })
      .parse(req.body);

    const supabase = createUserClient(req.accessToken!);

    let { data: order, error } = await supabase.rpc("create_customer_order", {
      p_address_id: body.addressId,
      p_payment_provider: body.paymentProvider,
      p_notes: body.notes || null,
      p_partner_session_id: body.partnerSessionId || null,
      p_idempotency_key: body.idempotencyKey || null,
      p_reservation_minutes: config.reservationTtlMinutes,
    });

    // Backward compatibility if inventory_reservations.sql hasn't been applied yet
    if (error && isMissingReservationRpcError(error)) {
      const legacy = await supabase.rpc("create_customer_order", {
        p_address_id: body.addressId,
        p_payment_provider: body.paymentProvider,
        p_notes: body.notes || null,
        p_partner_session_id: body.partnerSessionId || null,
      });
      order = legacy.data;
      error = legacy.error;
    }

    if (error) {
      console.error("Could not create customer order:", error.message, {
        userId: req.user!.id,
        code: error.code,
      });
      if (error.code === "P0001" || error.code === "22023") {
        return res.status(409).json({ error: error.message });
      }
      if (error.code === "40P01" || error.code === "40001") {
        return res.status(409).json({
          error: "Another customer is checking out this item right now. Please try again.",
        });
      }
      return res.status(500).json({ error: "Order could not be created. Please try again." });
    }

    if (!order || typeof order !== "object" || !("id" in order)) {
      console.error("Order RPC returned an invalid response", { userId: req.user!.id });
      return res.status(500).json({ error: "Order could not be confirmed. Contact support before retrying." });
    }

    const orderRecord = order as {
      id: string;
      partner_id?: string | null;
      order_number: string;
    };

    if (orderRecord.partner_id) {
      const service = createServiceClient();
      const { data: settings, error: settingsError } = await service
        .from("partner_settings")
        .select("order_commission_amount")
        .eq("id", true)
        .maybeSingle();

      if (settingsError) {
        console.error("Could not load partner order reward settings:", settingsError.message, {
          orderId: orderRecord.id,
        });
      }

      const reward = Number(settings?.order_commission_amount || 0);
      if (reward > 0) {
        const { error: rewardError } = await service.from("partner_commission_ledger").upsert(
          {
            partner_id: orderRecord.partner_id,
            entry_type: "order_commission",
            amount: reward,
            description: "Partner referred order commission",
            source_key: `order:${orderRecord.id}`,
          },
          { onConflict: "source_key" }
        );
        if (rewardError) {
          console.error("Could not write partner order reward:", rewardError.message, {
            orderId: orderRecord.id,
            partnerId: orderRecord.partner_id,
          });
        }
      }
    }

    res.status(201).json(order);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

/** Customer-initiated cancellation of pending/unshipped order with atomic stock release */
router.post("/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const supabase = createUserClient(req.accessToken!);
    const { data: order, error } = await supabase
      .from("orders")
      .select("id, user_id, status, payment_status, payment_provider")
      .eq("id", req.params.id)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!order) return res.status(404).json({ error: "Order not found" });

    if (["shipped", "delivered", "cancelled", "returned"].includes(order.status)) {
      return res.status(409).json({
        error: `Order cannot be cancelled while status is "${order.status}".`,
      });
    }

    const service = createServiceClient();

    if (order.payment_status === "paid") {
      await restoreOrderInventory({
        orderId: order.id,
        reason: "customer_cancelled_paid_order",
        actorId: req.user!.id,
        restock: true,
      });
      await service
        .from("orders")
        .update({
          status: "cancelled",
          reconciliation_status: "REFUND_REQUIRED",
          failure_reason: "Cancelled by customer after payment",
          updated_at: new Date().toISOString(),
        })
        .eq("id", order.id);
    } else {
      await releaseOrderReservation({
        orderId: order.id,
        targetStatus: "RELEASED",
        reason: "customer_cancelled",
        actorId: req.user!.id,
        paymentStatus: order.payment_provider === "razorpay" ? "failed" : "pending",
        orderStatus: "cancelled",
      });
    }

    const { data: updated } = await supabase
      .from("orders")
      .select("*, items:order_items(*, product:products(slug, cloudinary_image))")
      .eq("id", order.id)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    res.json({ ok: true, order: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
