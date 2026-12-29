import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { createServiceClient, createUserClient } from "../lib/supabase";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { isMissingCommissionSchemaError, resolveProductCommission } from "../lib/commissions";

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

    const [{ count: visits }, { count: orders }, { count: sales }, { data: allPartnerOrders }, { data: settings }, { data: commissions }, { data: commissionItems }, { data: ledger }, { data: withdrawals }, { data: paymentDetails }, { data: notifications }] = await Promise.all([
      service.from("partner_referrals").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
      service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id),
      service.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partner.id).eq("status", "delivered").eq("payment_status", "paid"),
      service.from("orders").select("id, order_number, status, payment_status, subtotal, discount, total, created_at, items:order_items(product_name_snapshot, quantity, total_price)").eq("partner_id", partner.id).order("created_at", { ascending: false }).limit(200),
      service.from("partner_settings").select("default_commission_rate, sales_commission_type, sales_fixed_commission_amount, visit_commission_amount, order_commission_amount, minimum_withdrawal, attribution_window_days").eq("id", true).maybeSingle(),
      service.from("partner_commissions").select("id, status, commission_amount, eligible_amount, commission_rate, order_id, created_at, approved_at, available_at, reversed_at").eq("partner_id", partner.id).order("created_at", { ascending: false }),
      service.from("partner_commission_items").select("id, commission_id, order_id, order_item_id, product_id, quantity, gross_line_paise, discount_share_paise, eligible_line_paise, commission_source, commission_rate, commission_amount_paise, status, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }).limit(300),
      service.from("partner_commission_ledger").select("id, entry_type, amount, description, source_key, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }),
      service.from("partner_withdrawals").select("*").eq("partner_id", partner.id).order("requested_at", { ascending: false }),
      service.from("partner_payment_details").select("id, account_holder_name, ifsc, upi_id, verification_status, bank_account_number").eq("partner_id", partner.id).maybeSingle(),
      service.from("partner_notifications").select("id, transaction_id, event_type, title, message, is_read, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false }).limit(30),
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
    const { data: refreshedLedger } = await service.from("partner_commission_ledger").select("id, entry_type, amount, description, source_key, created_at").eq("partner_id", partner.id).order("created_at", { ascending: false });

    const toP = (n: unknown) => Math.round((Number(n) || 0) * 100);
    const commRows = commissions || [];
    const wRows = withdrawals || [];
    const ordRows = allPartnerOrders || [];
    const effectiveLedger = refreshedLedger || ledger || [];

    const pendingPaise = commRows.filter((c) => c.status === "pending").reduce((s, c) => s + toP(c.commission_amount), 0);
    const approvedPaise = commRows.filter((c) => c.status === "approved").reduce((s, c) => s + toP(c.commission_amount), 0);
    const salesEarningsPaise = commRows.filter((c) => ["available", "paid"].includes(c.status)).reduce((s, c) => s + toP(c.commission_amount), 0);
    const reversedPaise = commRows.filter((c) => ["reversed", "refunded", "cancelled"].includes(c.status)).reduce((s, c) => s + toP(c.commission_amount), 0);
    const availablePaise = effectiveLedger.reduce((s, entry) => s + toP(entry.amount), 0);
    const visitEarningsPaise = effectiveLedger.filter((entry) => entry.entry_type === "visit_commission").reduce((s, entry) => s + toP(entry.amount), 0);
    const orderEarningsPaise = effectiveLedger.filter((entry) => entry.entry_type === "order_commission").reduce((s, entry) => s + toP(entry.amount), 0);

    const withdrawalRequestedPaise = wRows.filter((w) => ["pending", "under_review"].includes(w.status)).reduce((s, w) => s + toP(w.request_amount), 0);
    const withdrawalProcessingPaise = wRows.filter((w) => ["accepted", "processing"].includes(w.status)).reduce((s, w) => s + toP(w.request_amount), 0);
    const totalPaidPaise = wRows.filter((w) => w.status === "credited").reduce((s, w) => s + toP(w.request_amount), 0);
    const totalRejectedPaise = wRows.filter((w) => w.status === "rejected").reduce((s, w) => s + toP(w.request_amount), 0);
    const totalCommissionEarnedPaise = salesEarningsPaise + visitEarningsPaise + orderEarningsPaise + pendingPaise + approvedPaise;

    const salesAmountPaise = ordRows
      .filter((o) => o.status === "delivered" && o.payment_status === "paid")
      .reduce((sum, o) => sum + Math.max(0, toP(o.subtotal) - toP(o.discount)), 0);

    // Hydrate itemized commission snapshots with order number, date, and product name
    const orderMap = new Map(ordRows.map((o) => [o.id, o]));
    const itemProdIds = Array.from(new Set((commissionItems || []).map((ci) => ci.product_id).filter(Boolean) as string[]));
    const prodNameMap = new Map<string, string>();
    if (itemProdIds.length) {
      const { data: prods } = await service.from("products").select("id, name").in("id", itemProdIds);
      for (const pr of prods || []) prodNameMap.set(pr.id, pr.name);
    }

    const enrichedCommissionItems = (commissionItems || []).map((ci) => {
      const ord = orderMap.get(ci.order_id);
      return {
        ...ci,
        order_number: ord?.order_number || ci.order_id.slice(0, 8),
        order_status: ord?.status || null,
        payment_status: ord?.payment_status || null,
        order_date: ord?.created_at || ci.created_at,
        product_name: ci.product_id ? prodNameMap.get(ci.product_id) || "Product" : "Product",
      };
    });

    const commByOrderMap = new Map(commRows.map((c) => [c.order_id, c]));
    const salesHistory = ordRows.map((o) => {
      const comm = commByOrderMap.get(o.id);
      const itemsList = (o.items || []) as Array<{ product_name_snapshot: string; quantity: number; total_price: number }>;
      return {
        id: o.id,
        order_number: o.order_number,
        order_date: o.created_at,
        order_status: o.status,
        payment_status: o.payment_status,
        order_amount: Number(o.total || 0),
        eligible_amount: Math.max(0, Number(o.subtotal || 0) - Number(o.discount || 0)),
        products_summary: itemsList.map((i) => `${i.product_name_snapshot} ×${i.quantity}`).join(", ") || "—",
        total_quantity: itemsList.reduce((s, i) => s + Number(i.quantity || 0), 0),
        commission_amount: comm ? Number(comm.commission_amount) : 0,
        commission_status: comm ? comm.status : o.status === "cancelled" ? "cancelled" : o.payment_status === "paid" ? "pending" : "awaiting_payment",
        attribution_status: "attributed",
      };
    });

    res.json({
      application,
      partner,
      settings,
      stats: {
        visits: visits || 0,
        orders: orders || 0,
        sales: sales || 0,
        salesAmount: salesAmountPaise / 100,
        totalCommissionEarned: totalCommissionEarnedPaise / 100,
        pendingCommission: pendingPaise / 100,
        approvedCommission: approvedPaise / 100,
        availableCommission: availablePaise / 100,
        withdrawalRequested: withdrawalRequestedPaise / 100,
        withdrawalProcessing: withdrawalProcessingPaise / 100,
        totalPaid: totalPaidPaise / 100,
        totalRejected: totalRejectedPaise / 100,
        totalReversed: reversedPaise / 100,
        totalEarned: (salesEarningsPaise + visitEarningsPaise + orderEarningsPaise) / 100,
        visitEarnings: visitEarningsPaise / 100,
        orderEarnings: orderEarningsPaise / 100,
        salesEarnings: salesEarningsPaise / 100,
        conversionRate: visits ? ((orders || 0) / visits) * 100 : 0,
      },
      ledger: effectiveLedger,
      commissions: commRows.map((c) => {
        const ord = orderMap.get(c.order_id);
        return {
          ...c,
          order_number: ord?.order_number || c.order_id.slice(0, 8),
          payment_status: ord?.payment_status || null,
          order_status: ord?.status || null,
        };
      }),
      commissionItems: enrichedCommissionItems,
      salesHistory,
      withdrawals: wRows,
      notifications: notifications || [],
      paymentDetails: paymentDetails
        ? {
            ...paymentDetails,
            bank_account_number: paymentDetails.bank_account_number ? `••••${paymentDetails.bank_account_number.slice(-4)}` : null,
            ifsc: paymentDetails.ifsc ? `${paymentDetails.ifsc.slice(0, 4)}${"•".repeat(Math.max(0, paymentDetails.ifsc.length - 4))}` : null,
          }
        : null,
    });
  } catch (err) { next(err); }
});

