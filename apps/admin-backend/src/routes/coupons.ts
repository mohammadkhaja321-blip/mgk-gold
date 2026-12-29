import crypto from "crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";

const router = Router();

const COUPON_TYPES = ["public", "private", "customer_specific", "auto_assigned"] as const;
const DISCOUNT_TYPES = [
  "percentage",
  "fixed",
  "free_shipping",
  "product_discount",
  "category_discount",
] as const;
const CALC_BASES = ["eligible_subtotal", "cart_subtotal", "shipping"] as const;
const COUPON_STATUSES = [
  "draft",
  "scheduled",
  "active",
  "paused",
  "expired",
  "disabled",
  "archived",
] as const;
const CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "active",
  "paused",
  "completed",
  "cancelled",
  "archived",
] as const;
const TRIGGER_EVENTS = [
  "new_customer",
  "order_completed",
  "spending_milestone",
  "inactive_customer",
  "birthday",
  "loyalty_milestone",
  "cart_threshold",
] as const;

const ruleConditionSchema = z.object({
  field: z.string().min(1).max(60),
  op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "in", "not_in", "contains"]),
  value: z.unknown(),
});

const ruleSetSchema = z.object({
  operator: z.enum(["AND", "OR"]).default("AND"),
  conditions: z.array(ruleConditionSchema).default([]),
});

const couponPayloadSchema = z.object({
  campaign_id: z.string().uuid().nullable().optional(),
  code: z.string().trim().max(64).optional(),
  auto_generate_code: z.boolean().optional(),
  code_prefix: z.string().trim().max(12).optional(),
  name: z.string().trim().min(2).max(160),
  description: z.string().max(1000).nullable().optional(),
  internal_campaign_name: z.string().max(160).nullable().optional(),
  admin_notes: z.string().max(2000).nullable().optional(),
  banner_url: z.string().url().nullable().optional().or(z.literal("")),
  terms_text: z.string().max(2000).nullable().optional(),
  coupon_type: z.enum(COUPON_TYPES).default("public"),
  case_sensitive: z.boolean().default(false),
  discount_type: z.enum(DISCOUNT_TYPES),
  discount_value: z.number().min(0).max(1_000_000),
  calculation_base: z.enum(CALC_BASES).default("eligible_subtotal"),
  max_discount_rupees: z.number().min(0).nullable().optional(),
  min_order_rupees: z.number().min(0).nullable().optional(),
  min_item_quantity: z.number().int().min(0).default(0),
  usage_limit: z.number().int().min(1).nullable().optional(),
  per_customer_usage_limit: z.number().int().min(1).nullable().optional(),
  max_budget_rupees: z.number().min(0).nullable().optional(),
  starts_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  timezone: z.string().default("Asia/Kolkata"),
  eligibility_rules: ruleSetSchema.optional(),
  product_restrictions: z
    .object({
      mode: z.enum(["all", "include", "exclude"]).default("all"),
      include_ids: z.array(z.string().uuid()).default([]),
      exclude_ids: z.array(z.string().uuid()).default([]),
      exclude_discounted: z.boolean().default(false),
    })
    .optional(),
  category_restrictions: z
    .object({
      mode: z.enum(["all", "include", "exclude"]).default("all"),
      include_ids: z.array(z.string().uuid()).default([]),
      exclude_ids: z.array(z.string().uuid()).default([]),
    })
    .optional(),
  collection_restrictions: z
    .object({
      include_ids: z.array(z.string().uuid()).default([]),
    })
    .optional(),
  payment_method_restrictions: z.array(z.enum(["razorpay", "cod"])).min(1).default(["razorpay", "cod"]),
  stacking_rules: z
    .object({
      allow_with_payment_offer: z.boolean().default(false),
      allow_multiple_coupons: z.boolean().default(false),
      allow_with_shipping: z.boolean().default(true),
      mutually_exclusive_campaign_ids: z.array(z.string().uuid()).default([]),
    })
    .optional(),
  status: z.enum(COUPON_STATUSES).default("active"),
});

function toPaise(rupees: number | null | undefined): number | null {
  if (rupees === null || rupees === undefined) return null;
  if (!Number.isFinite(rupees)) return null;
  return Math.round(rupees * 100);
}

