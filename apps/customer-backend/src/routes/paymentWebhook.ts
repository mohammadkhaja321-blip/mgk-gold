import crypto from "crypto";
import { Router } from "express";
import { config } from "../config";
import { razorpay } from "../lib/razorpay";
import { createServiceClient } from "../lib/supabase";
import {
  confirmOrderReservation,
  isMissingReservationRpcError,
  releaseOrderReservation,
} from "../lib/inventory";
import {
  confirmCouponRedemption,
  handleCouponOrderReversal,
  releaseCouponReservation,
  triggerOrderCompletionAutomations,
} from "../lib/coupons";

const router = Router();

type RazorpayWebhookEvent = {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        error_description?: string;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        status?: string;
      };
    };
  };
};

async function recordWebhookEvent(params: {
  eventId: string;
  eventType: string;
  paymentId?: string | null;
  razorpayOrderId?: string | null;
  payload: unknown;
}): Promise<"inserted" | "duplicate" | "schema_missing"> {
  const service = createServiceClient();
  const { error } = await service.from("payment_webhook_events").insert({
    provider: "razorpay",
    event_id: params.eventId,
    event_type: params.eventType,
    razorpay_payment_id: params.paymentId ?? null,
    razorpay_order_id: params.razorpayOrderId ?? null,
    processing_status: "RECEIVED",
    payload: params.payload as Record<string, unknown>,
  });
  if (!error) return "inserted";
  if (error.code === "23505") return "duplicate";
  if (isMissingReservationRpcError(error)) return "schema_missing";
  throw error;
}

async function updateWebhookEvent(
  eventId: string,
  patch: {
    order_id?: string | null;
    processing_status: "PROCESSED" | "IGNORED" | "RECONCILIATION_REQUIRED" | "FAILED";
    error_message?: string | null;
  }
) {
  const service = createServiceClient();
  await service
    .from("payment_webhook_events")
    .update(patch)
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .then(() => undefined, () => undefined);
}

