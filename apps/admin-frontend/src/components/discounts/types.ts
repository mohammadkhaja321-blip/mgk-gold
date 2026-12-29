export type DiscountType =
  | "percentage"
  | "fixed"
  | "free_shipping"
  | "product_discount"
  | "category_discount";

export type RuleCondition = {
  field: string;
  op: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in" | "not_in" | "contains";
  value: unknown;
};

export type RuleSet = {
  operator: "AND" | "OR";
  conditions: RuleCondition[];
};

export type CampaignItem = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
  timezone: string;
  total_budget_paise: number | null;
  spent_budget_paise: number;
  reserved_budget_paise: number;
  total_redemption_limit: number | null;
  current_redemption_count: number;
  reserved_redemption_count: number;
  mutually_exclusive: boolean;
  notifications_enabled: boolean;
  notification_template: string | null;
  created_at: string;
};

export type CouponItem = {
  id: string;
  campaign_id: string | null;
  code: string;
  name: string | null;
  description: string | null;
  internal_campaign_name: string | null;
  admin_notes: string | null;
  banner_url: string | null;
  terms_text: string | null;
  coupon_type: "public" | "private" | "customer_specific" | "auto_assigned";
  case_sensitive: boolean;
  discount_type: DiscountType;
  discount_value: number;
  calculation_base: "eligible_subtotal" | "cart_subtotal" | "shipping";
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
  starts_at: string | null;
  expires_at: string | null;
  timezone: string;
  eligibility_rules: RuleSet | null;
  product_restrictions: {
    mode: "all" | "include" | "exclude";
    include_ids?: string[];
    exclude_ids?: string[];
    exclude_discounted?: boolean;
  } | null;
  category_restrictions: {
    mode: "all" | "include" | "exclude";
    include_ids?: string[];
    exclude_ids?: string[];
  } | null;
  collection_restrictions: { include_ids?: string[] } | null;
  payment_method_restrictions: string[] | null;
  stacking_rules: {
    allow_with_payment_offer?: boolean;
    allow_multiple_coupons?: boolean;
    allow_with_shipping?: boolean;
    mutually_exclusive_campaign_ids?: string[];
  } | null;
  status: string;
  is_active: boolean;
  total_applied_count?: number;
  total_failed_count?: number;
  created_at: string;
  campaign?: { id: string; name: string; status: string } | null;
};

export type CatalogOptions = {
  products: { id: string; name: string; sku: string; price: number; category_id: string | null }[];
  categories: { id: string; name: string; slug: string }[];
  collections: { id: string; name: string; slug: string }[];
};

export function paiseToINR(paise: number | null | undefined): string {
  const r = Number(paise || 0) / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: r % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(r);
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case "active":
    case "redeemed":
    case "available":
    case "processed":
      return "badge badge-ok";
    case "scheduled":
    case "reserved":
    case "paused":
    case "partially_refunded":
      return "badge badge-warn";
    case "expired":
    case "disabled":
    case "revoked":
    case "cancelled":
    case "failed":
    case "refunded":
      return "badge badge-danger";
    default:
      return "badge badge-muted";
  }
}

export function discountLabel(c: { discount_type: string; discount_value: number; max_discount_paise?: number | null }): string {
  if (c.discount_type === "free_shipping") return "Free Shipping";
  if (c.discount_type === "fixed") return `₹${Number(c.discount_value).toLocaleString("en-IN")} OFF`;
  const cap = c.max_discount_paise ? ` (up to ${paiseToINR(c.max_discount_paise)})` : "";
  return `${Number(c.discount_value)}% OFF${cap}`;
}

export const ELIGIBILITY_FIELDS = [
  { key: "is_new_customer", label: "New Customer (no orders yet)", type: "boolean" },
  { key: "completed_orders", label: "Completed Orders Count", type: "number" },
  { key: "lifetime_spent", label: "Lifetime Spending (₹)", type: "number" },
  { key: "days_since_last_order", label: "Days Since Last Order", type: "number" },
  { key: "customer_group", label: "Customer Group (e.g. VIP)", type: "text" },
  { key: "has_birth_date", label: "Birthday Profile Completed", type: "boolean" },
  { key: "cart_subtotal", label: "Cart Subtotal (₹)", type: "number" },
  { key: "cart_item_count", label: "Cart Item Count", type: "number" },
] as const;