/**
 * GET /api/partners/commission-rates?search=...
 * Transparent product-level commission disclosure for authenticated approved partners.
 * Never exposes internal admin notes or sensitive financial configuration.
 */
router.get("/commission-rates", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: partner } = await service
      .from("partners")
      .select("id, referral_code, status")
      .eq("user_id", req.user!.id)
      .eq("status", "approved")
      .maybeSingle();

    if (!partner) {
      return res.status(403).json({ error: "Approved partner account required" });
    }

    const search = req.query.search ? String(req.query.search).replace(/[%_,]/g, "").trim() : "";

    const [settingsRes, productsRes] = await Promise.all([
      service
        .from("partner_settings")
        .select("default_commission_rate, sales_commission_type, sales_fixed_commission_amount, attribution_window_days")
        .eq("id", true)
        .maybeSingle(),
      (() => {
        let q = service
          .from("products")
          .select("id, name, slug, price, cloudinary_image, partner_commission_type, partner_commission_percentage, partner_commission_updated_at")
          .eq("is_active", true)
          .order("name", { ascending: true })
          .limit(200);
        if (search) q = q.ilike("name", `%${search}%`);
        return q;
      })(),
    ]);

    let productRows: Array<Record<string, unknown>> = [];
    let schemaMissing = false;

    if (productsRes.error && isMissingCommissionSchemaError(productsRes.error)) {
      schemaMissing = true;
      let fallbackQ = service
        .from("products")
        .select("id, name, slug, price, cloudinary_image")
        .eq("is_active", true)
        .order("name", { ascending: true })
        .limit(200);
      if (search) fallbackQ = fallbackQ.ilike("name", `%${search}%`);
      const fb = await fallbackQ;
      productRows = (fb.data || []) as Array<Record<string, unknown>>;
    } else if (productsRes.error) {
      return res.status(500).json({ error: productsRes.error.message });
    } else {
      productRows = (productsRes.data || []) as Array<Record<string, unknown>>;
    }

    const globalRate = Number(settingsRes.data?.default_commission_rate ?? 10);
    const salesMode = (settingsRes.data?.sales_commission_type as "percentage" | "fixed") || "percentage";
    const fixedAmt = Number(settingsRes.data?.sales_fixed_commission_amount ?? 0);

    const items = productRows.map((p) => {
      const resolved = resolveProductCommission({
        unitPriceRupees: Number(p.price ?? 0),
        quantity: 1,
        productCommissionType: (p.partner_commission_type as string | null) ?? "default",
        productCommissionPercentage: (p.partner_commission_percentage as number | string | null) ?? null,
        globalDefaultRate: globalRate,
        salesCommissionType: salesMode,
        fixedCommissionRupees: fixedAmt,
      });
      return {
        id: String(p.id),
        name: String(p.name),
        slug: String(p.slug),
        price: Number(p.price ?? 0),
        image_url: (p.cloudinary_image as string | null) || null,
        commission_source: resolved.source,
        commission_label: resolved.label,
        effective_commission_rate: resolved.rate,
        estimated_earning_paise: resolved.commission_paise,
        estimated_earning: resolved.commission_rupees,
        updated_at: (p.partner_commission_updated_at as string | null) || null,
      };
    });

    res.json({
      schema_missing: schemaMissing,
      default_commission_rate: globalRate,
      sales_commission_type: salesMode,
      sales_fixed_commission_amount: fixedAmt,
      attribution_window_days: Number(settingsRes.data?.attribution_window_days ?? 30),
      policy:
        salesMode === "fixed"
          ? "Fixed commission is credited once per delivered and paid referred order."
          : "Commission is calculated per product on the eligible line subtotal after order discounts (excluding shipping and taxes). Products with Special Product Commission override the standard partner rate. Historical completed orders retain their original rate snapshot.",
      products: items,
    });
  } catch (err) {
    next(err);
  }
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

