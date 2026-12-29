import { Router } from "express";
import crypto from "crypto";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createUserClient, createServiceClient } from "../lib/supabase";
import { razorpay } from "../lib/razorpay";
import { config } from "../config";
import {
  confirmOrderReservation,
  releaseOrderReservation,
} from "../lib/inventory";
import {
  confirmCouponRedemption,
  releaseCouponReservation,
  triggerOrderCompletionAutomations,
} from "../lib/coupons";

const router = Router();

/* ── POST /api/payments/create-order ─────────────────── */

const createOrderSchema = z.object({
  orderId: z.string().uuid(),
});

router.post("/create-order", requireAuth, async (req, res, next) => {
  let createdNewOrderId: string | null = null;
  let ownsReservation = false;

  try {
    const { orderId } = createOrderSchema.parse(req.body);

    const supabase = createUserClient(req.accessToken!);
    const { data: order, error } = await supabase
      .from("orders")
      .select("id, order_number, total, status, payment_provider, payment_status, payment_id, payment_expires_at")
      .eq("id", orderId)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!order) return res.status(404).json({ error: "Order not found" });

    if (order.payment_provider !== "razorpay") {
      return res.status(400).json({ error: "Order is not set for Razorpay payment" });
    }
    if (order.payment_status === "paid") {
      return res.status(400).json({ error: "Order is already paid" });
    }
    if (order.status === "cancelled") {
      return res.status(409).json({ error: "Order was cancelled. Please create a new order." });
    }
    if (order.payment_expires_at && Date.parse(order.payment_expires_at) <= Date.now()) {
      await releaseOrderReservation({
        orderId: order.id,
        targetStatus: "EXPIRED",
        reason: "reservation_expired_before_payment_init",
        actorId: req.user!.id,
        paymentStatus: "failed",
        orderStatus: "cancelled",
      });
      await releaseCouponReservation(order.id, "EXPIRED", "reservation_expired_before_payment_init");
      return res.status(410).json({ error: "Payment reservation expired. Please create a new order." });
    }

    const amountPaise = Math.round(order.total * 100);
    if (amountPaise < 100) {
      return res.status(400).json({ error: "Order amount must be at least ₹1" });
    }

    let razorpayOrderId = order.payment_id;
    if (razorpayOrderId) {
      const existingRazorpayOrder = await razorpay.orders.fetch(razorpayOrderId);
      if (
        existingRazorpayOrder.amount !== amountPaise ||
        existingRazorpayOrder.currency !== "INR" ||
        existingRazorpayOrder.notes?.order_id !== order.id
      ) {
        console.error("Stored Razorpay order does not match the pending customer order", {
          orderId: order.id,
          razorpayOrderId,
        });
        return res.status(409).json({ error: "Stored payment order does not match. Contact support." });
      }
    } else {
      createdNewOrderId = order.id;
      ownsReservation = true;

      // Never hold DB locks while calling Razorpay API
      const razorpayOrder = await razorpay.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt: order.order_number,
        notes: {
          order_id: order.id,
          order_number: order.order_number,
        },
      });
      razorpayOrderId = razorpayOrder.id;
      ownsReservation = false;

      const service = createServiceClient();
      const { data: savedOrder, error: saveError } = await service
        .from("orders")
        .update({ payment_id: razorpayOrder.id })
        .eq("id", order.id)
        .eq("payment_status", "pending")
        .gt("payment_expires_at", new Date().toISOString())
        .is("payment_id", null)
        .select("id")
        .maybeSingle();

      if (saveError) return res.status(500).json({ error: saveError.message });
      if (!savedOrder) {
        const { data: latestOrder, error: latestError } = await service
          .from("orders")
          .select("payment_id, payment_status, payment_expires_at")
          .eq("id", order.id)
          .maybeSingle();
        if (latestError) return res.status(500).json({ error: latestError.message });
        if (
          !latestOrder ||
          latestOrder.payment_status !== "pending" ||
          (latestOrder.payment_expires_at && Date.parse(latestOrder.payment_expires_at) <= Date.now())
        ) {
          return res.status(409).json({ error: "Order reservation expired or is no longer available for payment" });
        }
        if (latestOrder.payment_id) {
          razorpayOrderId = latestOrder.payment_id;
        }
      }
    }

    res.json({
      razorpay_order_id: razorpayOrderId,
      amount: amountPaise,
      currency: "INR",
      key_id: config.razorpayKeyId,
      expires_at: order.payment_expires_at,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }

    // Release reservation immediately if Razorpay failed before a provider order could be created
    if (ownsReservation && createdNewOrderId) {
      await releaseOrderReservation({
        orderId: createdNewOrderId,
        targetStatus: "RELEASED",
        reason: "payment_gateway_init_failed",
        actorId: req.user?.id ?? null,
        paymentStatus: "failed",
        orderStatus: "cancelled",
      }).catch((releaseErr) => {
        console.error("Failed to release reservation after Razorpay init error:", releaseErr);
      });
      await releaseCouponReservation(createdNewOrderId, "RELEASED", "payment_gateway_init_failed").catch(() => null);
    }

    const rzpErr = err as { statusCode?: number; error?: { description?: string; code?: string } };
    if (rzpErr.statusCode && rzpErr.error) {
      console.error("Razorpay API error:", {
        statusCode: rzpErr.statusCode,
        description: rzpErr.error.description,
        code: rzpErr.error.code,
      });
      if (rzpErr.statusCode === 401) {
        return res.status(502).json({
          error: "Payment gateway authentication failed. Please contact support or try Cash on Delivery.",
        });
      }
      return res.status(502).json({
        error: rzpErr.error.description || "Payment gateway error. Please try again.",
      });
    }
    next(err);
  }
});

