import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { createServiceClient, createUserClient } from "../lib/supabase";
import { optionalAuth, requireAuth } from "../middleware/auth";

const router = Router();

const PLACEHOLDER_EMPTY_VALUES = new Set(["na", "n/a", "none", "nil", "null", "-"]);

function normalizeOptionalUrl(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || PLACEHOLDER_EMPTY_VALUES.has(trimmed.toLowerCase())) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (!/\s/.test(trimmed) && /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

const optionalUrlSchema = z.preprocess(
  normalizeOptionalUrl,
  z
    .string()
    .max(500)
    .refine(
      (val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "Enter a valid URL (e.g. https://instagram.com/yourname)" }
    )
    .optional()
);

const applicationSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  phone: z.string().trim().min(10).max(20),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  location_area: z.string().trim().max(120).optional(),
  marketing_interest: z.string().trim().max(500).optional(),
  interested_categories: z.string().trim().max(500).optional(),
  promotion_channels: z.array(z.string().max(40)).max(12),
  social_profile_url: optionalUrlSchema,
  website_url: optionalUrlSchema,
  audience_reach: z.string().trim().max(80).optional(),
  marketing_description: z.string().trim().max(2000).optional(),
  additional_comments: z.string().trim().max(1000).optional(),
  terms_accepted: z.literal(true),
});

function safePartnerCode() {
  return `MGK-P-${randomBytes(5).toString("hex").toUpperCase()}`;
}

function safeReferralCode() {
  return `MGK${randomBytes(6).toString("base64url").replace(/[-_]/g, "X").toUpperCase().slice(0, 10)}`;
}