router.post("/notifications/:id/read", requireAuth, async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: partner } = await service.from("partners").select("id").eq("user_id", req.user!.id).maybeSingle();
    if (!partner) return res.status(403).json({ error: "Partner account required" });
    await service.from("partner_notifications").update({ is_read: true }).eq("id", req.params.id).eq("partner_id", partner.id);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.post("/withdrawals", requireAuth, async (req, res, next) => {
  try {
    const { amount } = z.object({ amount: z.number().positive() }).parse(req.body);
    const { data: withdrawalId, error } = await createUserClient(req.accessToken!).rpc("request_partner_withdrawal", { p_amount: amount });
    if (error) return res.status(400).json({ error: error.message });

    // Return the actual saved DB record so frontend never fabricates state
    const service = createServiceClient();
    const { data: saved } = await service
      .from("partner_withdrawals")
      .select("*")
      .eq("id", String(withdrawalId))
      .maybeSingle();

    res.status(201).json({ id: withdrawalId, withdrawal: saved || { id: withdrawalId, request_amount: amount, status: "pending" } });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: "Enter a valid positive withdrawal amount." });
    next(err);
  }
});

router.post("/withdrawals/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const { error } = await createUserClient(req.accessToken!).rpc("cancel_partner_withdrawal", { p_withdrawal_id: req.params.id });
    if (error) return res.status(400).json({ error: error.message });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

export default router;