/* ── POST /api/payments/verify ───────────────────────── */

const verifySchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
  orderId: z.string().uuid(),
});

router.post("/verify", requireAuth, async (req, res, next) => {
  try {
    const body = verifySchema.parse(req.body);

    // HMAC-SHA256(order_id + "|" + payment_id, key_secret)
    const expectedSignature = crypto
      .createHmac("sha256", config.razorpayKeySecret)
      .update(`${body.razorpay_order_id}|${body.razorpay_payment_id}`)
      .digest("hex");

    const expected = Buffer.from(expectedSignature, "hex");
    const received = Buffer.from(body.razorpay_signature, "hex");
    if (
      expected.length !== received.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      return res.status(400).json({ error: "Payment verification failed — signature mismatch" });
    }

    const userClient = createUserClient(req.accessToken!);
    const { data: currentOrder, error: orderError } = await userClient
      .from("orders")
      .select("id, order_number, total, payment_id, payment_status, payment_expires_at")
      .eq("id", body.orderId)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    if (orderError) return res.status(500).json({ error: orderError.message });
    if (!currentOrder) return res.status(404).json({ error: "Order not found" });

    if (currentOrder.payment_status === "paid" && currentOrder.payment_id === body.razorpay_payment_id) {
      return res.json({ success: true, duplicate: true, order: currentOrder });
    }

    // Never trust frontend response alone: fetch payment from Razorpay BEFORE confirming DB
    const amountPaise = Math.round(Number(currentOrder.total) * 100);
    const payment = await razorpay.payments.fetch(body.razorpay_payment_id);
    if (
      payment.order_id !== body.razorpay_order_id ||
      payment.status !== "captured" ||
      payment.currency !== "INR" ||
      payment.amount !== amountPaise
    ) {
      return res.status(400).json({ error: "Payment is not captured for the expected order amount" });
    }

    const confirmation = await confirmOrderReservation({
      orderId: body.orderId,
      paymentId: body.razorpay_payment_id,
      expectedRazorpayOrderId: body.razorpay_order_id,
      amountPaise,
    });

    if (confirmation.outcome === "refund_required") {
      await releaseCouponReservation(body.orderId, "RELEASED", "stock_sold_out_refund_required");
      return res.status(409).json({
        error: confirmation.refundInitiated
          ? "Your reservation expired and this item sold out. A refund has been initiated automatically."
          : "Your reservation expired and this item sold out. Support has been alerted to issue a refund.",
        refundInitiated: Boolean(confirmation.refundInitiated),
      });
    }

    if (confirmation.outcome === "duplicate_payment_conflict") {
      return res.status(409).json({ error: "This order was already paid with a different transaction." });
    }

    await confirmCouponRedemption(body.orderId);
    triggerOrderCompletionAutomations(req.user!.id, body.orderId);

    const { data: updatedOrder } = await userClient
      .from("orders")
      .select("id, order_number, status, payment_status, payment_id, total")
      .eq("id", body.orderId)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    res.json({
      success: true,
      lateConfirmed: confirmation.outcome === "late_confirmed",
      order: updatedOrder || currentOrder,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

/* ── POST /api/payments/failed ───────────────────────── */
// Called when Razorpay reports payment.failed; releases reservation atomically.
router.post("/failed", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        orderId: z.string().uuid(),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);

    const userClient = createUserClient(req.accessToken!);
    const { data: order, error } = await userClient
      .from("orders")
      .select("id, payment_provider, payment_status")
      .eq("id", body.orderId)
      .eq("user_id", req.user!.id)
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.payment_provider !== "razorpay" || order.payment_status === "paid") {
      return res.json({ ok: true, skipped: true });
    }

    const release = await releaseOrderReservation({
      orderId: order.id,
      targetStatus: "RELEASED",
      reason: body.reason || "payment_failed",
      actorId: req.user!.id,
      paymentStatus: "failed",
      orderStatus: "cancelled",
    });
    await releaseCouponReservation(order.id, "RELEASED", body.reason || "payment_failed");

    res.json({ ok: true, release });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.flatten() });
    }
    next(err);
  }
});

export default router;
