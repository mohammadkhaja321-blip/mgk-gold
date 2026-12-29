import crypto from "crypto";
import { createServiceClient } from "./supabase";

/* ──────────────────────────────────────────────────────────────────────────
 * Types
 * ────────────────────────────────────────────────────────────────────────── */

export type DiscountType =
  | "percentage"
  | "fixed"
  | "free_shipping"
  | "product_discount"
  | "category_discount";

export type CalculationBase = "eligible_subtotal" | "cart_subtotal" | "shipping";

export type RuleOperator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in" | "not_in" | "contains";

export type EligibilityCondition = {
  field: string;
  op: RuleOperator;
  value: unknown;
};

export type EligibilityRuleSet = {
  operator: "AND" | "OR";
  conditions: EligibilityCondition[];
};

export type ProductRestrictions = {
  mode: "all" | "include" | "exclude";
  include_ids?: string[];
  exclude_ids?: string[];
  exclude_discounted?: boolean;
};

export type CategoryRestrictions = {
  mode: "all" | "include" | "exclude";
  include_ids?: string[];
  exclude_ids?: string[];
};

export type CollectionRestrictions = {
  include_ids?: string[];
};

export type StackingRules = {
  allow_with_payment_offer?: boolean;
  allow_multiple_coupons?: boolean;
  allow_with_shipping?: boolean;
  mutually_exclusive_campaign_ids?: string[];
};

export type CouponRecord = {
  id: string;
  campaign_id: string | null;
  code: string;
  name: string | null;
  description: string | null;
  internal_campaign_name: string | null;
  banner_url: string | null;
  coupon_type: "public" | "private" | "customer_specific" | "auto_assigned";
  case_sensitive: boolean;
  discount_type: DiscountType;
  discount_value: number;
  calculation_base: CalculationBase;
  max_discount_amount: number | null;
  max_discount_paise: number | null;
  min_order_amount: number | null;
  min_order_paise: number | null;
  min_item_quantity: number;
  usage_limit: number | null;
  usage_count: number;
  reserved_usage_count: number;
  per_customer_usage_limit: number | null;
  max_budget_paise: number | null;
  spent_budget_paise: number;
  reserved_budget_paise: number;
  starts_at: string | null;
  expires_at: string | null;
  timezone: string;
  eligibility_rules: EligibilityRuleSet | null;
  product_restrictions: ProductRestrictions | null;
  category_restrictions: CategoryRestrictions | null;
  collection_restrictions: CollectionRestrictions | null;
  payment_method_restrictions: string[] | null;
  stacking_rules: StackingRules | null;
  status: string;
  is_active: boolean;
  terms_text: string | null;
};

export type CampaignRecord = {
  id: string;
  name: string;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
  total_budget_paise: number | null;
  spent_budget_paise: number;
  reserved_budget_paise: number;
  total_redemption_limit: number | null;
  current_redemption_count: number;
  reserved_redemption_count: number;
  mutually_exclusive: boolean;
  notifications_enabled: boolean;
  notification_template: string | null;
};

export type CouponAssignmentRecord = {
  id: string;
  coupon_id: string;
  customer_id: string;
  assigned_code: string;
  assigned_reason: string | null;
  campaign_id: string | null;
  status: "available" | "reserved" | "redeemed" | "expired" | "revoked";
  assigned_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  revoked_at: string | null;
};

export type CartItemInput = {
  product_id: string;
  quantity: number;
  price: number; // rupees
  original_price?: number | null;
  category_id?: string | null;
  subcategory_id?: string | null;
  collection_ids?: string[];
  name?: string;
};

export type PaymentOffer = {
  enabled: boolean;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  display_text?: string;
};

export type CustomerStatsContext = {
  customer_id: string;
  is_new_customer: boolean;
  existing_customer: boolean;
  never_purchased: boolean;
  completed_orders: number;
  lifetime_spent_paise: number;
  days_since_last_order: number | null;
  customer_group: string | null;
  segment_ids: string[];
  birth_date: string | null;
  has_birth_date: boolean;
  is_birth_month: boolean;
  cart_subtotal_paise: number;
  cart_item_count: number;
};

export type PricingBreakdown = {
  currency: "INR";
  subtotal_paise: number;
  eligible_subtotal_paise: number;
  shipping_fee_paise: number;
  shipping_discount_paise: number;
  coupon_discount_paise: number;
  payment_offer_discount_paise: number;
  total_discount_paise: number;
  net_payable_paise: number;
  // Convenience rupees values for display
  subtotal: number;
  shipping_fee: number;
  shipping_discount: number;
  coupon_discount: number;
  payment_offer_discount: number;
  total_discount: number;
  net_payable: number;
  payment_offer_stacked: boolean;
};

export type CouponErrorCode =
  | "SCHEMA_MISSING"
  | "RATE_LIMITED"
  | "INVALID_CODE"
  | "NOT_FOUND"
  | "INACTIVE"
  | "NOT_STARTED"
  | "EXPIRED"
  | "CAMPAIGN_INACTIVE"
  | "USAGE_LIMIT_REACHED"
  | "BUDGET_EXHAUSTED"
  | "CUSTOMER_LIMIT_REACHED"
  | "NOT_ASSIGNED"
  | "ASSIGNMENT_UNAVAILABLE"
  | "AUTH_REQUIRED"
  | "EMPTY_CART"
  | "MIN_ORDER_NOT_MET"
  | "MIN_QTY_NOT_MET"
  | "NO_ELIGIBLE_ITEMS"
  | "PAYMENT_METHOD_RESTRICTED"
  | "CUSTOMER_NOT_ELIGIBLE"
  | "FIRST_ORDER_ONLY"
  | "ZERO_DISCOUNT";

export type ValidationResult =
  | {
      valid: true;
      coupon: CouponRecord;
      assignment: CouponAssignmentRecord | null;
      applied_code: string;
      pricing: PricingBreakdown;
    }
  | {
      valid: false;
      error_code: CouponErrorCode;
      message: string;
      missing_amount_paise?: number;
      coupon?: CouponRecord;
      assignment?: CouponAssignmentRecord | null;
    };

export type PromotionSettings = {
  auto_select_best_coupon: boolean;
  default_reservation_minutes: number;
  allow_stacking_with_payment_offer: boolean;
  cod_redemption_policy: "reserve_until_delivered" | "confirm_on_order";
  restore_coupon_on_cancel: boolean;
  restore_coupon_on_full_refund: boolean;
  brute_force_max_attempts_per_min: number;
  default_timezone: string;
};

