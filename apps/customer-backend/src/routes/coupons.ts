import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  checkCouponAttemptRateLimit,
  isMissingCouponSchemaError,
  listAvailableCouponsForCustomer,
  loadCustomerCartItems,
  loadPromotionSettings,
  toPaise,
  validateCouponForCustomer,
} from "../lib/coupons";

const router = Router();

/**
 * GET /api/coupons/available?paymentProvider=razorpay|cod
 * Returns eligible public coupons + authenticated customer's assigned coupons
 * with qualification flags and clear disqualification explanations.
 */
router.get("/available", requireAuth, async (req, res, next) => {
  try {
    const paymentProvider = req.query.paymentProvider === "razorpay" ? "razorpay" : "cod";
    const items = await loadCustomerCartItems(req.user!.id);
    const result = await listAvailableCouponsForCustomer({
      userId: req.user!.id,
      items,
      paymentProvider,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/coupons/validate
 * Authoritatively validates a coupon code against real DB cart items and customer history.
 * Never trusts client prices or discounts.
 */
router.post("/validate", requireAuth, async (req, res, next) => {
  try {
    const body = z
      .object({
        code: z.string().trim().min(1).max(64),
        paymentProvider: z.enum(["razorpay", "cod"]).default("cod"),
      })
      .parse(req.body);

    const settings = await loadPromotionSettings();
    const rateKey = `u:${req.user!.id}`;
    if (!checkCouponAttemptRateLimit(rateKey, settings.brute_force_max_attempts_per_min)) {
      return res.status(429).json({
        valid: false,
        error_code: "RATE_LIMITED",
        error: "Too many coupon attempts. Please wait a minute and try again.",
      });
    }

    const items = await loadCustomerCartItems(req.user!.id);
    const result = await validateCouponForCustomer({
      code: body.code,
      userId: req.user!.id,
      items,
      paymentProvider: body.paymentProvider,
      settings,
      trackFailure: true,
    });

    if (!result.valid) {
      return res.status(400).json({
        valid: false,
        error_code: result.error_code,
        error: result.message,
        missing_amount_paise: result.missing_amount_paise || 0,
      });
    }

    res.json({
      valid: true,
      code: result.applied_code,
      coupon: {
        id: result.coupon.id,
        code: result.coupon.code,
        name: result.coupon.name || result.coupon.code,
        description: result.coupon.description,
        discount_type: result.coupon.discount_type,
        discount_value: Number(result.coupon.discount_value),
        terms_text: result.coupon.terms_text,
        expires_at: result.assignment?.expires_at || result.coupon.expires_at,
      },
      pricing: result.pricing,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ valid: false, error: err.flatten() });
    }
    next(err);
  }
});

/**
 * GET /api/coupons/my
 * Customer Account → My Coupons / My Rewards tab.
 * Returns Available, Used, Expired, Revoked assignments, public redeemed history, and notifications.
 */
router.get("/my", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const [assignRes, redRes, notifRes, publicRes] = await Promise.all([
      service
        .from("coupon_assignments")
        .select(
          "id, assigned_code, assigned_reason, status, assigned_at, expires_at, redeemed_at, coupon:coupons(id, name, description, discount_type, discount_value, min_order_paise, min_order_amount, max_discount_paise, max_discount_amount, terms_text, expires_at)"
        )
        .eq("customer_id", req.user!.id)
        .order("assigned_at", { ascending: false }),
      service
        .from("coupon_redemptions")
        .select("id, applied_code, discount_amount_paise, shipping_discount_paise, status, redeemed_at, order_id")
        .eq("customer_id", req.user!.id)
        .order("redeemed_at", { ascending: false }),
      service
        .from("promotion_notifications")
        .select("id, title, message, template_key, is_read, created_at, coupon_id")
        .eq("customer_id", req.user!.id)
        .order("created_at", { ascending: false })
        .limit(30),
      service
        .from("coupons")
        .select("id, code, name, description, discount_type, discount_value, min_order_paise, min_order_amount, max_discount_paise, max_discount_amount, terms_text, expires_at")
        .eq("coupon_type", "public")
        .eq("is_active", true)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    if (assignRes.error && isMissingCouponSchemaError(assignRes.error)) {
      return res.json({
        available: [],
        used: [],
        expired: [],
        revoked: [],
        public_offers: [],
        notifications: [],
        schema_missing: true,
      });
    }

    const nowMs = Date.now();
    const available: unknown[] = [];
    const used: unknown[] = [];
    const expired: unknown[] = [];
    const revoked: unknown[] = [];

    for (const row of assignRes.data || []) {
      const rawCoupon = (row as unknown as { coupon?: Record<string, unknown> | Record<string, unknown>[] | null }).coupon;
      const c = Array.isArray(rawCoupon) ? rawCoupon[0] || null : rawCoupon || null;
      const effectiveExp = (row.expires_at || c?.expires_at || null) as string | null;
      const isExp = effectiveExp && Date.parse(effectiveExp) <= nowMs;
      const enriched = {
        id: row.id,
        code: row.assigned_code,
        name: (c?.name as string) || row.assigned_code,
        description: (c?.description as string) || row.assigned_reason || null,
        assigned_reason: row.assigned_reason,
        discount_type: c?.discount_type || "fixed",
        discount_value: Number(c?.discount_value || 0),
        min_order_paise: c?.min_order_paise ?? (c?.min_order_amount != null ? toPaise(c.min_order_amount as number) : null),
        max_discount_paise: c?.max_discount_paise ?? (c?.max_discount_amount != null ? toPaise(c.max_discount_amount as number) : null),
        terms_text: c?.terms_text || null,
        status: row.status === "available" && isExp ? "expired" : row.status,
        assigned_at: row.assigned_at,
        expires_at: effectiveExp,
        redeemed_at: row.redeemed_at,
      };
      if (enriched.status === "available" || enriched.status === "reserved") available.push(enriched);
      else if (enriched.status === "redeemed") used.push(enriched);
      else if (enriched.status === "revoked") revoked.push(enriched);
      else expired.push(enriched);
    }

    res.json({
      available,
      used,
      expired,
      revoked,
      redemptions: redRes.data || [],
      public_offers: (publicRes.data || []).map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name || c.code,
        description: c.description,
        discount_type: c.discount_type,
        discount_value: Number(c.discount_value),
        min_order_paise: c.min_order_paise ?? (c.min_order_amount != null ? toPaise(c.min_order_amount) : null),
        max_discount_paise: c.max_discount_paise ?? (c.max_discount_amount != null ? toPaise(c.max_discount_amount) : null),
        terms_text: c.terms_text,
        expires_at: c.expires_at,
      })),
      notifications: notifRes.data || [],
      schema_missing: false,
    });
  } catch (err) {
    next(err);
  }
});

/** POST /api/coupons/notifications/:id/read */
router.post("/notifications/:id/read", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { error } = await service
      .from("promotion_notifications")
      .update({ is_read: true })
      .eq("id", req.params.id)
      .eq("customer_id", req.user!.id);
    if (error && !isMissingCouponSchemaError(error)) {
      return res.status(500).json({ error: error.message });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
