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
import {
  confirmCouponRedemption,
  handleCouponOrderReversal,
  loadCustomerCartItems,
  loadPromotionSettings,
  reserveCouponForOrder,
  validateCouponForCustomer,
} from "../lib/coupons";
import { sanitizeOrderForCustomer } from "../lib/serializers";
import { fetchInternalShipping } from "./shipping";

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
    res.json({
      data: (data || []).map((row) => sanitizeOrderForCustomer(row as Record<string, unknown>)),
    });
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
    res.json(sanitizeOrderForCustomer(data as Record<string, unknown>));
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
        couponCode: z.string().trim().max(64).optional().nullable(),
      })
      .parse(req.body);

    const supabase = createUserClient(req.accessToken!);

    // Server-side Delhivery serviceability & COD guard (non-blocking if courier bridge isn't active yet)
    const { data: selectedAddress } = await supabase
      .from("addresses")
      .select("pincode")
      .eq("id", body.addressId)
      .eq("user_id", req.user!.id)
      .maybeSingle();
    if (selectedAddress?.pincode) {
      const svcCheck = await fetchInternalShipping<{
        serviceable: boolean;
        prepaid: boolean;
        cod: boolean;
        reason: string | null;
        source: string;
      }>(`/serviceability?pincode=${encodeURIComponent(selectedAddress.pincode)}`);
      if (svcCheck.ok && svcCheck.data.source !== "unconfigured") {
        if (!svcCheck.data.serviceable) {
          return res.status(409).json({
            error: svcCheck.data.reason || "Delivery is currently not available for this PIN code.",
          });
        }
        if (body.paymentProvider === "cod" && !svcCheck.data.cod) {
          return res.status(409).json({
            error: svcCheck.data.reason || "Cash on Delivery (COD) is not available for this PIN code. Please choose Razorpay online payment.",
          });
        }
        if (body.paymentProvider === "razorpay" && !svcCheck.data.prepaid) {
          return res.status(409).json({
            error: svcCheck.data.reason || "Prepaid delivery is not serviceable for this PIN code.",
          });
        }
      }
    }

    // Authoritative server-side coupon validation BEFORE creating order/reserving stock
    let validatedCoupon: Awaited<ReturnType<typeof validateCouponForCustomer>> | null = null;
    const requestedCouponCode = body.couponCode?.trim() || "";
    const promoSettings = requestedCouponCode ? await loadPromotionSettings() : null;

    if (requestedCouponCode) {
      const cartItems = await loadCustomerCartItems(req.user!.id);
      validatedCoupon = await validateCouponForCustomer({
        code: requestedCouponCode,
        userId: req.user!.id,
        items: cartItems,
        paymentProvider: body.paymentProvider,
        settings: promoSettings || undefined,
        trackFailure: true,
      });
      if (!validatedCoupon.valid) {
        return res.status(409).json({
          error: validatedCoupon.message,
          error_code: validatedCoupon.error_code,
        });
      }
    }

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
      payment_expires_at?: string | null;
      total?: number;
      subtotal?: number;
      discount?: number;
      shipping_fee?: number;
    };

    const service = createServiceClient();

    // Reserve coupon atomically & update authoritative order totals in integer paise
    if (validatedCoupon && validatedCoupon.valid) {
      const reserveRes = await reserveCouponForOrder({
        couponId: validatedCoupon.coupon.id,
        customerId: req.user!.id,
        orderId: orderRecord.id,
        appliedCode: validatedCoupon.applied_code,
        discountPaise: validatedCoupon.pricing.coupon_discount_paise,
        shippingDiscountPaise: validatedCoupon.pricing.shipping_discount_paise,
        assignmentId: validatedCoupon.assignment?.id || null,
        expiresAt:
          body.paymentProvider === "razorpay"
            ? orderRecord.payment_expires_at ||
              new Date(
                Date.now() +
                  (promoSettings?.default_reservation_minutes || config.reservationTtlMinutes) *
                    60_000
              ).toISOString()
            : null,
      });

      if (!reserveRes.ok) {
        // Never leave inventory reserved when coupon reservation fails
        await releaseOrderReservation({
          orderId: orderRecord.id,
          targetStatus: "RELEASED",
          reason: "coupon_reservation_failed",
          actorId: req.user!.id,
          paymentStatus: body.paymentProvider === "razorpay" ? "failed" : "pending",
          orderStatus: "cancelled",
        }).catch(() => null);
        return res.status(409).json({
          error: reserveRes.error || "Coupon could not be reserved. Please try again.",
        });
      }

      const p = validatedCoupon.pricing;
      const orderDiscountRupees = Number(((p.coupon_discount_paise + p.payment_offer_discount_paise) / 100).toFixed(2));
      const { error: patchErr } = await service
        .from("orders")
        .update({
          coupon_id: validatedCoupon.coupon.id,
          coupon_code: validatedCoupon.applied_code,
          coupon_discount_paise: p.coupon_discount_paise,
          payment_offer_discount_paise: p.payment_offer_discount_paise,
          shipping_discount_paise: p.shipping_discount_paise,
          discount: orderDiscountRupees,
          shipping_fee: p.shipping_fee,
          total: p.net_payable,
          discount_breakdown: {
            code: validatedCoupon.applied_code,
            coupon_name: validatedCoupon.coupon.name || validatedCoupon.coupon.code,
            coupon_discount_paise: p.coupon_discount_paise,
            shipping_discount_paise: p.shipping_discount_paise,
            payment_offer_discount_paise: p.payment_offer_discount_paise,
            payment_offer_stacked: p.payment_offer_stacked,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderRecord.id);

      if (patchErr) {
        console.error("Failed to persist coupon pricing on order:", patchErr.message, {
          orderId: orderRecord.id,
        });
      } else {
        orderRecord.discount = orderDiscountRupees;
        orderRecord.shipping_fee = p.shipping_fee;
        orderRecord.total = p.net_payable;
        (order as Record<string, unknown>).coupon_code = validatedCoupon.applied_code;
        (order as Record<string, unknown>).coupon_discount_paise = p.coupon_discount_paise;
        (order as Record<string, unknown>).shipping_discount_paise = p.shipping_discount_paise;
        (order as Record<string, unknown>).payment_offer_discount_paise = p.payment_offer_discount_paise;
      }

      if (
        body.paymentProvider === "cod" &&
        promoSettings?.cod_redemption_policy === "confirm_on_order"
      ) {
        await confirmCouponRedemption(orderRecord.id);
      }
    }

    if (orderRecord.partner_id) {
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
      await handleCouponOrderReversal(order.id, false, 0);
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
      await handleCouponOrderReversal(order.id, false, 0);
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