function generateCode(prefix = "MGK"): string {
  const clean = prefix.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 8) || "MGK";
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${clean}-${rand}`;
}

function isMissingSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === "PGRST202" ||
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    err.code === "42703" ||
    err.code === "42883" ||
    /does not exist|schema cache|could not find/i.test(err.message || "")
  );
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function audit(actorId: string, action: string, entityType: string, entityId: string | null, metadata?: Record<string, unknown>) {
  const service = createServiceClient();
  await service
    .from("promotion_audit_logs")
    .insert({ actor_id: actorId, action, entity_type: entityType, entity_id: entityId, metadata: metadata || {} })
    .then(() => undefined, () => undefined);
}

// Protect all admin promotion routes
router.use(requireAdmin);

/* ── Catalog selector helper ────────────────────────────────────────────── */
router.get("/catalog-options", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const [products, categories, collections] = await Promise.all([
      service.from("products").select("id, name, sku, price, category_id").order("name").limit(300),
      service.from("categories").select("id, name, slug").order("name").limit(100),
      service.from("collections").select("id, name, slug").order("name").limit(100),
    ]);
    res.json({
      products: products.data || [],
      categories: categories.data || [],
      collections: collections.data || [],
    });
  } catch (err) {
    next(err);
  }
});

/* ── Analytics Overview (100% real DB data) ─────────────────────────────── */
router.get("/analytics/overview", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const now = new Date();
    const toIso = req.query.to ? new Date(String(req.query.to)).toISOString() : now.toISOString();
    const fromIso = req.query.from
      ? new Date(String(req.query.from)).toISOString()
      : new Date(now.getTime() - 30 * 86_400_000).toISOString();

    const [couponsRes, campaignsRes, assignRes, redRes] = await Promise.all([
      service
        .from("coupons")
        .select("id, code, name, status, is_active, usage_count, total_applied_count, total_failed_count, spent_budget_paise, campaign_id"),
      service.from("discount_campaigns").select("id, name, status, current_redemption_count, spent_budget_paise"),
      service
        .from("coupon_assignments")
        .select("id, status, assigned_at")
        .gte("assigned_at", fromIso)
        .lte("assigned_at", toIso),
      service
        .from("coupon_redemptions")
        .select("id, coupon_id, campaign_id, customer_id, applied_code, gross_order_paise, discount_amount_paise, shipping_discount_paise, net_payable_paise, status, redeemed_at")
        .gte("redeemed_at", fromIso)
        .lte("redeemed_at", toIso)
        .order("redeemed_at", { ascending: true }),
    ]);

    if (redRes.error && isMissingSchemaError(redRes.error)) {
      return res.json({
        schema_missing: true,
        range: { from: fromIso, to: toIso },
        kpis: {
          total_coupons: 0,
          active_coupons: 0,
          scheduled_coupons: 0,
          expired_coupons: 0,
          disabled_coupons: 0,
          total_issued: 0,
          available_assignments: 0,
          total_redeemed: 0,
          total_discount_paise: 0,
          gross_order_paise: 0,
          net_revenue_paise: 0,
          avg_order_value_paise: 0,
          redemption_rate_pct: 0,
          unique_customers: 0,
        },
        most_popular_coupon: null,
        best_campaign: null,
        timeseries: [],
        campaign_performance: [],
      });
    }

    const coupons = couponsRes.data || [];
    const campaigns = campaignsRes.data || [];
    const assignments = assignRes.data || [];
    const redemptions = (redRes.data || []).filter((r) => r.status === "redeemed" || r.status === "partially_refunded");

    const statusCounts = coupons.reduce(
      (acc, c) => {
        const s = String(c.status || (c.is_active ? "active" : "disabled"));
        if (s === "active") acc.active += 1;
        else if (s === "scheduled") acc.scheduled += 1;
        else if (s === "expired") acc.expired += 1;
        else if (s === "disabled" || s === "paused") acc.disabled += 1;
        return acc;
      },
      { active: 0, scheduled: 0, expired: 0, disabled: 0 }
    );

    const totalDiscountPaise = redemptions.reduce(
      (s, r) => s + Number(r.discount_amount_paise || 0) + Number(r.shipping_discount_paise || 0),
      0
    );
    const grossOrderPaise = redemptions.reduce((s, r) => s + Number(r.gross_order_paise || 0), 0);
    const netRevenuePaise = redemptions.reduce((s, r) => s + Number(r.net_payable_paise || 0), 0);
    const uniqueCustomers = new Set(redemptions.map((r) => r.customer_id)).size;

    const totalIssued = assignments.length;
    const availableAssignments = assignments.filter((a) => a.status === "available").length;
    const totalRedeemed = redemptions.length;
    const avgOrderValuePaise = totalRedeemed > 0 ? Math.round(netRevenuePaise / totalRedeemed) : 0;
    const redemptionRatePct = totalIssued > 0 ? Number(((totalRedeemed / totalIssued) * 100).toFixed(1)) : 0;

    // Group by day for timeseries
    const byDay = new Map<string, { date: string; redemptions: number; discount_paise: number; revenue_paise: number; assignments: number }>();
    for (const a of assignments) {
      const day = String(a.assigned_at).slice(0, 10);
      const entry = byDay.get(day) || { date: day, redemptions: 0, discount_paise: 0, revenue_paise: 0, assignments: 0 };
      entry.assignments += 1;
      byDay.set(day, entry);
    }
    for (const r of redemptions) {
      const day = String(r.redeemed_at).slice(0, 10);
      const entry = byDay.get(day) || { date: day, redemptions: 0, discount_paise: 0, revenue_paise: 0, assignments: 0 };
      entry.redemptions += 1;
      entry.discount_paise += Number(r.discount_amount_paise || 0) + Number(r.shipping_discount_paise || 0);
      entry.revenue_paise += Number(r.net_payable_paise || 0);
      byDay.set(day, entry);
    }
    const timeseries = Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));

    // Popular coupon & campaign performance
    const couponHits = new Map<string, { coupon_id: string; code: string; redemptions: number; discount_paise: number; revenue_paise: number }>();
    for (const r of redemptions) {
      const c = coupons.find((x) => x.id === r.coupon_id);
      const entry = couponHits.get(r.coupon_id) || {
        coupon_id: r.coupon_id,
        code: c?.code || r.applied_code,
        redemptions: 0,
        discount_paise: 0,
        revenue_paise: 0,
      };
      entry.redemptions += 1;
      entry.discount_paise += Number(r.discount_amount_paise || 0) + Number(r.shipping_discount_paise || 0);
      entry.revenue_paise += Number(r.net_payable_paise || 0);
      couponHits.set(r.coupon_id, entry);
    }
    const mostPopularCoupon = Array.from(couponHits.values()).sort((a, b) => b.redemptions - a.redemptions)[0] || null;

    const campaignPerf = campaigns
      .map((camp) => {
        const hits = redemptions.filter((r) => r.campaign_id === camp.id);
        return {
          id: camp.id,
          name: camp.name,
          status: camp.status,
          redemptions: hits.length,
          discount_paise: hits.reduce((s, r) => s + Number(r.discount_amount_paise || 0) + Number(r.shipping_discount_paise || 0), 0),
          revenue_paise: hits.reduce((s, r) => s + Number(r.net_payable_paise || 0), 0),
        };
      })
      .sort((a, b) => b.revenue_paise - a.revenue_paise);

    res.json({
      schema_missing: false,
      range: { from: fromIso, to: toIso },
      kpis: {
        total_coupons: coupons.length,
        active_coupons: statusCounts.active,
        scheduled_coupons: statusCounts.scheduled,
        expired_coupons: statusCounts.expired,
        disabled_coupons: statusCounts.disabled,
        total_issued: totalIssued,
        available_assignments: availableAssignments,
        total_redeemed: totalRedeemed,
        total_discount_paise: totalDiscountPaise,
        gross_order_paise: grossOrderPaise,
        net_revenue_paise: netRevenuePaise,
        avg_order_value_paise: avgOrderValuePaise,
        redemption_rate_pct: redemptionRatePct,
        unique_customers: uniqueCustomers,
      },
      most_popular_coupon: mostPopularCoupon,
      best_campaign: campaignPerf[0] || null,
      timeseries,
      campaign_performance: campaignPerf,
    });
  } catch (err) {
    next(err);
  }
});

/* ── Coupons CRUD ───────────────────────────────────────────────────────── */
router.get("/", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const search = req.query.search ? String(req.query.search).trim() : "";
    const status = req.query.status ? String(req.query.status) : "";
    const type = req.query.type ? String(req.query.type) : "";
    const campaignId = req.query.campaignId ? String(req.query.campaignId) : "";
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));

    let query = service
      .from("coupons")
      .select("*, campaign:discount_campaigns(id, name, status)", { count: "exact" })
      .order("created_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (search) {
      query = query.or(`code.ilike.%${search}%,name.ilike.%${search}%`);
    }
    if (status) query = query.eq("status", status);
    if (type) query = query.eq("coupon_type", type);
    if (campaignId) query = query.eq("campaign_id", campaignId);

    const { data, error, count } = await query;
    if (error) {
      if (isMissingSchemaError(error)) {
        return res.json({ data: [], total: 0, page, pageSize, schema_missing: true });
      }
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [], total: count || 0, page, pageSize, schema_missing: false });
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const body = couponPayloadSchema.parse(req.body);
    const finalCode = (body.auto_generate_code || !body.code ? generateCode(body.code_prefix || "MGK") : body.code)
      .trim()
      .toUpperCase();

    if (!finalCode || finalCode.length < 3) {
      return res.status(400).json({ error: "Coupon code must be at least 3 characters." });
    }
    if (body.discount_type === "percentage" && body.discount_value > 100) {
      return res.status(400).json({ error: "Percentage discount cannot exceed 100%." });
    }

    const service = createServiceClient();
    const isActive = body.status === "active" || body.status === "scheduled";

    const row = {
      campaign_id: body.campaign_id || null,
      code: finalCode,
      name: body.name,
      description: body.description || null,
      internal_campaign_name: body.internal_campaign_name || null,
      admin_notes: body.admin_notes || null,
      banner_url: body.banner_url || null,
      terms_text: body.terms_text || null,
      coupon_type: body.coupon_type,
      case_sensitive: body.case_sensitive,
      discount_type: body.discount_type,
      discount_value: body.discount_type === "free_shipping" ? 0 : body.discount_value,
      calculation_base: body.discount_type === "free_shipping" ? "shipping" : body.calculation_base,
      max_discount_amount: body.max_discount_rupees ?? null,
      max_discount_paise: toPaise(body.max_discount_rupees),
      min_order_amount: body.min_order_rupees ?? null,
      min_order_paise: toPaise(body.min_order_rupees),
      min_item_quantity: body.min_item_quantity,
      usage_limit: body.usage_limit ?? null,
      per_customer_usage_limit: body.per_customer_usage_limit ?? null,
      max_budget_paise: toPaise(body.max_budget_rupees),
      starts_at: body.starts_at || null,
      expires_at: body.expires_at || null,
      timezone: body.timezone,
      eligibility_rules: body.eligibility_rules || { operator: "AND", conditions: [] },
      product_restrictions: body.product_restrictions || { mode: "all", include_ids: [], exclude_ids: [], exclude_discounted: false },
      category_restrictions: body.category_restrictions || { mode: "all", include_ids: [], exclude_ids: [] },
      collection_restrictions: body.collection_restrictions || { include_ids: [] },
      payment_method_restrictions: body.payment_method_restrictions,
      stacking_rules: body.stacking_rules || { allow_with_payment_offer: false, allow_multiple_coupons: false, allow_with_shipping: true, mutually_exclusive_campaign_ids: [] },
      status: body.status,
      is_active: isActive,
      created_by: req.user!.id,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await service.from("coupons").insert(row).select("*").single();
    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: `Coupon code "${finalCode}" already exists.` });
      }
      return res.status(400).json({ error: error.message });
    }

    await audit(req.user!.id, "create_coupon", "coupon", data.id, { code: finalCode, name: body.name });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.patch("/bulk-status", async (req, res, next) => {
  try {
    const body = z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(200),
        status: z.enum(COUPON_STATUSES),
      })
      .parse(req.body);

    const service = createServiceClient();
    const { error } = await service
      .from("coupons")
      .update({
        status: body.status,
        is_active: body.status === "active" || body.status === "scheduled",
        updated_at: new Date().toISOString(),
      })
      .in("id", body.ids);
    if (error) return res.status(400).json({ error: error.message });

    await audit(req.user!.id, "bulk_status", "coupon", null, { count: body.ids.length, status: body.status });
    res.json({ ok: true, updated: body.ids.length });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

/* ── Campaigns ──────────────────────────────────────────────────────────── */
router.get("/campaigns", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("discount_campaigns")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [], schema_missing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

const campaignSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().max(1000).nullable().optional(),
  status: z.enum(CAMPAIGN_STATUSES).default("draft"),
  starts_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  timezone: z.string().default("Asia/Kolkata"),
  total_budget_rupees: z.number().min(0).nullable().optional(),
  total_redemption_limit: z.number().int().min(1).nullable().optional(),
  mutually_exclusive: z.boolean().default(false),
  notifications_enabled: z.boolean().default(true),
  notification_template: z.string().max(1000).nullable().optional(),
});

router.post("/campaigns", async (req, res, next) => {
  try {
    const body = campaignSchema.parse(req.body);
    const service = createServiceClient();
    const { data, error } = await service
      .from("discount_campaigns")
      .insert({
        name: body.name,
        description: body.description || null,
        status: body.status,
        starts_at: body.starts_at || null,
        expires_at: body.expires_at || null,
        timezone: body.timezone,
        total_budget_paise: toPaise(body.total_budget_rupees),
        total_redemption_limit: body.total_redemption_limit ?? null,
        mutually_exclusive: body.mutually_exclusive,
        notifications_enabled: body.notifications_enabled,
        notification_template: body.notification_template || null,
        created_by: req.user!.id,
      })
      .select("*")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "create_campaign", "campaign", data.id, { name: body.name });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.patch("/campaigns/:id", async (req, res, next) => {
  try {
    const body = campaignSchema.partial().parse(req.body);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(body)) {
      if (k === "total_budget_rupees") patch.total_budget_paise = toPaise(v as number | null);
      else patch[k] = v;
    }
    const service = createServiceClient();
    const { data, error } = await service
      .from("discount_campaigns")
      .update(patch)
      .eq("id", req.params.id)
      .select("*")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "update_campaign", "campaign", data.id, patch);
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.post("/campaigns/:id/duplicate", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: src, error } = await service
      .from("discount_campaigns")
      .select("*")
      .eq("id", req.params.id)
      .maybeSingle();
    if (error || !src) return res.status(404).json({ error: "Campaign not found" });

    const { data: copy, error: copyErr } = await service
      .from("discount_campaigns")
      .insert({
        name: `${src.name} (Copy)`,
        description: src.description,
        status: "draft",
        starts_at: src.starts_at,
        expires_at: src.expires_at,
        timezone: src.timezone,
        total_budget_paise: src.total_budget_paise,
        total_redemption_limit: src.total_redemption_limit,
        mutually_exclusive: src.mutually_exclusive,
        notifications_enabled: src.notifications_enabled,
        notification_template: src.notification_template,
        created_by: req.user!.id,
      })
      .select("*")
      .single();
    if (copyErr) return res.status(400).json({ error: copyErr.message });
    await audit(req.user!.id, "duplicate_campaign", "campaign", copy.id, { from: src.id });
    res.status(201).json(copy);
  } catch (err) {
    next(err);
  }
});

/* ── Customers search & Assignments (single + bulk unique codes) ────────── */
router.get("/customers/search", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim();
    const service = createServiceClient();
    let query = service
      .from("profiles")
      .select("id, full_name, phone, email, customer_group, created_at")
      .eq("role", "customer")
      .order("created_at", { ascending: false })
      .limit(50);

    if (q) {
      query = query.or(`full_name.ilike.%${q}%,phone.ilike.%${q}%,email.ilike.%${q}%`);
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.get("/assignments", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const couponId = req.query.couponId ? String(req.query.couponId) : "";
    const status = req.query.status ? String(req.query.status) : "";

    let query = service
      .from("coupon_assignments")
      .select("*, coupon:coupons(id, code, name, discount_type, discount_value)")
      .order("assigned_at", { ascending: false })
      .limit(200);

    if (couponId) query = query.eq("coupon_id", couponId);
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [], schema_missing: true });
      return res.status(500).json({ error: error.message });
    }

    // Hydrate basic customer names in one query (avoid N+1)
    const ids = Array.from(new Set((data || []).map((a) => a.customer_id)));
    const profileMap = new Map<string, { full_name: string | null; phone: string | null; email: string | null }>();
    if (ids.length) {
      const { data: profs } = await service
        .from("profiles")
        .select("id, full_name, phone, email")
        .in("id", ids);
      for (const p of profs || []) profileMap.set(p.id, p);
    }

    res.json({
      data: (data || []).map((a) => ({ ...a, customer: profileMap.get(a.customer_id) || null })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/assignments", async (req, res, next) => {
  try {
    const body = z
      .object({
        coupon_id: z.string().uuid(),
        customer_ids: z.array(z.string().uuid()).min(1).max(1000),
        unique_codes: z.boolean().default(true),
        code_prefix: z.string().trim().max(10).optional(),
        assigned_reason: z.string().max(240).optional(),
        expires_at: z.string().nullable().optional(),
        notify_customer: z.boolean().default(true),
      })
      .parse(req.body);

    const service = createServiceClient();
    const { data: coupon, error: cErr } = await service
      .from("coupons")
      .select("id, code, name, campaign_id, expires_at")
      .eq("id", body.coupon_id)
      .maybeSingle();
    if (cErr || !coupon) return res.status(404).json({ error: "Coupon not found" });

    const uniqueCustomerIds = Array.from(new Set(body.customer_ids));
    const rows = uniqueCustomerIds.map((customerId) => ({
      coupon_id: coupon.id,
      customer_id: customerId,
      assigned_code: body.unique_codes
        ? generateCode(body.code_prefix || coupon.code.slice(0, 6))
        : `${coupon.code}-${customerId.slice(0, 6).toUpperCase()}`,
      assigned_reason: body.assigned_reason || "Assigned by admin",
      campaign_id: coupon.campaign_id || null,
      status: "available",
      expires_at: body.expires_at || coupon.expires_at || null,
      assigned_by: req.user!.id,
    }));

    const { data: inserted, error } = await service
      .from("coupon_assignments")
      .insert(rows)
      .select("id, customer_id, assigned_code, coupon_id");
    if (error) return res.status(400).json({ error: error.message });

    if (body.notify_customer && inserted?.length) {
      const notifs = inserted.map((a) => ({
        customer_id: a.customer_id,
        coupon_id: coupon.id,
        assignment_id: a.id,
        channel: "in_app",
        template_key: "admin_assigned",
        title: `Exclusive Coupon: ${coupon.name || coupon.code}`,
        message: `You received a special MGK GOLD offer! Use code ${a.assigned_code} at checkout.`,
        dedupe_key: `admin_assign:${a.id}`,
        status: "sent",
      }));
      await service.from("promotion_notifications").insert(notifs).then(() => undefined, () => undefined);
    }

    await audit(req.user!.id, "bulk_assign_coupon", "coupon_assignment", coupon.id, {
      count: inserted?.length || 0,
    });
    res.status(201).json({ ok: true, assigned: inserted?.length || 0, data: inserted || [] });
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.post("/assignments/:id/revoke", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupon_assignments")
      .update({ status: "revoked", revoked_at: new Date().toISOString() })
      .eq("id", req.params.id)
      .eq("status", "available")
      .select("id, status")
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(409).json({ error: "Only unused available assignments can be revoked." });
    await audit(req.user!.id, "revoke_assignment", "coupon_assignment", data.id);
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

/* ── Automated Rewards Rules ────────────────────────────────────────────── */
const automationSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().max(1000).nullable().optional(),
  trigger_event: z.enum(TRIGGER_EVENTS),
  coupon_id: z.string().uuid(),
  campaign_id: z.string().uuid().nullable().optional(),
  conditions: ruleSetSchema.default({ operator: "AND", conditions: [] }),
  assign_unique_code: z.boolean().default(true),
  code_prefix: z.string().trim().max(10).default("MGK"),
  assignment_expiry_days: z.number().int().min(1).max(365).nullable().optional(),
  notify_customer: z.boolean().default(true),
  notification_template: z.string().max(1000).nullable().optional(),
  is_active: z.boolean().default(true),
  max_triggers_per_customer: z.number().int().min(1).max(100).default(1),
});

router.get("/automations", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupon_automation_rules")
      .select("*, coupon:coupons(id, code, name, discount_type, discount_value)")
      .order("created_at", { ascending: false });
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [], schema_missing: true });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

router.post("/automations", async (req, res, next) => {
  try {
    const body = automationSchema.parse(req.body);
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupon_automation_rules")
      .insert({ ...body, created_by: req.user!.id })
      .select("*, coupon:coupons(id, code, name)")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "create_automation", "automation_rule", data.id, { name: body.name, trigger: body.trigger_event });
    res.status(201).json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.patch("/automations/:id", async (req, res, next) => {
  try {
    const body = automationSchema.partial().parse(req.body);
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupon_automation_rules")
      .update({ ...body, updated_at: new Date().toISOString() })
      .eq("id", req.params.id)
      .select("*, coupon:coupons(id, code, name)")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "update_automation", "automation_rule", data.id, body as Record<string, unknown>);
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.delete("/automations/:id", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { error } = await service.from("coupon_automation_rules").delete().eq("id", req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "delete_automation", "automation_rule", req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get("/automations/events", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupon_automation_events")
      .select("*, rule:coupon_automation_rules(name, trigger_event)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [] });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

/* ── Redemption History & CSV Export ────────────────────────────────────── */
router.get("/redemptions", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const couponId = req.query.couponId ? String(req.query.couponId) : "";
    const campaignId = req.query.campaignId ? String(req.query.campaignId) : "";
    const status = req.query.status ? String(req.query.status) : "";

    let query = service
      .from("coupon_redemptions")
      .select("*, coupon:coupons(code, name, discount_type), campaign:discount_campaigns(name)")
      .order("redeemed_at", { ascending: false })
      .limit(300);

    if (couponId) query = query.eq("coupon_id", couponId);
    if (campaignId) query = query.eq("campaign_id", campaignId);
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [], schema_missing: true });
      return res.status(500).json({ error: error.message });
    }

    const custIds = Array.from(new Set((data || []).map((r) => r.customer_id)));
    const profileMap = new Map<string, { full_name: string | null; phone: string | null }>();
    if (custIds.length) {
      const { data: profs } = await service.from("profiles").select("id, full_name, phone").in("id", custIds);
      for (const p of profs || []) profileMap.set(p.id, p);
    }

    res.json({
      data: (data || []).map((r) => ({ ...r, customer: profileMap.get(r.customer_id) || null })),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/redemptions/export", async (req, res, next) => {
  try {
    const service = createServiceClient();
    let query = service
      .from("coupon_redemptions")
      .select("id, applied_code, order_id, customer_id, gross_order_paise, discount_amount_paise, shipping_discount_paise, net_payable_paise, payment_provider, status, redeemed_at")
      .order("redeemed_at", { ascending: false })
      .limit(2000);
    if (req.query.couponId) query = query.eq("coupon_id", String(req.query.couponId));
    if (req.query.campaignId) query = query.eq("campaign_id", String(req.query.campaignId));

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    const header = [
      "Redemption ID",
      "Code",
      "Order ID",
      "Customer ID",
      "Gross Order (INR)",
      "Discount (INR)",
      "Shipping Discount (INR)",
      "Net Payable (INR)",
      "Payment Provider",
      "Status",
      "Redeemed At",
    ].join(",");

    const lines = (data || []).map((r) =>
      [
        r.id,
        r.applied_code,
        r.order_id,
        r.customer_id,
        (Number(r.gross_order_paise || 0) / 100).toFixed(2),
        (Number(r.discount_amount_paise || 0) / 100).toFixed(2),
        (Number(r.shipping_discount_paise || 0) / 100).toFixed(2),
        (Number(r.net_payable_paise || 0) / 100).toFixed(2),
        r.payment_provider || "",
        r.status,
        r.redeemed_at,
      ]
        .map(csvCell)
        .join(",")
    );

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="mgk-coupon-redemptions.csv"');
    res.send([header, ...lines].join("\n"));
  } catch (err) {
    next(err);
  }
});

/* ── Promotion Settings & Audit Logs ────────────────────────────────────── */
router.get("/settings", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service.from("promotion_settings").select("*").eq("id", true).maybeSingle();
    if (error && isMissingSchemaError(error)) {
      return res.json({
        auto_select_best_coupon: false,
        default_reservation_minutes: 10,
        allow_stacking_with_payment_offer: false,
        cod_redemption_policy: "reserve_until_delivered",
        restore_coupon_on_cancel: true,
        restore_coupon_on_full_refund: false,
        brute_force_max_attempts_per_min: 15,
        default_timezone: "Asia/Kolkata",
        schema_missing: true,
      });
    }
    res.json(data || {});
  } catch (err) {
    next(err);
  }
});

router.patch("/settings", async (req, res, next) => {
  try {
    const body = z
      .object({
        auto_select_best_coupon: z.boolean().optional(),
        default_reservation_minutes: z.number().int().min(1).max(60).optional(),
        allow_stacking_with_payment_offer: z.boolean().optional(),
        cod_redemption_policy: z.enum(["reserve_until_delivered", "confirm_on_order"]).optional(),
        restore_coupon_on_cancel: z.boolean().optional(),
        restore_coupon_on_full_refund: z.boolean().optional(),
        brute_force_max_attempts_per_min: z.number().int().min(3).max(120).optional(),
        default_timezone: z.string().min(2).max(64).optional(),
      })
      .parse(req.body);

    const service = createServiceClient();
    const { data, error } = await service
      .from("promotion_settings")
      .upsert({ id: true, ...body, updated_at: new Date().toISOString() }, { onConflict: "id" })
      .select("*")
      .single();
    if (error) return res.status(400).json({ error: error.message });
    await audit(req.user!.id, "update_settings", "promotion_settings", "singleton", body as Record<string, unknown>);
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.get("/audit-logs", async (_req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("promotion_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingSchemaError(error)) return res.json({ data: [] });
      return res.status(500).json({ error: error.message });
    }
    res.json({ data: data || [] });
  } catch (err) {
    next(err);
  }
});

/* ── Single Coupon routes (must come after named routes) ────────────────── */
router.get("/:id", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data, error } = await service
      .from("coupons")
      .select("*, campaign:discount_campaigns(id, name, status)")
      .eq("id", req.params.id)
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Coupon not found" });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const body = couponPayloadSchema.partial().parse(req.body);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (body.code !== undefined) patch.code = body.code.trim().toUpperCase();
    if (body.campaign_id !== undefined) patch.campaign_id = body.campaign_id || null;
    if (body.name !== undefined) patch.name = body.name;
    if (body.description !== undefined) patch.description = body.description || null;
    if (body.internal_campaign_name !== undefined) patch.internal_campaign_name = body.internal_campaign_name || null;
    if (body.admin_notes !== undefined) patch.admin_notes = body.admin_notes || null;
    if (body.banner_url !== undefined) patch.banner_url = body.banner_url || null;
    if (body.terms_text !== undefined) patch.terms_text = body.terms_text || null;
    if (body.coupon_type !== undefined) patch.coupon_type = body.coupon_type;
    if (body.case_sensitive !== undefined) patch.case_sensitive = body.case_sensitive;
    if (body.discount_type !== undefined) patch.discount_type = body.discount_type;
    if (body.discount_value !== undefined) patch.discount_value = body.discount_value;
    if (body.calculation_base !== undefined) patch.calculation_base = body.calculation_base;
    if (body.max_discount_rupees !== undefined) {
      patch.max_discount_amount = body.max_discount_rupees ?? null;
      patch.max_discount_paise = toPaise(body.max_discount_rupees);
    }
    if (body.min_order_rupees !== undefined) {
      patch.min_order_amount = body.min_order_rupees ?? null;
      patch.min_order_paise = toPaise(body.min_order_rupees);
    }
    if (body.min_item_quantity !== undefined) patch.min_item_quantity = body.min_item_quantity;
    if (body.usage_limit !== undefined) patch.usage_limit = body.usage_limit ?? null;
    if (body.per_customer_usage_limit !== undefined) patch.per_customer_usage_limit = body.per_customer_usage_limit ?? null;
    if (body.max_budget_rupees !== undefined) patch.max_budget_paise = toPaise(body.max_budget_rupees);
    if (body.starts_at !== undefined) patch.starts_at = body.starts_at || null;
    if (body.expires_at !== undefined) patch.expires_at = body.expires_at || null;
    if (body.timezone !== undefined) patch.timezone = body.timezone;
    if (body.eligibility_rules !== undefined) patch.eligibility_rules = body.eligibility_rules;
    if (body.product_restrictions !== undefined) patch.product_restrictions = body.product_restrictions;
    if (body.category_restrictions !== undefined) patch.category_restrictions = body.category_restrictions;
    if (body.collection_restrictions !== undefined) patch.collection_restrictions = body.collection_restrictions;
    if (body.payment_method_restrictions !== undefined) patch.payment_method_restrictions = body.payment_method_restrictions;
    if (body.stacking_rules !== undefined) patch.stacking_rules = body.stacking_rules;
    if (body.status !== undefined) {
      patch.status = body.status;
      patch.is_active = body.status === "active" || body.status === "scheduled";
    }

    const service = createServiceClient();
    const { data, error } = await service.from("coupons").update(patch).eq("id", req.params.id).select("*").single();
    if (error) {
      if (error.code === "23505") return res.status(409).json({ error: "Coupon code already exists." });
      return res.status(400).json({ error: error.message });
    }
    await audit(req.user!.id, "update_coupon", "coupon", data.id, { fields: Object.keys(patch) });
    res.json(data);
  } catch (err) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.flatten() });
    next(err);
  }
});

router.post("/:id/duplicate", async (req, res, next) => {
  try {
    const service = createServiceClient();
    const { data: src, error } = await service.from("coupons").select("*").eq("id", req.params.id).maybeSingle();
    if (error || !src) return res.status(404).json({ error: "Coupon not found" });

    const { id: _id, created_at: _ca, updated_at: _ua, usage_count: _uc, reserved_usage_count: _ruc, spent_budget_paise: _sb, reserved_budget_paise: _rb, total_applied_count: _tac, total_failed_count: _tfc, ...rest } = src;
    void _id; void _ca; void _ua; void _uc; void _ruc; void _sb; void _rb; void _tac; void _tfc;

    const newCode = generateCode(String(src.code || "MGK").slice(0, 5));
    const { data: copy, error: copyErr } = await service
      .from("coupons")
      .insert({
        ...rest,
        code: newCode,
        name: `${src.name || src.code} (Copy)`,
        status: "draft",
        is_active: false,
        created_by: req.user!.id,
      })
      .select("*")
      .single();
    if (copyErr) return res.status(400).json({ error: copyErr.message });
    await audit(req.user!.id, "duplicate_coupon", "coupon", copy.id, { from: src.id, code: newCode });
    res.status(201).json(copy);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const service = createServiceClient();
    // Soft-archive so financial redemption ledger references remain intact
    const { data, error } = await service
      .from("coupons")
      .update({ status: "archived", is_active: false, updated_at: new Date().toISOString() })
      .eq("id", req.params.id)
      .select("id, code, status")
      .maybeSingle();
    if (error) return res.status(400).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Coupon not found" });
    await audit(req.user!.id, "archive_coupon", "coupon", data.id, { code: data.code });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

export default router;