const DEFAULT_SETTINGS: PromotionSettings = {
  auto_select_best_coupon: false,
  default_reservation_minutes: 10,
  allow_stacking_with_payment_offer: false,
  cod_redemption_policy: "reserve_until_delivered",
  restore_coupon_on_cancel: true,
  restore_coupon_on_full_refund: false,
  brute_force_max_attempts_per_min: 15,
  default_timezone: "Asia/Kolkata",
};

/* ──────────────────────────────────────────────────────────────────────────
 * Money helpers (strict integer paise)
 * ────────────────────────────────────────────────────────────────────────── */

export function toPaise(rupees: number | string | null | undefined): number {
  const n = Number(rupees ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function formatINRFromPaise(paise: number): string {
  const r = fromPaise(paise);
  return `₹${r.toLocaleString("en-IN", { minimumFractionDigits: r % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function isMissingCouponSchemaError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    error.code === "42703" ||
    /could not find the (function|table)|does not exist|schema cache/i.test(error.message || "")
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * Sliding-window rate limit for coupon validation (brute-force guard)
 * ────────────────────────────────────────────────────────────────────────── */

const attemptBuckets = new Map<string, number[]>();

export function checkCouponAttemptRateLimit(key: string, maxPerMin = 15): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (attemptBuckets.get(key) || []).filter((ts) => ts > windowStart);
  if (recent.length >= Math.max(1, maxPerMin)) {
    attemptBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  attemptBuckets.set(key, recent);

  // Light cleanup so memory stays bounded
  if (attemptBuckets.size > 5000) {
    for (const [k, list] of attemptBuckets) {
      if (list.every((ts) => ts <= windowStart)) attemptBuckets.delete(k);
    }
  }
  return true;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Pure Condition Engine (safe structured JSON — zero eval / SQL)
 * ────────────────────────────────────────────────────────────────────────── */

function compareValues(actual: unknown, op: RuleOperator, expected: unknown): boolean {
  if (op === "eq") return actual === expected;
  if (op === "neq") return actual !== expected;
  if (op === "in") {
    if (!Array.isArray(expected)) return false;
    if (Array.isArray(actual)) return actual.some((v) => expected.includes(v));
    return expected.includes(actual);
  }
  if (op === "not_in") {
    if (!Array.isArray(expected)) return true;
    if (Array.isArray(actual)) return !actual.some((v) => expected.includes(v));
    return !expected.includes(actual);
  }
  if (op === "contains") {
    if (Array.isArray(actual)) return actual.includes(expected);
    if (typeof actual === "string" && typeof expected === "string") {
      return actual.toLowerCase().includes(expected.toLowerCase());
    }
    return false;
  }

  const a = Number(actual);
  const b = Number(expected);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (op === "gt") return a > b;
  if (op === "gte") return a >= b;
  if (op === "lt") return a < b;
  if (op === "lte") return a <= b;
  return false;
}

export function evaluateEligibilityRules(
  ruleSet: EligibilityRuleSet | null | undefined,
  ctx: CustomerStatsContext
): { eligible: boolean; failedField?: string; reason?: string } {
  if (!ruleSet || !Array.isArray(ruleSet.conditions) || ruleSet.conditions.length === 0) {
    return { eligible: true };
  }

  const resolveField = (field: string): unknown => {
    switch (field) {
      case "customer_id":
        return ctx.customer_id;
      case "is_new_customer":
      case "never_purchased":
        return ctx.never_purchased;
      case "existing_customer":
        return ctx.existing_customer;
      case "completed_orders":
        return ctx.completed_orders;
      case "lifetime_spent_paise":
        return ctx.lifetime_spent_paise;
      case "lifetime_spent":
        return fromPaise(ctx.lifetime_spent_paise);
      case "days_since_last_order":
        return ctx.days_since_last_order ?? 999999;
      case "customer_group":
        return ctx.customer_group || "";
      case "segment_ids":
        return ctx.segment_ids;
      case "has_birth_date":
        return ctx.has_birth_date;
      case "is_birth_month":
        return ctx.is_birth_month;
      case "cart_subtotal_paise":
        return ctx.cart_subtotal_paise;
      case "cart_subtotal":
        return fromPaise(ctx.cart_subtotal_paise);
      case "cart_item_count":
        return ctx.cart_item_count;
      default:
        return undefined;
    }
  };

  const humanReasonFor = (cond: EligibilityCondition): string => {
    if (cond.field === "completed_orders" && (cond.op === "eq" || cond.op === "lte") && Number(cond.value) === 0) {
      return "This coupon is only for your first order.";
    }
    if ((cond.field === "is_new_customer" || cond.field === "never_purchased") && cond.value === true) {
      return "This coupon is only for new customers on their first order.";
    }
    if (cond.field === "completed_orders" && (cond.op === "gte" || cond.op === "gt")) {
      const target = cond.op === "gt" ? Number(cond.value) + 1 : Number(cond.value);
      return `Requires at least ${target} completed order(s).`;
    }
    if (cond.field === "lifetime_spent" || cond.field === "lifetime_spent_paise") {
      const rupees = cond.field === "lifetime_spent_paise" ? fromPaise(Number(cond.value)) : Number(cond.value);
      return `Requires lifetime spending above ₹${rupees.toLocaleString("en-IN")}.`;
    }
    if (cond.field === "customer_group") {
      return "This offer is exclusive to a selected customer group.";
    }
    if (cond.field === "segment_ids") {
      return "This offer is exclusive to selected customers.";
    }
    if (cond.field === "days_since_last_order") {
      return "This win-back offer is for returning inactive customers.";
    }
    return "Your account does not meet the eligibility criteria for this coupon.";
  };

  const results = ruleSet.conditions.map((cond) => ({
    cond,
    pass: compareValues(resolveField(cond.field), cond.op, cond.value),
  }));

  if (ruleSet.operator === "OR") {
    const anyPass = results.some((r) => r.pass);
    if (anyPass) return { eligible: true };
    const first = results[0];
    return { eligible: false, failedField: first?.cond.field, reason: first ? humanReasonFor(first.cond) : undefined };
  }

  const firstFail = results.find((r) => !r.pass);
  if (!firstFail) return { eligible: true };
  return {
    eligible: false,
    failedField: firstFail.cond.field,
    reason: humanReasonFor(firstFail.cond),
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Pure Integer-Paise Pricing & Eligibility Engine
 * ────────────────────────────────────────────────────────────────────────── */

export function filterEligibleItems(
  items: CartItemInput[],
  coupon: CouponRecord
): { eligibleItems: CartItemInput[]; eligibleSubtotalPaise: number; eligibleQty: number } {
  const prodRest = coupon.product_restrictions || { mode: "all" };
  const catRest = coupon.category_restrictions || { mode: "all" };
  const colRest = coupon.collection_restrictions || {};

  const includeProducts = new Set(prodRest.include_ids || []);
  const excludeProducts = new Set(prodRest.exclude_ids || []);
  const includeCategories = new Set(catRest.include_ids || []);
  const excludeCategories = new Set(catRest.exclude_ids || []);
  const includeCollections = new Set(colRest.include_ids || []);

  const eligibleItems = items.filter((item) => {
    if (prodRest.exclude_discounted && item.original_price && Number(item.original_price) > Number(item.price)) {
      return false;
    }
    if (excludeProducts.has(item.product_id)) return false;
    if (prodRest.mode === "include" && includeProducts.size > 0 && !includeProducts.has(item.product_id)) {
      return false;
    }

    const catIds = [item.category_id, item.subcategory_id].filter(Boolean) as string[];
    if (catIds.some((cid) => excludeCategories.has(cid))) return false;
    if (catRest.mode === "include" && includeCategories.size > 0 && !catIds.some((cid) => includeCategories.has(cid))) {
      return false;
    }

    if (includeCollections.size > 0) {
      const itemCols = item.collection_ids || [];
      if (!itemCols.some((cid) => includeCollections.has(cid))) return false;
    }
    return true;
  });

  const eligibleSubtotalPaise = eligibleItems.reduce(
    (sum, item) => sum + toPaise(item.price) * Math.max(0, Math.floor(item.quantity)),
    0
  );
  const eligibleQty = eligibleItems.reduce((sum, item) => sum + Math.max(0, Math.floor(item.quantity)), 0);
  return { eligibleItems, eligibleSubtotalPaise, eligibleQty };
}

export function calculateCouponDiscount(params: {
  coupon: CouponRecord | null;
  items: CartItemInput[];
  paymentProvider: "razorpay" | "cod";
  paymentOffer: PaymentOffer | null;
  globalAllowStackingWithPaymentOffer?: boolean;
}): PricingBreakdown {
  const subtotalPaise = params.items.reduce(
    (sum, item) => sum + toPaise(item.price) * Math.max(0, Math.floor(item.quantity)),
    0
  );
  // Matches existing storefront rule: free shipping at ₹999+
  const baseShippingFeePaise = subtotalPaise >= 99900 || subtotalPaise === 0 ? 0 : 9900;

  let eligibleSubtotalPaise = subtotalPaise;
  let couponDiscountPaise = 0;
  let shippingDiscountPaise = 0;
  let allowPaymentOfferStack = true;

  if (params.coupon) {
    const coupon = params.coupon;
    const filtered = filterEligibleItems(params.items, coupon);
    eligibleSubtotalPaise = filtered.eligibleSubtotalPaise;

    const basePaise =
      coupon.calculation_base === "cart_subtotal"
        ? subtotalPaise
        : coupon.calculation_base === "shipping"
          ? baseShippingFeePaise
          : eligibleSubtotalPaise;

    const maxCapPaise =
      coupon.max_discount_paise !== null && coupon.max_discount_paise !== undefined
        ? Number(coupon.max_discount_paise)
        : coupon.max_discount_amount !== null && coupon.max_discount_amount !== undefined
          ? toPaise(coupon.max_discount_amount)
          : null;

    if (coupon.discount_type === "free_shipping" || coupon.calculation_base === "shipping") {
      shippingDiscountPaise = baseShippingFeePaise;
      if (maxCapPaise !== null) {
        shippingDiscountPaise = Math.min(shippingDiscountPaise, Math.max(0, maxCapPaise));
      }
    } else if (
      coupon.discount_type === "percentage" ||
      coupon.discount_type === "product_discount" ||
      coupon.discount_type === "category_discount"
    ) {
      const pct = Math.max(0, Math.min(100, Number(coupon.discount_value)));
      couponDiscountPaise = Math.round((basePaise * pct) / 100);
      if (maxCapPaise !== null) {
        couponDiscountPaise = Math.min(couponDiscountPaise, Math.max(0, maxCapPaise));
      }
    } else if (coupon.discount_type === "fixed") {
      couponDiscountPaise = toPaise(Math.max(0, Number(coupon.discount_value)));
      if (maxCapPaise !== null) {
        couponDiscountPaise = Math.min(couponDiscountPaise, Math.max(0, maxCapPaise));
      }
    }

    // Never allow coupon discount to exceed subtotal
    couponDiscountPaise = Math.max(0, Math.min(couponDiscountPaise, subtotalPaise));
    shippingDiscountPaise = Math.max(0, Math.min(shippingDiscountPaise, baseShippingFeePaise));

    const couponAllowsStack = Boolean(coupon.stacking_rules?.allow_with_payment_offer);
    allowPaymentOfferStack = couponAllowsStack || Boolean(params.globalAllowStackingWithPaymentOffer);
  }

  let paymentOfferDiscountPaise = 0;
  let paymentOfferStacked = false;
  if (
    params.paymentProvider === "razorpay" &&
    params.paymentOffer?.enabled &&
    Number(params.paymentOffer.discount_value) > 0 &&
    (!params.coupon || allowPaymentOfferStack)
  ) {
    const remainingSubtotalPaise = Math.max(0, subtotalPaise - couponDiscountPaise);
    paymentOfferDiscountPaise =
      params.paymentOffer.discount_type === "percentage"
        ? Math.round((remainingSubtotalPaise * Number(params.paymentOffer.discount_value)) / 100)
        : toPaise(params.paymentOffer.discount_value);
    paymentOfferDiscountPaise = Math.max(0, Math.min(paymentOfferDiscountPaise, remainingSubtotalPaise));
    paymentOfferStacked = Boolean(params.coupon && paymentOfferDiscountPaise > 0);
  }

  const effectiveShippingPaise = Math.max(0, baseShippingFeePaise - shippingDiscountPaise);
  const rawPayablePaise = Math.max(
    0,
    subtotalPaise - couponDiscountPaise - paymentOfferDiscountPaise + effectiveShippingPaise
  );
  // Matches existing COD whole-rupee rounding
  const netPayablePaise =
    params.paymentProvider === "cod" ? Math.round(rawPayablePaise / 100) * 100 : rawPayablePaise;
  const totalDiscountPaise = couponDiscountPaise + shippingDiscountPaise + paymentOfferDiscountPaise;

  return {
    currency: "INR",
    subtotal_paise: subtotalPaise,
    eligible_subtotal_paise: eligibleSubtotalPaise,
    shipping_fee_paise: effectiveShippingPaise,
    shipping_discount_paise: shippingDiscountPaise,
    coupon_discount_paise: couponDiscountPaise,
    payment_offer_discount_paise: paymentOfferDiscountPaise,
    total_discount_paise: totalDiscountPaise,
    net_payable_paise: netPayablePaise,
    subtotal: fromPaise(subtotalPaise),
    shipping_fee: fromPaise(effectiveShippingPaise),
    shipping_discount: fromPaise(shippingDiscountPaise),
    coupon_discount: fromPaise(couponDiscountPaise),
    payment_offer_discount: fromPaise(paymentOfferDiscountPaise),
    total_discount: fromPaise(totalDiscountPaise),
    net_payable: fromPaise(netPayablePaise),
    payment_offer_stacked: paymentOfferStacked,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * DB Loaders
 * ────────────────────────────────────────────────────────────────────────── */

export async function loadPromotionSettings(): Promise<PromotionSettings> {
  const service = createServiceClient();
  const { data, error } = await service
    .from("promotion_settings")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  if (error || !data) return DEFAULT_SETTINGS;
  return { ...DEFAULT_SETTINGS, ...data } as PromotionSettings;
}

export async function loadPaymentOffer(): Promise<PaymentOffer | null> {
  const service = createServiceClient();
  const { data, error } = await service
    .from("payment_promotions")
    .select("enabled, discount_type, discount_value, display_text")
    .eq("provider", "razorpay")
    .maybeSingle();
  if (error || !data) return null;
  return data as PaymentOffer;
}

export async function loadCustomerCartItems(userId: string): Promise<CartItemInput[]> {
  const service = createServiceClient();
  const { data: cart } = await service
    .from("carts")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!cart?.id) return [];

  const { data: rows } = await service
    .from("cart_items")
    .select(
      "product_id, quantity, product:products(id, name, price, original_price, category_id, subcategory_id)"
    )
    .eq("cart_id", cart.id);

  if (!rows?.length) return [];

  const productIds = rows.map((r) => r.product_id);
  const collectionMap = new Map<string, string[]>();
  const { data: colRows } = await service
    .from("collection_products")
    .select("product_id, collection_id")
    .in("product_id", productIds);
  for (const cr of colRows || []) {
    const arr = collectionMap.get(cr.product_id) || [];
    arr.push(cr.collection_id);
    collectionMap.set(cr.product_id, arr);
  }

  return rows
    .filter((r) => r.product)
    .map((r) => {
      const p = r.product as unknown as {
        id: string;
        name: string;
        price: number;
        original_price: number | null;
        category_id: string | null;
        subcategory_id: string | null;
      };
      return {
        product_id: r.product_id,
        quantity: Number(r.quantity),
        price: Number(p.price),
        original_price: p.original_price !== null ? Number(p.original_price) : null,
        category_id: p.category_id,
        subcategory_id: p.subcategory_id,
        collection_ids: collectionMap.get(r.product_id) || [],
        name: p.name,
      };
    });
}

export async function loadCustomerStatsContext(
  userId: string,
  items: CartItemInput[]
): Promise<CustomerStatsContext> {
  const service = createServiceClient();
  const [profileRes, ordersRes, segRes] = await Promise.all([
    service
      .from("profiles")
      .select("id, created_at, birth_date, customer_group")
      .eq("id", userId)
      .maybeSingle(),
    service
      .from("orders")
      .select("status, payment_status, total, created_at")
      .eq("user_id", userId)
      .neq("status", "cancelled")
      .neq("status", "returned"),
    service
      .from("coupon_customer_segment_members")
      .select("segment_id")
      .eq("customer_id", userId),
  ]);

  const qualifyingOrders = (ordersRes.data || []).filter(
    (o) => o.payment_status === "paid" || o.status === "delivered"
  );
  const lifetimeSpentPaise = qualifyingOrders.reduce((s, o) => s + toPaise(o.total), 0);
  const sortedDates = qualifyingOrders
    .map((o) => Date.parse(o.created_at))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a);
  const daysSinceLastOrder = sortedDates.length
    ? Math.floor((Date.now() - sortedDates[0]) / 86_400_000)
    : null;

  const birthDate = (profileRes.data as { birth_date?: string | null } | null)?.birth_date || null;
  const nowMonth = new Date().getMonth() + 1;
  const isBirthMonth = birthDate ? Number(birthDate.split("-")[1]) === nowMonth : false;

  const cartSubtotalPaise = items.reduce((s, i) => s + toPaise(i.price) * i.quantity, 0);
  const cartItemCount = items.reduce((s, i) => s + i.quantity, 0);

  return {
    customer_id: userId,
    is_new_customer: qualifyingOrders.length === 0,
    never_purchased: qualifyingOrders.length === 0,
    existing_customer: qualifyingOrders.length > 0,
    completed_orders: qualifyingOrders.length,
    lifetime_spent_paise: lifetimeSpentPaise,
    days_since_last_order: daysSinceLastOrder,
    customer_group:
      (profileRes.data as { customer_group?: string | null } | null)?.customer_group || null,
    segment_ids: (segRes.data || []).map((r) => r.segment_id),
    birth_date: birthDate,
    has_birth_date: Boolean(birthDate),
    is_birth_month: isBirthMonth,
    cart_subtotal_paise: cartSubtotalPaise,
    cart_item_count: cartItemCount,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Full 15-point backend validation
 * ────────────────────────────────────────────────────────────────────────── */

async function recordFailedCouponAttempt(couponId: string) {
  const service = createServiceClient();
  const { data } = await service
    .from("coupons")
    .select("total_failed_count")
    .eq("id", couponId)
    .maybeSingle();
  if (data) {
    await service
      .from("coupons")
      .update({ total_failed_count: Number(data.total_failed_count || 0) + 1 })
      .eq("id", couponId);
  }
}

export async function validateCouponForCustomer(params: {
  code: string;
  userId: string;
  items: CartItemInput[];
  paymentProvider: "razorpay" | "cod";
  paymentOffer?: PaymentOffer | null;
  customerContext?: CustomerStatsContext;
  settings?: PromotionSettings;
  trackFailure?: boolean;
}): Promise<ValidationResult> {
  const rawCode = params.code.trim();
  if (!rawCode) {
    return { valid: false, error_code: "INVALID_CODE", message: "Please enter a coupon code." };
  }
  if (!params.items.length) {
    return { valid: false, error_code: "EMPTY_CART", message: "Add items to your cart before applying a coupon." };
  }

  const service = createServiceClient();
  const normalizedCode = rawCode.toUpperCase();

  // 1. Resolve either a personalized assignment code OR a master coupon code
  let assignment: CouponAssignmentRecord | null = null;
  let coupon: CouponRecord | null = null;

  const { data: assignRow, error: assignErr } = await service
    .from("coupon_assignments")
    .select("*")
    .ilike("assigned_code", normalizedCode)
    .maybeSingle();

  if (assignErr && isMissingCouponSchemaError(assignErr)) {
    return {
      valid: false,
      error_code: "SCHEMA_MISSING",
      message: "Coupon system migration has not been applied to the database yet.",
    };
  }

  if (assignRow) {
    assignment = assignRow as CouponAssignmentRecord;
    const { data: cRow } = await service
      .from("coupons")
      .select("*")
      .eq("id", assignment.coupon_id)
      .maybeSingle();
    coupon = (cRow as CouponRecord) || null;
  } else {
    const { data: cRow, error: cErr } = await service
      .from("coupons")
      .select("*")
      .ilike("code", normalizedCode)
      .maybeSingle();
    if (cErr && isMissingCouponSchemaError(cErr)) {
      return {
        valid: false,
        error_code: "SCHEMA_MISSING",
        message: "Coupon system migration has not been applied to the database yet.",
      };
    }
    coupon = (cRow as CouponRecord) || null;

    // Respect case sensitivity flag if enabled on coupon
    if (coupon && coupon.case_sensitive && coupon.code !== rawCode) {
      return { valid: false, error_code: "NOT_FOUND", message: "Coupon code not found. Check capitalization." };
    }

    // If customer has a direct assignment to this master coupon, pick it up
    if (coupon) {
      const { data: ownAssign } = await service
        .from("coupon_assignments")
        .select("*")
        .eq("coupon_id", coupon.id)
        .eq("customer_id", params.userId)
        .eq("status", "available")
        .order("assigned_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (ownAssign) assignment = ownAssign as CouponAssignmentRecord;
    }
  }

  if (!coupon) {
    return { valid: false, error_code: "NOT_FOUND", message: "Invalid coupon code." };
  }

  const fail = async (
    error_code: CouponErrorCode,
    message: string,
    extra?: { missing_amount_paise?: number }
  ): Promise<ValidationResult> => {
    if (params.trackFailure) {
      void recordFailedCouponAttempt(coupon!.id);
    }
    return {
      valid: false,
      error_code,
      message,
      coupon: coupon!,
      assignment,
      ...extra,
    };
  };

  // 2. Active status check
  if (!coupon.is_active || !["active", "scheduled"].includes(coupon.status)) {
    if (coupon.status === "expired") {
      return fail("EXPIRED", "This coupon has expired.");
    }
    return fail("INACTIVE", "This coupon is currently disabled.");
  }

  // 3. Date validity window
  const nowMs = Date.now();
  if (coupon.starts_at && Date.parse(coupon.starts_at) > nowMs) {
    return fail("NOT_STARTED", "This coupon is not active yet.");
  }
  if (coupon.expires_at && Date.parse(coupon.expires_at) <= nowMs) {
    return fail("EXPIRED", "This coupon has expired.");
  }

  // 4. Campaign checks
  if (coupon.campaign_id) {
    const { data: campaign } = await service
      .from("discount_campaigns")
      .select("*")
      .eq("id", coupon.campaign_id)
      .maybeSingle();
    if (campaign) {
      const c = campaign as CampaignRecord;
      if (c.status !== "active") {
        return fail("CAMPAIGN_INACTIVE", "This promotional campaign is not currently active.");
      }
      if (c.starts_at && Date.parse(c.starts_at) > nowMs) {
        return fail("CAMPAIGN_INACTIVE", "This promotional campaign has not started yet.");
      }
      if (c.expires_at && Date.parse(c.expires_at) <= nowMs) {
        return fail("EXPIRED", "This promotional campaign has ended.");
      }
      if (
        c.total_redemption_limit !== null &&
        c.current_redemption_count + c.reserved_redemption_count >= c.total_redemption_limit
      ) {
        return fail("USAGE_LIMIT_REACHED", "This campaign has reached its redemption limit.");
      }
      if (
        c.total_budget_paise !== null &&
        c.spent_budget_paise + c.reserved_budget_paise >= c.total_budget_paise
      ) {
        return fail("BUDGET_EXHAUSTED", "This campaign budget has been exhausted.");
      }
    }
  }

  // 5. Assignment authorization for restricted coupons
  const requiresAssignment = ["private", "customer_specific", "auto_assigned"].includes(coupon.coupon_type);
  if (assignment) {
    if (assignment.customer_id !== params.userId) {
      return fail("NOT_ASSIGNED", "This personalized coupon belongs to another account.");
    }
    if (assignment.status === "redeemed") {
      return fail("ASSIGNMENT_UNAVAILABLE", "You have already used this coupon.");
    }
    if (assignment.status === "revoked") {
      return fail("ASSIGNMENT_UNAVAILABLE", "This coupon has been revoked.");
    }
    if (assignment.status === "expired" || (assignment.expires_at && Date.parse(assignment.expires_at) <= nowMs)) {
      return fail("EXPIRED", "Your assigned coupon has expired.");
    }
    if (assignment.status !== "available") {
      return fail("ASSIGNMENT_UNAVAILABLE", "This coupon is currently reserved on another checkout.");
    }
  } else if (requiresAssignment) {
    return fail("NOT_ASSIGNED", "This coupon is exclusive to eligible assigned customers.");
  }

  // 6. Global usage limit
  if (coupon.usage_limit !== null && coupon.usage_count + coupon.reserved_usage_count >= coupon.usage_limit) {
    return fail("USAGE_LIMIT_REACHED", "This coupon has reached its maximum redemptions.");
  }

  // 7. Per-customer usage limit
  if (coupon.per_customer_usage_limit !== null) {
    const [redRes, resvRes] = await Promise.all([
      service
        .from("coupon_redemptions")
        .select("id", { count: "exact", head: true })
        .eq("coupon_id", coupon.id)
        .eq("customer_id", params.userId)
        .in("status", ["redeemed", "partially_refunded"]),
      service
        .from("coupon_reservations")
        .select("id", { count: "exact", head: true })
        .eq("coupon_id", coupon.id)
        .eq("customer_id", params.userId)
        .eq("status", "RESERVED"),
    ]);
    const usedCount = (redRes.count || 0) + (resvRes.count || 0);
    if (usedCount >= coupon.per_customer_usage_limit) {
      return fail("CUSTOMER_LIMIT_REACHED", "You have already used this coupon.");
    }
  }

  // 8. Payment method restriction
  const allowedMethods = Array.isArray(coupon.payment_method_restrictions) && coupon.payment_method_restrictions.length
    ? coupon.payment_method_restrictions
    : ["razorpay", "cod"];
  if (!allowedMethods.includes(params.paymentProvider)) {
    const label = allowedMethods.includes("razorpay") ? "online Razorpay payments" : "Cash on Delivery";
    return fail("PAYMENT_METHOD_RESTRICTED", `This coupon is valid only for ${label}.`);
  }

  // 9. Product / Category / Collection restrictions
  const filtered = filterEligibleItems(params.items, coupon);
  if (filtered.eligibleItems.length === 0) {
    return fail("NO_ELIGIBLE_ITEMS", "This offer applies only to selected products or categories.");
  }

  // 10. Min item quantity
  if (coupon.min_item_quantity > 0 && filtered.eligibleQty < coupon.min_item_quantity) {
    return fail(
      "MIN_QTY_NOT_MET",
      `Add at least ${coupon.min_item_quantity} eligible item(s) to unlock this offer.`
    );
  }

  // 11. Minimum order value
  const subtotalPaise = params.items.reduce((s, i) => s + toPaise(i.price) * i.quantity, 0);
  const minOrderPaise =
    coupon.min_order_paise !== null && coupon.min_order_paise !== undefined
      ? Number(coupon.min_order_paise)
      : coupon.min_order_amount !== null && coupon.min_order_amount !== undefined
        ? toPaise(coupon.min_order_amount)
        : 0;
  const checkSubtotalPaise =
    coupon.calculation_base === "cart_subtotal" ? subtotalPaise : filtered.eligibleSubtotalPaise;
  if (minOrderPaise > 0 && checkSubtotalPaise < minOrderPaise) {
    const missing = minOrderPaise - checkSubtotalPaise;
    return fail(
      "MIN_ORDER_NOT_MET",
      `Add ${formatINRFromPaise(missing)} more to unlock this offer.`,
      { missing_amount_paise: missing }
    );
  }

  // 12. Customer eligibility rules (AND/OR condition engine)
  const ctx = params.customerContext || (await loadCustomerStatsContext(params.userId, params.items));
  const eligibility = evaluateEligibilityRules(coupon.eligibility_rules, ctx);
  if (!eligibility.eligible) {
    const isFirstOrder = eligibility.failedField === "is_new_customer" || eligibility.failedField === "never_purchased";
    return fail(
      isFirstOrder ? "FIRST_ORDER_ONLY" : "CUSTOMER_NOT_ELIGIBLE",
      eligibility.reason || "You are not eligible for this coupon."
    );
  }

  // 13. Calculate authoritative integer-paise discount
  const settings = params.settings || (await loadPromotionSettings());
  const paymentOffer = params.paymentOffer !== undefined ? params.paymentOffer : await loadPaymentOffer();
  const pricing = calculateCouponDiscount({
    coupon,
    items: params.items,
    paymentProvider: params.paymentProvider,
    paymentOffer,
    globalAllowStackingWithPaymentOffer: settings.allow_stacking_with_payment_offer,
  });

  if (pricing.coupon_discount_paise <= 0 && pricing.shipping_discount_paise <= 0) {
    return fail("ZERO_DISCOUNT", "This coupon does not provide a discount on your current cart.");
  }

  // 14. Check remaining coupon budget against calculated discount
  const totalClaim = pricing.coupon_discount_paise + pricing.shipping_discount_paise;
  if (
    coupon.max_budget_paise !== null &&
    coupon.spent_budget_paise + coupon.reserved_budget_paise + totalClaim > coupon.max_budget_paise
  ) {
    return fail("BUDGET_EXHAUSTED", "This coupon's promotional budget has been exhausted.");
  }

  return {
    valid: true,
    coupon,
    assignment,
    applied_code: assignment ? assignment.assigned_code : coupon.code,
    pricing,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * List Available Coupons for Customer (Checkout Modal)
 * ────────────────────────────────────────────────────────────────────────── */

export async function listAvailableCouponsForCustomer(params: {
  userId: string;
  items: CartItemInput[];
  paymentProvider: "razorpay" | "cod";
}) {
  const service = createServiceClient();
  const [settings, paymentOffer, ctx, publicRes, assignRes] = await Promise.all([
    loadPromotionSettings(),
    loadPaymentOffer(),
    loadCustomerStatsContext(params.userId, params.items),
    service
      .from("coupons")
      .select("*")
      .eq("coupon_type", "public")
      .eq("is_active", true)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(50),
    service
      .from("coupon_assignments")
      .select("*, coupon:coupons(*)")
      .eq("customer_id", params.userId)
      .in("status", ["available", "reserved"])
      .order("assigned_at", { ascending: false })
      .limit(50),
  ]);

  if (publicRes.error && isMissingCouponSchemaError(publicRes.error)) {
    return { coupons: [], auto_select_best: false, schema_missing: true };
  }

  const candidates = new Map<string, { code: string; coupon: CouponRecord; assigned: boolean; assigned_reason?: string | null; assignment_expires_at?: string | null }>();

  for (const row of assignRes.data || []) {
    const c = (row as { coupon?: CouponRecord | null }).coupon;
    if (!c) continue;
    candidates.set(row.assigned_code.toUpperCase(), {
      code: row.assigned_code,
      coupon: c,
      assigned: true,
      assigned_reason: row.assigned_reason,
      assignment_expires_at: row.expires_at,
    });
  }

  for (const row of publicRes.data || []) {
    const c = row as CouponRecord;
    const key = c.code.toUpperCase();
    if (!candidates.has(key)) {
      candidates.set(key, { code: c.code, coupon: c, assigned: false });
    }
  }

  const results = await Promise.all(
    Array.from(candidates.values()).map(async (item) => {
      const check = await validateCouponForCustomer({
        code: item.code,
        userId: params.userId,
        items: params.items,
        paymentProvider: params.paymentProvider,
        paymentOffer,
        customerContext: ctx,
        settings,
        trackFailure: false,
      });

      const minOrderPaise =
        item.coupon.min_order_paise ??
        (item.coupon.min_order_amount !== null ? toPaise(item.coupon.min_order_amount) : null);
      const maxDiscountPaise =
        item.coupon.max_discount_paise ??
        (item.coupon.max_discount_amount !== null ? toPaise(item.coupon.max_discount_amount) : null);

      return {
        id: item.coupon.id,
        code: item.code,
        name: item.coupon.name || item.coupon.code,
        description: item.coupon.description,
        terms_text: item.coupon.terms_text,
        banner_url: item.coupon.banner_url,
        discount_type: item.coupon.discount_type,
        discount_value: Number(item.coupon.discount_value),
        min_order_paise: minOrderPaise,
        max_discount_paise: maxDiscountPaise,
        expires_at: item.assignment_expires_at || item.coupon.expires_at,
        payment_method_restrictions: item.coupon.payment_method_restrictions || ["razorpay", "cod"],
        assigned: item.assigned,
        assigned_reason: item.assigned_reason || null,
        qualifies: check.valid,
        reason_code: check.valid ? null : check.error_code,
        disqualify_reason: check.valid ? null : check.message,
        missing_amount_paise: check.valid ? 0 : check.missing_amount_paise || 0,
        preview_discount_paise: check.valid
          ? check.pricing.coupon_discount_paise + check.pricing.shipping_discount_paise
          : 0,
      };
    })
  );

  // Qualifying coupons first, highest savings first
  results.sort((a, b) => {
    if (a.qualifies !== b.qualifies) return a.qualifies ? -1 : 1;
    return b.preview_discount_paise - a.preview_discount_paise;
  });

  return {
    coupons: results,
    auto_select_best: settings.auto_select_best_coupon,
    schema_missing: false,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Atomic RPC Wrappers (graceful if migration not yet run)
 * ────────────────────────────────────────────────────────────────────────── */

export async function reserveCouponForOrder(params: {
  couponId: string;
  customerId: string;
  orderId: string;
  appliedCode: string;
  discountPaise: number;
  shippingDiscountPaise: number;
  assignmentId?: string | null;
  expiresAt?: string | null;
}): Promise<{ ok: boolean; error?: string; reservation_id?: string }> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("reserve_coupon_for_order", {
    p_coupon_id: params.couponId,
    p_customer_id: params.customerId,
    p_order_id: params.orderId,
    p_applied_code: params.appliedCode,
    p_discount_paise: params.discountPaise,
    p_shipping_discount_paise: params.shippingDiscountPaise,
    p_assignment_id: params.assignmentId || null,
    p_expires_at: params.expiresAt || null,
  });

  if (error) {
    if (isMissingCouponSchemaError(error)) {
      return { ok: false, error: "Coupon database migration is not yet applied." };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true, reservation_id: (data as { reservation_id?: string } | null)?.reservation_id };
}

export async function confirmCouponRedemption(orderId: string): Promise<void> {
  const service = createServiceClient();
  const { error } = await service.rpc("confirm_coupon_redemption", { p_order_id: orderId });
  if (error && !isMissingCouponSchemaError(error)) {
    console.error("[coupons] confirm_coupon_redemption failed:", error.message, { orderId });
  }
}

export async function releaseCouponReservation(
  orderId: string,
  targetStatus: "RELEASED" | "EXPIRED" = "RELEASED",
  reason = "released"
): Promise<void> {
  const service = createServiceClient();
  const { error } = await service.rpc("release_coupon_reservation", {
    p_order_id: orderId,
    p_target_status: targetStatus,
    p_reason: reason,
  });
  if (error && !isMissingCouponSchemaError(error)) {
    console.error("[coupons] release_coupon_reservation failed:", error.message, { orderId });
  }
}

export async function expireCouponReservations(limit = 100): Promise<number> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("expire_coupon_reservations", { p_limit: limit });
  if (error) {
    if (!isMissingCouponSchemaError(error)) {
      console.error("[coupons] expire_coupon_reservations failed:", error.message);
    }
    return 0;
  }
  return typeof data === "number" ? data : 0;
}

export async function handleCouponOrderReversal(
  orderId: string,
  isFullRefund = false,
  refundedPaise = 0
): Promise<void> {
  const service = createServiceClient();
  const { error } = await service.rpc("handle_coupon_order_reversal", {
    p_order_id: orderId,
    p_is_full_refund: isFullRefund,
    p_refunded_paise: refundedPaise,
  });
  if (error && !isMissingCouponSchemaError(error)) {
    console.error("[coupons] handle_coupon_order_reversal failed:", error.message, { orderId });
  }
}

/* ──────────────────────────────────────────────────────────────────────────
 * Idempotent Automated Reward Assignment Engine
 * ────────────────────────────────────────────────────────────────────────── */

function generatePersonalizedCode(prefix = "MGK"): string {
  const clean = prefix.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6) || "MGK";
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${clean}-${rand}`;
}

const DEFAULT_TEMPLATES: Record<string, { title: string; message: (code: string) => string }> = {
  new_customer: {
    title: "Welcome to MGK GOLD!",
    message: (code) => `Welcome to MGK GOLD! Enjoy your exclusive welcome offer with code ${code}.`,
  },
  order_completed: {
    title: "You unlocked a reward!",
    message: (code) => `Congratulations! You have unlocked a special customer reward. Use code ${code}.`,
  },
  spending_milestone: {
    title: "Milestone reward unlocked!",
    message: (code) => `Thank you for shopping with MGK GOLD! Use your milestone reward code ${code}.`,
  },
  loyalty_milestone: {
    title: "Loyalty reward unlocked!",
    message: (code) => `You reached a loyalty milestone! Redeem your exclusive code ${code}.`,
  },
  birthday: {
    title: "Happy Birthday from MGK GOLD!",
    message: (code) => `Celebrate your birthday with a special MGK GOLD offer! Use code ${code}.`,
  },
  inactive_customer: {
    title: "We miss you at MGK GOLD!",
    message: (code) => `We miss you! Here is a special offer for your next purchase: ${code}.`,
  },
};

export async function processAutomationEvent(params: {
  triggerEvent:
    | "new_customer"
    | "order_completed"
    | "spending_milestone"
    | "inactive_customer"
    | "birthday"
    | "loyalty_milestone";
  customerId: string;
  eventKey: string;
}): Promise<number> {
  const service = createServiceClient();
  const { data: rules, error } = await service
    .from("coupon_automation_rules")
    .select("*, coupon:coupons(id, code, name, is_active, status, expires_at)")
    .eq("trigger_event", params.triggerEvent)
    .eq("is_active", true);

  if (error || !rules?.length) {
    return 0;
  }

  const ctx = await loadCustomerStatsContext(params.customerId, []);
  let assignedCount = 0;

  for (const rule of rules) {
    const coupon = (rule as { coupon?: { id: string; code: string; name?: string | null; is_active: boolean; status: string; expires_at: string | null } | null }).coupon;
    if (!coupon || !coupon.is_active || coupon.status !== "active") continue;

    // 1. Check max triggers per customer
    const { count: priorCount } = await service
      .from("coupon_automation_events")
      .select("id", { count: "exact", head: true })
      .eq("rule_id", rule.id)
      .eq("customer_id", params.customerId)
      .eq("status", "processed");
    if ((priorCount || 0) >= Number(rule.max_triggers_per_customer || 1)) {
      continue;
    }

    // 2. Evaluate structured JSON rule conditions
    const ruleEval = evaluateEligibilityRules(rule.conditions as EligibilityRuleSet | null, ctx);
    if (!ruleEval.eligible) continue;

    // 3. Idempotent event lock (unique rule_id + event_key)
    const { data: evRow, error: evErr } = await service
      .from("coupon_automation_events")
      .insert({
        rule_id: rule.id,
        customer_id: params.customerId,
        event_key: params.eventKey,
        trigger_event: params.triggerEvent,
        status: "processed",
      })
      .select("id")
      .maybeSingle();

    if (evErr) {
      if (evErr.code === "23505") continue; // Already processed idempotently
      continue;
    }

    // 4. Create personalized assignment
    const code = rule.assign_unique_code
      ? generatePersonalizedCode(rule.code_prefix || "MGK")
      : `${coupon.code}-${params.customerId.slice(0, 6).toUpperCase()}`;

    const expiresAt = rule.assignment_expiry_days
      ? new Date(Date.now() + Number(rule.assignment_expiry_days) * 86_400_000).toISOString()
      : coupon.expires_at;

    const { data: assignment, error: assignErr } = await service
      .from("coupon_assignments")
      .insert({
        coupon_id: coupon.id,
        customer_id: params.customerId,
        assigned_code: code,
        assigned_reason: rule.name,
        campaign_id: rule.campaign_id || null,
        status: "available",
        expires_at: expiresAt,
      })
      .select("id")
      .maybeSingle();

    if (assignErr || !assignment) {
      if (evRow?.id) {
        await service
          .from("coupon_automation_events")
          .update({ status: "failed", details: { error: assignErr?.message || "Assignment failed" } })
          .eq("id", evRow.id);
      }
      continue;
    }

    if (evRow?.id) {
      await service
        .from("coupon_automation_events")
        .update({ assignment_id: assignment.id })
        .eq("id", evRow.id);
    }

    // 5. Optional deduped in-app notification
    if (rule.notify_customer) {
      const tpl = DEFAULT_TEMPLATES[params.triggerEvent] || {
        title: "Special MGK GOLD offer",
        message: (c: string) => `You received an exclusive MGK GOLD coupon: ${c}`,
      };
      const customMsg = rule.notification_template
        ? String(rule.notification_template).replace(/\{\{code\}\}/g, code)
        : tpl.message(code);

      await service
        .from("promotion_notifications")
        .insert({
          customer_id: params.customerId,
          coupon_id: coupon.id,
          assignment_id: assignment.id,
          channel: "in_app",
          template_key: params.triggerEvent,
          title: tpl.title,
          message: customMsg,
          dedupe_key: `auto:${rule.id}:${params.eventKey}`,
          status: "sent",
        })
        .then(() => undefined, () => undefined);
    }

    assignedCount += 1;
  }

  return assignedCount;
}

/**
 * Trigger order-related reward automations without blocking customer response.
 */
export function triggerOrderCompletionAutomations(customerId: string, orderId: string) {
  void Promise.all([
    processAutomationEvent({
      triggerEvent: "order_completed",
      customerId,
      eventKey: `order_completed:${orderId}`,
    }),
    processAutomationEvent({
      triggerEvent: "spending_milestone",
      customerId,
      eventKey: `spending_milestone:${orderId}`,
    }),
    processAutomationEvent({
      triggerEvent: "loyalty_milestone",
      customerId,
      eventKey: `loyalty_milestone:${orderId}`,
    }),
  ]).catch((err) => {
    console.error("[coupons] order automation failed:", err instanceof Error ? err.message : String(err));
  });
}

let lastScheduledSweepAt = 0;

/**
 * Periodic sweep for birthday & inactive_customer rules (runs at most once per hour).
 */
export async function runScheduledAutomationsIfDue(): Promise<void> {
  if (Date.now() - lastScheduledSweepAt < 3_600_000) return;
  lastScheduledSweepAt = Date.now();
  try {
    await runScheduledAutomations();
  } catch (err) {
    console.error("[coupons] scheduled automation sweep failed:", err instanceof Error ? err.message : String(err));
  }
}

export async function runScheduledAutomations(): Promise<{ birthday: number; inactive: number }> {
  const service = createServiceClient();
  const { data: activeRules, error } = await service
    .from("coupon_automation_rules")
    .select("id, trigger_event")
    .in("trigger_event", ["birthday", "inactive_customer"])
    .eq("is_active", true);

  if (error || !activeRules?.length) return { birthday: 0, inactive: 0 };

  const hasBirthday = activeRules.some((r) => r.trigger_event === "birthday");
  const hasInactive = activeRules.some((r) => r.trigger_event === "inactive_customer");

  const { data: profiles } = await service
    .from("profiles")
    .select("id, birth_date")
    .eq("role", "customer")
    .limit(500);

  const now = new Date();
  const yearMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const todayMonth = now.getUTCMonth() + 1;
  const todayDay = now.getUTCDate();

  let birthday = 0;
  let inactive = 0;

  for (const p of profiles || []) {
    if (hasBirthday && p.birth_date) {
      const [, mm, dd] = String(p.birth_date).split("-").map(Number);
      if (mm === todayMonth && dd === todayDay) {
        birthday += await processAutomationEvent({
          triggerEvent: "birthday",
          customerId: p.id,
          eventKey: `birthday:${p.id}:${now.getUTCFullYear()}`,
        });
      }
    }
    if (hasInactive) {
      inactive += await processAutomationEvent({
        triggerEvent: "inactive_customer",
        customerId: p.id,
        eventKey: `inactive:${p.id}:${yearMonth}`,
      });
    }
  }

  return { birthday, inactive };
}