router.post("/track", optionalAuth, async (req, res, next) => {
  try {
    const body = z.object({
      referralCode: z.string().min(6).max(32),
      sessionId: z.string().min(12).max(120),
      landingPage: z.string().max(500),
      deviceType: z.string().max(30).optional(),
    }).parse(req.body);
    const service = createServiceClient();
    const { data: partner } = await service
      .from("partners")
      .select("id, referral_code, status")
      .eq("referral_code", body.referralCode)
      .eq("status", "approved")
      .maybeSingle();
    if (!partner) return res.json({ tracked: false });

    const { data: settings } = await service
      .from("partner_settings")
      .select("attribution_window_days, visit_commission_amount")
      .eq("id", true)
      .maybeSingle();
    const expires = new Date(Date.now() + (settings?.attribution_window_days || 30) * 86400000).toISOString();
    const { data: existingReferral } = await service
      .from("partner_referrals")
      .select("id")
      .eq("partner_id", partner.id)
      .eq("session_id", body.sessionId)
      .maybeSingle();
    const { data: referral, error } = await service
      .from("partner_referrals")
      .upsert({
        partner_id: partner.id,
        session_id: body.sessionId,
        customer_id: req.user?.id || null,
        referral_code: partner.referral_code,
        landing_page: body.landingPage,
        expires_at: expires,
        last_activity_at: new Date().toISOString(),
        device_type: body.deviceType || null,
      }, { onConflict: "partner_id,session_id" })
      .select("id")
      .single();
    if (error) return res.status(500).json({ error: error.message });

    if (!existingReferral && Number(settings?.visit_commission_amount || 0) > 0) {
      const { error: rewardError } = await service.from("partner_commission_ledger").upsert({
        partner_id: partner.id,
        entry_type: "visit_commission",
        amount: Number(settings?.visit_commission_amount),
        description: "Partner referral visit commission",
        source_key: `visit:${referral.id}`,
      }, { onConflict: "source_key" });
      if (rewardError) {
        console.error("Visit commission ledger error:", rewardError.message);
        return res.status(500).json({ error: "Referral was recorded, but visit commission could not be added. Run the latest database migration." });
      }
    }

    await service.from("partner_attributions").update({ is_active: false }).eq("session_id", body.sessionId).eq("is_active", true);
    await service.from("partner_attributions").insert({
      partner_id: partner.id,
      referral_id: referral.id,
      customer_id: req.user?.id || null,
      session_id: body.sessionId,
      expires_at: expires,
    });
    res.json({ tracked: true, expiresAt: expires });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: application } = await service.from("partner_applications").select("*").eq("user_id", req.user!.id).maybeSingle();
    const { data: partner } = await service.from("partners").select("id, partner_code, referral_code, status, commission_rate, approved_at").eq("user_id", req.user!.id).maybeSingle();
    if (!partner) return res.json({ application, partner: null });

    const [{ count: visits }, { count: orders }, { count: sales }, { data: salesOrders }, { data: settings }, { data: commissions }, { data: ledger }, { data: withdrawals }, { data: paymentDetails }] = await Promise.all([
      service.from("partner_referrals").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
      service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
      service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id).eq("status", "delivered").eq("payment_status", "paid"),
      service.from("orders").select("subtotal, discount").eq("partner_id", partner.id).eq("status", "delivered").eq("payment_status", "paid"),
      service.from("partner_settings").select("default_commission_rate, sales_commission_type, sales_fixed_commission_amount, visit_commission_amount, order_commission_amount, attribution_window_days").eq("id", true).maybeSingle(),
      service.from("partner_commissions").select("status, commission_amount, eligible_amount, commission_rate, order_id, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }),
      service.from("partner_commission_ledger").select("entry_type, amount, description, source_key, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }),
      service.from("partner_withdrawals").select("id, request_amount, status, admin_comment, requested_at, processed_at, transaction_reference").eq("partner_id", partner.id).order("requested_at", { ascending: false }),
      service.from("partner_payment_details").select("id, account_holder_name, ifsc, upi_id, verification_status, bank_account_number").eq("partner_id", partner.id).maybeSingle(),
    ]);
    const [{ data: referralRows }, { data: orderRows }] = await Promise.all([
      service.from("partner_referrals").select("id").eq("partner_id", partner.id),
      service.from("orders").select("id").eq("partner_id", partner.id),
    ]);
    if (Number(settings?.visit_commission_amount || 0) > 0) {
      await Promise.all((referralRows || []).map((referral) => service.from("partner_commission_ledger").upsert({ partner_id: partner.id, entry_type: "visit_commission", amount: Number(settings!.visit_commission_amount), description: "Partner referral visit commission", source_key: `visit:${referral.id}` }, { onConflict: "source_key" })));
    }
    if (Number(settings?.order_commission_amount || 0) > 0) {
      await Promise.all((orderRows || []).map((order) => service.from("partner_commission_ledger").upsert({ partner_id: partner.id, entry_type: "order_commission", amount: Number(settings!.order_commission_amount), description: "Partner referred order commission", source_key: `order:${order.id}` }, { onConflict: "source_key" })));
    }
    const { data: refreshedLedger } = await service.from("partner_commission_ledger").select("entry_type, amount, description, source_key, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false });
    const pending = (commissions || []).filter((c) => ["pending", "approved"].includes(c.status)).reduce((s, c) => s + Number(c.commission_amount), 0);
    const earned = (commissions || []).filter((c) => ["available", "paid"].includes(c.status)).reduce((s, c) => s + Number(c.commission_amount), 0);
    const effectiveLedger = refreshedLedger || ledger || [];
    const available = effectiveLedger.reduce((s, entry) => s + Number(entry.amount), 0);
    const visitEarnings = effectiveLedger.filter((entry) => entry.entry_type === "visit_commission").reduce((s, entry) => s + Number(entry.amount), 0);
    const orderEarnings = effectiveLedger.filter((entry) => entry.entry_type === "order_commission").reduce((s, entry) => s + Number(entry.amount), 0);
    const salesEarnings = (commissions || []).filter((c) => ["available", "paid"].includes(c.status)).reduce((s, c) => s + Number(c.commission_amount), 0);
    const salesAmount = (salesOrders || []).reduce((sum, order) => sum + Math.max(0, Number(order.subtotal) - Number(order.discount || 0)), 0);
    res.json({ application, partner, settings, stats: { visits: visits || 0, orders: orders || 0, sales: sales || 0, salesAmount, pendingCommission: pending, availableCommission: available, totalEarned: earned, visitEarnings, orderEarnings, salesEarnings, conversionRate: visits ? ((orders || 0) / visits) * 100 : 0 }, ledger: effectiveLedger, commissions: commissions || [], withdrawals: withdrawals || [], paymentDetails: paymentDetails ? { ...paymentDetails, bank_account_number: paymentDetails.bank_account_number ? `••••${paymentDetails.bank_account_number.slice(-4)}` : null, ifsc: paymentDetails.ifsc ? `${paymentDetails.ifsc.slice(0, 4)}${"•".repeat(Math.max(0, paymentDetails.ifsc.length - 4))}` : null } : null });
  } catch (err) { next(err); }
});

router.post("/application", requireAuth, async (req, res, next) => {
  try {
    const body = applicationSchema.parse(req.body);
    const service = createServiceClient();
    const { data, error } = await service.from("partner_applications").upsert({ ...body, user_id: req.user!.id, status: "pending", admin_comment: null, reviewed_at: null }, { onConflict: "user_id" }).select().single();
    if (error) return res.status(400).json({ error: error.message });
    res.status(201).json(data);
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

router.put("/payment-details", requireAuth, async (req, res, next) => {
  try {
    const body = z.object({ account_holder_name: z.string().min(2).max(120), bank_account_number: z.string().min(6).max(40).optional(), ifsc: z.string().max(20).optional(), upi_id: z.string().max(120).optional() }).refine((v) => v.bank_account_number || v.upi_id, "Bank account or UPI is required").parse(req.body);
    const service = createServiceClient();
    const { data: partner } = await service.from("partners").select("id").eq("user_id", req.user!.id).eq("status", "approved").maybeSingle();
    if (!partner) return res.status(403).json({ error: "Approved partner account required" });
    const { data, error } = await service.from("partner_payment_details").upsert({ ...body, partner_id: partner.id }, { onConflict: "partner_id" }).select("id, account_holder_name, ifsc, upi_id, verification_status").single();
    if (error) return res.status(400).json({ error: error.message });
    res.json(data);
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

router.post("/withdrawals", requireAuth, async (req, res, next) => {
  try {
    const { amount } = z.object({ amount: z.number().positive() }).parse(req.body);
    const service = createServiceClient();
    const { data, error } = await createUserClient(req.accessToken!).rpc("request_partner_withdrawal", { p_amount: amount });
    if (error) return res.status(400).json({ error: error.message });
    res.status(201).json({ id: data });
  } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() }); next(err); }
});

router.post("/withdrawals/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const { error } = await createUserClient(req.accessToken!).rpc("cancel_partner_withdrawal", { p_withdrawal_id: req.params.id });
    if (error) return res.status(400).json({ error: error.message });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

export default router;