router.post("/", async (req, res) => {
  if (!config.razorpayWebhookSecret) {
    console.error("Razorpay webhook received but RAZORPAY_WEBHOOK_SECRET is not configured");
    return res.status(503).json({ error: "Payment webhook is not configured" });
  }

  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: "Expected raw webhook body" });
  }

  const signature = req.header("x-razorpay-signature");
  if (!signature || !/^[a-f\d]{64}$/i.test(signature)) {
    return res.status(400).json({ error: "Missing or invalid webhook signature" });
  }

  const expected = crypto
    .createHmac("sha256", config.razorpayWebhookSecret)
    .update(req.body)
    .digest();
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return res.status(400).json({ error: "Webhook signature verification failed" });
  }

  let event: RazorpayWebhookEvent;
  try {
    event = JSON.parse(req.body.toString("utf8")) as RazorpayWebhookEvent;
  } catch {
    return res.status(400).json({ error: "Webhook body is not valid JSON" });
  }

  const eventType = event.event || "unknown";
  const payment = event.payload?.payment?.entity;
  const refund = event.payload?.refund?.entity;
  const eventId =
    req.header("x-razorpay-event-id") ||
    `${eventType}:${payment?.id || refund?.id || ""}:${crypto
      .createHash("sha256")
      .update(req.body)
      .digest("hex")
      .slice(0, 16)}`;

  try {
    const recorded = await recordWebhookEvent({
      eventId,
      eventType,
      paymentId: payment?.id || refund?.payment_id || null,
      razorpayOrderId: payment?.order_id || null,
      payload: event,
    });
    if (recorded === "duplicate") {
      return res.status(200).json({ received: true, duplicate: true });
    }

    if (eventType === "payment.failed") {
      if (!payment?.order_id) {
        await updateWebhookEvent(eventId, { processing_status: "IGNORED" });
        return res.status(200).json({ received: true, ignored: true });
      }
      const razorpayOrder = await razorpay.orders.fetch(payment.order_id);
      const orderId = razorpayOrder.notes?.order_id;
      if (typeof orderId === "string") {
        await releaseOrderReservation({
          orderId,
          targetStatus: "RELEASED",
          reason: payment.error_description || "payment_failed_webhook",
          paymentStatus: "failed",
          orderStatus: "cancelled",
        });
        await releaseCouponReservation(orderId, "RELEASED", payment.error_description || "payment_failed_webhook");
        await updateWebhookEvent(eventId, {
          order_id: orderId,
          processing_status: "PROCESSED",
        });
      } else {
        await updateWebhookEvent(eventId, { processing_status: "IGNORED" });
      }
      return res.status(200).json({ received: true, processed: true });
    }

    if (eventType === "refund.processed") {
      const paymentId = refund?.payment_id;
      if (paymentId) {
        const service = createServiceClient();
        const { data: refundedOrder } = await service
          .from("orders")
          .update({
            payment_status: "refunded",
            reconciliation_status: "REFUNDED",
            updated_at: new Date().toISOString(),
          })
          .eq("payment_id", paymentId)
          .select("id, total")
          .maybeSingle();
        if (refundedOrder?.id) {
          await handleCouponOrderReversal(
            refundedOrder.id,
            true,
            Math.round(Number(refundedOrder.total || 0) * 100)
          );
        }
      }
      await updateWebhookEvent(eventId, { processing_status: "PROCESSED" });
      return res.status(200).json({ received: true, processed: true });
    }

    if (eventType !== "payment.captured") {
      await updateWebhookEvent(eventId, { processing_status: "IGNORED" });
      return res.status(200).json({ received: true, ignored: true });
    }

    if (
      !payment?.id ||
      !payment.order_id ||
      !Number.isInteger(payment.amount) ||
      payment.currency !== "INR" ||
      payment.status !== "captured"
    ) {
      await updateWebhookEvent(eventId, {
        processing_status: "FAILED",
        error_message: "Invalid captured payment payload",
      });
      return res.status(400).json({ error: "Invalid captured payment event" });
    }

    // Fetch Razorpay order outside any DB lock
    const razorpayOrder = await razorpay.orders.fetch(payment.order_id);
    const orderId = razorpayOrder.notes?.order_id;
    if (
      typeof orderId !== "string" ||
      razorpayOrder.amount !== payment.amount ||
      razorpayOrder.currency !== payment.currency
    ) {
      await updateWebhookEvent(eventId, {
        processing_status: "FAILED",
        error_message: "Payment does not match Razorpay order",
      });
      return res.status(400).json({ error: "Payment does not match the Razorpay order" });
    }

    const service = createServiceClient();
    const { data: order, error: loadError } = await service
      .from("orders")
      .select("id, user_id, total, payment_provider, payment_status, payment_id")
      .eq("id", orderId)
      .maybeSingle();

    if (loadError) {
      await updateWebhookEvent(eventId, {
        order_id: orderId,
        processing_status: "FAILED",
        error_message: loadError.message,
      });
      return res.status(500).json({ error: "Could not load matching order" });
    }
    if (!order) {
      await updateWebhookEvent(eventId, {
        processing_status: "IGNORED",
        error_message: "Unknown order_id",
      });
      return res.status(200).json({ received: true, processed: false });
    }

    if (
      order.payment_provider !== "razorpay" ||
      Math.round(Number(order.total) * 100) !== payment.amount
    ) {
      await updateWebhookEvent(eventId, {
        order_id: orderId,
        processing_status: "FAILED",
        error_message: "Amount/provider mismatch",
      });
      return res.status(400).json({ error: "Payment does not match the database order" });
    }

    const confirmation = await confirmOrderReservation({
      orderId,
      paymentId: payment.id,
      expectedRazorpayOrderId: payment.order_id,
      amountPaise: payment.amount,
    });

    if (confirmation.outcome === "already_confirmed") {
      await updateWebhookEvent(eventId, { order_id: orderId, processing_status: "PROCESSED" });
      return res.status(200).json({ received: true, duplicate: true });
    }

    if (
      confirmation.outcome === "refund_required" ||
      confirmation.outcome === "duplicate_payment_conflict"
    ) {
      if (confirmation.outcome === "refund_required") {
        await releaseCouponReservation(orderId, "RELEASED", "stock_sold_out_refund_required");
      }
      await updateWebhookEvent(eventId, {
        order_id: orderId,
        processing_status: "RECONCILIATION_REQUIRED",
        error_message: confirmation.reason || confirmation.outcome,
      });
      return res.status(200).json({
        received: true,
        processed: false,
        reconciliationRequired: true,
        refundInitiated: Boolean(confirmation.refundInitiated),
      });
    }

    await confirmCouponRedemption(orderId);
    if (order.user_id) {
      triggerOrderCompletionAutomations(order.user_id, orderId);
    }

    await updateWebhookEvent(eventId, { order_id: orderId, processing_status: "PROCESSED" });
    return res.status(200).json({
      received: true,
      processed: true,
      lateConfirmed: confirmation.outcome === "late_confirmed",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("Razorpay webhook processing failed:", message);
    await updateWebhookEvent(eventId, {
      processing_status: "FAILED",
      error_message: message,
    });
    return res.status(500).json({ error: "Webhook processing failed" });
  }
});

export default router;
