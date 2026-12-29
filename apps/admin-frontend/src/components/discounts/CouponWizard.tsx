"use client";

import { useState } from "react";
import { Plus, Trash2, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { api } from "@/lib/api";
import {
  ELIGIBILITY_FIELDS,
  type CampaignItem,
  type CatalogOptions,
  type CouponItem,
  type DiscountType,
  type RuleCondition,
} from "./types";

const STEPS = [
  "Basic Info",
  "Discount",
  "Validity & Limits",
  "Products & Categories",
  "Customer Rules",
  "Payment",
  "Assignment & Review",
] as const;

export default function CouponWizard({
  initial,
  campaigns,
  catalog,
  onSaved,
  onCancel,
}: {
  initial?: CouponItem | null;
  campaigns: CampaignItem[];
  catalog: CatalogOptions;
  onSaved: (msg: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [productSearch, setProductSearch] = useState("");

  const [form, setForm] = useState({
    name: initial?.name || "",
    code: initial?.code || "",
    auto_generate_code: !initial,
    code_prefix: "MGK",
    description: initial?.description || "",
    internal_campaign_name: initial?.internal_campaign_name || "",
    campaign_id: initial?.campaign_id || "",
    admin_notes: initial?.admin_notes || "",
    banner_url: initial?.banner_url || "",
    terms_text: initial?.terms_text || "",
    coupon_type: (initial?.coupon_type || "public") as CouponItem["coupon_type"],
    case_sensitive: initial?.case_sensitive ?? false,
    discount_type: (initial?.discount_type || "percentage") as DiscountType,
    discount_value: String(initial?.discount_value ?? 10),
    calculation_base: (initial?.calculation_base || "eligible_subtotal") as CouponItem["calculation_base"],
    max_discount_rupees: initial?.max_discount_paise != null ? String(initial.max_discount_paise / 100) : initial?.max_discount_amount != null ? String(initial.max_discount_amount) : "",
    min_order_rupees: initial?.min_order_paise != null ? String(initial.min_order_paise / 100) : initial?.min_order_amount != null ? String(initial.min_order_amount) : "",
    min_item_quantity: String(initial?.min_item_quantity ?? 0),
    usage_limit: initial?.usage_limit != null ? String(initial.usage_limit) : "",
    per_customer_usage_limit: initial?.per_customer_usage_limit != null ? String(initial.per_customer_usage_limit) : "1",
    max_budget_rupees: initial?.max_budget_paise != null ? String(initial.max_budget_paise / 100) : "",
    starts_at: initial?.starts_at ? initial.starts_at.slice(0, 16) : "",
    expires_at: initial?.expires_at ? initial.expires_at.slice(0, 16) : "",
    timezone: initial?.timezone || "Asia/Kolkata",
    status: initial?.status || "active",
    prod_mode: (initial?.product_restrictions?.mode || "all") as "all" | "include" | "exclude",
    prod_include: initial?.product_restrictions?.include_ids || [],
    prod_exclude: initial?.product_restrictions?.exclude_ids || [],
    exclude_discounted: initial?.product_restrictions?.exclude_discounted ?? false,
    cat_mode: (initial?.category_restrictions?.mode || "all") as "all" | "include" | "exclude",
    cat_include: initial?.category_restrictions?.include_ids || [],
    cat_exclude: initial?.category_restrictions?.exclude_ids || [],
    col_include: initial?.collection_restrictions?.include_ids || [],
    rule_operator: (initial?.eligibility_rules?.operator || "AND") as "AND" | "OR",
    conditions: (initial?.eligibility_rules?.conditions || []) as RuleCondition[],
    pay_razorpay: initial?.payment_method_restrictions ? initial.payment_method_restrictions.includes("razorpay") : true,
    pay_cod: initial?.payment_method_restrictions ? initial.payment_method_restrictions.includes("cod") : true,
    allow_with_payment_offer: initial?.stacking_rules?.allow_with_payment_offer ?? false,
    allow_with_shipping: initial?.stacking_rules?.allow_with_shipping ?? true,
  });

  function toggleId(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  function addCondition() {
    setForm((f) => ({
      ...f,
      conditions: [...f.conditions, { field: "completed_orders", op: "gte", value: 1 }],
    }));
  }

  function updateCondition(idx: number, patch: Partial<RuleCondition>) {
    setForm((f) => ({
      ...f,
      conditions: f.conditions.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  }

  async function save() {
    setError("");
    if (!form.name.trim()) {
      setError("Coupon name is required.");
      setStep(0);
      return;
    }
    if (!form.auto_generate_code && form.code.trim().length < 3) {
      setError("Enter a coupon code of at least 3 characters or enable auto-generate.");
      setStep(0);
      return;
    }
    const methods: ("razorpay" | "cod")[] = [];
    if (form.pay_razorpay) methods.push("razorpay");
    if (form.pay_cod) methods.push("cod");
    if (methods.length === 0) {
      setError("Select at least one payment method.");
      setStep(5);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        campaign_id: form.campaign_id || null,
        name: form.name.trim(),
        code: form.auto_generate_code ? undefined : form.code.trim().toUpperCase(),
        auto_generate_code: form.auto_generate_code,
        code_prefix: form.code_prefix.trim() || "MGK",
        description: form.description || null,
        internal_campaign_name: form.internal_campaign_name || null,
        admin_notes: form.admin_notes || null,
        banner_url: form.banner_url || null,
        terms_text: form.terms_text || null,
        coupon_type: form.coupon_type,
        case_sensitive: form.case_sensitive,
        discount_type: form.discount_type,
        discount_value: form.discount_type === "free_shipping" ? 0 : Number(form.discount_value || 0),
        calculation_base: form.discount_type === "free_shipping" ? "shipping" : form.calculation_base,
        max_discount_rupees: form.max_discount_rupees ? Number(form.max_discount_rupees) : null,
        min_order_rupees: form.min_order_rupees ? Number(form.min_order_rupees) : null,
        min_item_quantity: Number(form.min_item_quantity || 0),
        usage_limit: form.usage_limit ? Number(form.usage_limit) : null,
        per_customer_usage_limit: form.per_customer_usage_limit ? Number(form.per_customer_usage_limit) : null,
        max_budget_rupees: form.max_budget_rupees ? Number(form.max_budget_rupees) : null,
        starts_at: form.starts_at ? new Date(form.starts_at).toISOString() : null,
        expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
        timezone: form.timezone,
        status: form.status,
        eligibility_rules: {
          operator: form.rule_operator,
          conditions: form.conditions,
        },
        product_restrictions: {
          mode: form.prod_mode,
          include_ids: form.prod_include,
          exclude_ids: form.prod_exclude,
          exclude_discounted: form.exclude_discounted,
        },
        category_restrictions: {
          mode: form.cat_mode,
          include_ids: form.cat_include,
          exclude_ids: form.cat_exclude,
        },
        collection_restrictions: {
          include_ids: form.col_include,
        },
        payment_method_restrictions: methods,
        stacking_rules: {
          allow_with_payment_offer: form.allow_with_payment_offer,
          allow_multiple_coupons: false,
          allow_with_shipping: form.allow_with_shipping,
          mutually_exclusive_campaign_ids: [],
        },
      };

      if (initial) {
        await api(`/api/coupons/${initial.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        onSaved(`Coupon "${form.name}" updated.`);
      } else {
        const created = await api<CouponItem>("/api/coupons", { method: "POST", body: JSON.stringify(payload) });
        onSaved(`Coupon "${created.code}" created successfully.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save coupon");
    } finally {
      setSaving(false);
    }
  }

  const filteredProducts = catalog.products.filter(
    (p) => !productSearch.trim() || `${p.name} ${p.sku}`.toLowerCase().includes(productSearch.toLowerCase())
  );

  return (
    <div className="card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "#ece7dc" }}>
        <h2 className="text-xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
          {initial ? `Edit Coupon: ${initial.code}` : "Create New Coupon"}
        </h2>
        <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={onCancel}>
          Cancel
        </button>
      </div>

      {/* Step Indicator */}
      <div className="flex flex-wrap gap-1.5">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            type="button"
            onClick={() => setStep(idx)}
            className="text-xs px-3 py-1.5 rounded-full font-semibold transition"
            style={{
              background: step === idx ? "#c08f2e" : idx < step ? "#ecfdf3" : "#f5f5f4",
              color: step === idx ? "#ffffff" : idx < step ? "#067647" : "#57534e",
            }}
          >
            {idx + 1}. {label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-lg p-3 text-sm" style={{ background: "#fef3f2", color: "var(--color-danger)", border: "1px solid #fecdca" }}>{error}</div>}

      {/* Step 0: Basic Info */}
      {step === 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold block mb-1">Coupon Name *</label>
            <input className="field" placeholder="e.g. Diwali Gold Festival 10%" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Campaign (Optional)</label>
            <select className="field" value={form.campaign_id} onChange={(e) => setForm({ ...form, campaign_id: e.target.value })}>
              <option value="">No linked campaign</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.status})</option>)}
            </select>
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.auto_generate_code} onChange={(e) => setForm({ ...form, auto_generate_code: e.target.checked })} />
              Auto-generate unique code
            </label>
            {form.auto_generate_code ? (
              <div className="w-40">
                <input className="field text-sm uppercase" placeholder="Prefix (MGK)" value={form.code_prefix} onChange={(e) => setForm({ ...form, code_prefix: e.target.value.toUpperCase() })} />
              </div>
            ) : (
              <div className="flex-1 min-w-[200px]">
                <input className="field font-mono uppercase" placeholder="e.g. WELCOME10" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
              </div>
            )}
            <label className="flex items-center gap-2 text-xs opacity-80">
              <input type="checkbox" checked={form.case_sensitive} onChange={(e) => setForm({ ...form, case_sensitive: e.target.checked })} />
              Case-sensitive
            </label>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Coupon Visibility Type</label>
            <select className="field" value={form.coupon_type} onChange={(e) => setForm({ ...form, coupon_type: e.target.value as CouponItem["coupon_type"] })}>
              <option value="public">Public (visible in Available Coupons)</option>
              <option value="private">Private (code required, assigned only)</option>
              <option value="customer_specific">Customer-Specific (assigned only)</option>
              <option value="auto_assigned">Auto-Assigned (rewards/automation)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Internal Campaign Label</label>
            <input className="field" placeholder="e.g. Q4 Bridal Promo" value={form.internal_campaign_name} onChange={(e) => setForm({ ...form, internal_campaign_name: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-semibold block mb-1">Customer-Facing Description</label>
            <textarea className="field" rows={2} placeholder="Get 10% off your bridal jewellery order." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-semibold block mb-1">Terms & Conditions</label>
            <textarea className="field" rows={2} placeholder="Valid once per customer on orders above ₹1,500." value={form.terms_text} onChange={(e) => setForm({ ...form, terms_text: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-semibold block mb-1">Admin Notes (Internal Only)</label>
            <input className="field" placeholder="Budget approved by marketing." value={form.admin_notes} onChange={(e) => setForm({ ...form, admin_notes: e.target.value })} />
          </div>
        </div>
      )}

      {/* Step 1: Discount Configuration */}
      {step === 1 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold block mb-1">Discount Type</label>
            <select className="field" value={form.discount_type} onChange={(e) => setForm({ ...form, discount_type: e.target.value as DiscountType })}>
              <option value="percentage">Percentage Discount (%)</option>
              <option value="fixed">Fixed Amount Discount (₹)</option>
              <option value="free_shipping">Free Shipping</option>
              <option value="product_discount">Product-Specific Discount (%)</option>
              <option value="category_discount">Category-Specific Discount (%)</option>
            </select>
          </div>
          {form.discount_type !== "free_shipping" && (
            <div>
              <label className="text-xs font-semibold block mb-1">
                {form.discount_type === "fixed" ? "Discount Value (₹)" : "Discount Percentage (%)"}
              </label>
              <input type="number" min="0" step="0.01" className="field" value={form.discount_value} onChange={(e) => setForm({ ...form, discount_value: e.target.value })} />
            </div>
          )}
          <div>
            <label className="text-xs font-semibold block mb-1">Calculation Base</label>
            <select className="field" value={form.calculation_base} onChange={(e) => setForm({ ...form, calculation_base: e.target.value as CouponItem["calculation_base"] })}>
              <option value="eligible_subtotal">Eligible product subtotal</option>
              <option value="cart_subtotal">Entire cart subtotal</option>
              <option value="shipping">Shipping charge</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Maximum Discount Cap (₹, optional)</label>
            <input type="number" min="0" className="field" placeholder="e.g. 750" value={form.max_discount_rupees} onChange={(e) => setForm({ ...form, max_discount_rupees: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Minimum Purchase Amount (₹, optional)</label>
            <input type="number" min="0" className="field" placeholder="e.g. 1500" value={form.min_order_rupees} onChange={(e) => setForm({ ...form, min_order_rupees: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Minimum Eligible Item Quantity</label>
            <input type="number" min="0" className="field" value={form.min_item_quantity} onChange={(e) => setForm({ ...form, min_item_quantity: e.target.value })} />
          </div>
        </div>
      )}

      {/* Step 2: Validity & Limits */}
      {step === 2 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-semibold block mb-1">Start Date & Time</label>
            <input type="datetime-local" className="field" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Expiry Date & Time</label>
            <input type="datetime-local" className="field" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Total Global Redemption Limit (blank = unlimited)</label>
            <input type="number" min="1" className="field" placeholder="e.g. 100" value={form.usage_limit} onChange={(e) => setForm({ ...form, usage_limit: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Max Redemptions Per Customer</label>
            <input type="number" min="1" className="field" placeholder="e.g. 1" value={form.per_customer_usage_limit} onChange={(e) => setForm({ ...form, per_customer_usage_limit: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Max Discount Budget (₹, optional)</label>
            <input type="number" min="0" className="field" placeholder="e.g. 50000" value={form.max_budget_rupees} onChange={(e) => setForm({ ...form, max_budget_rupees: e.target.value })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Status</label>
            <select className="field" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="scheduled">Scheduled</option>
              <option value="draft">Draft</option>
              <option value="paused">Paused</option>
              <option value="disabled">Disabled</option>
            </select>
          </div>
        </div>
      )}

      {/* Step 3: Product / Category / Collection Restrictions */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold block mb-1">Product Scope</label>
              <select className="field" value={form.prod_mode} onChange={(e) => setForm({ ...form, prod_mode: e.target.value as "all" | "include" | "exclude" })}>
                <option value="all">All products</option>
                <option value="include">Only selected products</option>
                <option value="exclude">Exclude selected products</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold block mb-1">Category Scope</label>
              <select className="field" value={form.cat_mode} onChange={(e) => setForm({ ...form, cat_mode: e.target.value as "all" | "include" | "exclude" })}>
                <option value="all">All categories</option>
                <option value="include">Only selected categories</option>
                <option value="exclude">Exclude selected categories</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.exclude_discounted} onChange={(e) => setForm({ ...form, exclude_discounted: e.target.checked })} />
            Exclude already discounted products (where original price &gt; sale price)
          </label>

          {form.cat_mode !== "all" && (
            <div>
              <div className="text-xs font-semibold mb-2">
                {form.cat_mode === "include" ? "Include Categories" : "Exclude Categories"}
              </div>
              <div className="flex flex-wrap gap-2">
                {catalog.categories.map((cat) => {
                  const target = form.cat_mode === "include" ? form.cat_include : form.cat_exclude;
                  const selected = target.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setForm((f) =>
                          f.cat_mode === "include"
                            ? { ...f, cat_include: toggleId(f.cat_include, cat.id) }
                            : { ...f, cat_exclude: toggleId(f.cat_exclude, cat.id) }
                        )
                      }
                      className="text-xs px-3 py-1.5 rounded-full border"
                      style={{
                        borderColor: selected ? "#c08f2e" : "#d9d3c6",
                        background: selected ? "#fef7e0" : "#fff",
                      }}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {form.prod_mode !== "all" && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-xs font-semibold">
                  {form.prod_mode === "include" ? "Select Eligible Products" : "Select Excluded Products"}
                </div>
                <input className="field py-1 text-xs w-56" placeholder="Search product or SKU..." value={productSearch} onChange={(e) => setProductSearch(e.target.value)} />
              </div>
              <div className="max-h-48 overflow-auto border rounded-xl p-2 space-y-1" style={{ borderColor: "#ece7dc" }}>
                {filteredProducts.map((p) => {
                  const list = form.prod_mode === "include" ? form.prod_include : form.prod_exclude;
                  const checked = list.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center justify-between gap-2 px-2 py-1 text-xs rounded hover:bg-stone-50 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setForm((f) =>
                              f.prod_mode === "include"
                                ? { ...f, prod_include: toggleId(f.prod_include, p.id) }
                                : { ...f, prod_exclude: toggleId(f.prod_exclude, p.id) }
                            )
                          }
                        />
                        {p.name} <span className="opacity-50">({p.sku})</span>
                      </span>
                      <span>₹{p.price}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 4: Customer Eligibility Rule Builder */}
      {step === 4 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm">
              <span>Match</span>
              <select className="field py-1 w-24 text-xs" value={form.rule_operator} onChange={(e) => setForm({ ...form, rule_operator: e.target.value as "AND" | "OR" })}>
                <option value="AND">ALL (AND)</option>
                <option value="OR">ANY (OR)</option>
              </select>
              <span>of the following customer rules (leave empty for all customers):</span>
            </div>
            <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={addCondition}>
              <Plus size={14} /> Add Rule
            </button>
          </div>
          {form.conditions.length === 0 ? (
            <p className="text-sm opacity-60">Eligible for all customers.</p>
          ) : (
            <div className="space-y-2">
              {form.conditions.map((cond, idx) => {
                const fieldMeta = ELIGIBILITY_FIELDS.find((f) => f.key === cond.field);
                return (
                  <div key={idx} className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border" style={{ borderColor: "#ece7dc" }}>
                    <select className="field py-1.5 text-xs flex-1 min-w-[180px]" value={cond.field} onChange={(e) => updateCondition(idx, { field: e.target.value })}>
                      {ELIGIBILITY_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                    <select className="field py-1.5 text-xs w-28" value={cond.op} onChange={(e) => updateCondition(idx, { op: e.target.value as RuleCondition["op"] })}>
                      <option value="eq">=</option>
                      <option value="neq">≠</option>
                      <option value="gte">≥</option>
                      <option value="gt">&gt;</option>
                      <option value="lte">≤</option>
                      <option value="lt">&lt;</option>
                    </select>
                    {fieldMeta?.type === "boolean" ? (
                      <select
                        className="field py-1.5 text-xs w-28"
                        value={String(cond.value)}
                        onChange={(e) => updateCondition(idx, { value: e.target.value === "true" })}
                      >
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                      </select>
                    ) : (
                      <input
                        type={fieldMeta?.type === "number" ? "number" : "text"}
                        className="field py-1.5 text-xs w-36"
                        value={String(cond.value ?? "")}
                        onChange={(e) =>
                          updateCondition(idx, {
                            value: fieldMeta?.type === "number" ? Number(e.target.value) : e.target.value,
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="btn btn-danger text-xs py-1.5 px-2"
                      onClick={() => setForm((f) => ({ ...f, conditions: f.conditions.filter((_, i) => i !== idx) }))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Step 5: Payment Method Restrictions */}
      {step === 5 && (
        <div className="space-y-3">
          <p className="text-sm opacity-75">Choose which payment methods are allowed to redeem this coupon:</p>
          <label className="flex items-center gap-3 p-3 rounded-xl border cursor-pointer" style={{ borderColor: "#ece7dc" }}>
            <input type="checkbox" checked={form.pay_razorpay} onChange={(e) => setForm({ ...form, pay_razorpay: e.target.checked })} />
            <div>
              <div className="font-semibold text-sm">Razorpay Online Payments</div>
              <div className="text-xs opacity-60">UPI, Cards, Netbanking, Wallets</div>
            </div>
          </label>
          <label className="flex items-center gap-3 p-3 rounded-xl border cursor-pointer" style={{ borderColor: "#ece7dc" }}>
            <input type="checkbox" checked={form.pay_cod} onChange={(e) => setForm({ ...form, pay_cod: e.target.checked })} />
            <div>
              <div className="font-semibold text-sm">Cash on Delivery (COD)</div>
              <div className="text-xs opacity-60">Discount applied on checkout total and verified server-side</div>
            </div>
          </label>
        </div>
      )}

      {/* Step 6: Stacking & Final Review */}
      {step === 6 && (
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.allow_with_payment_offer} onChange={(e) => setForm({ ...form, allow_with_payment_offer: e.target.checked })} />
              Allow combining with the global Razorpay instant payment offer
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.allow_with_shipping} onChange={(e) => setForm({ ...form, allow_with_shipping: e.target.checked })} />
              Allow combining with free shipping threshold
            </label>
          </div>
          <div className="rounded-xl p-4 text-sm space-y-1.5" style={{ background: "#faf8f3", border: "1px solid #ece7dc" }}>
            <div className="font-bold">Summary</div>
            <div>Name: <strong>{form.name || "—"}</strong></div>
            <div>Code: <strong className="font-mono">{form.auto_generate_code ? `Auto (${form.code_prefix}-XXXXXX)` : form.code || "—"}</strong></div>
            <div>Discount: <strong>{form.discount_type === "free_shipping" ? "Free Shipping" : form.discount_type === "fixed" ? `₹${form.discount_value}` : `${form.discount_value}%`}</strong>{form.max_discount_rupees ? ` (cap ₹${form.max_discount_rupees})` : ""}</div>
            <div>Min Order: <strong>{form.min_order_rupees ? `₹${form.min_order_rupees}` : "None"}</strong></div>
            <div>Type: <strong>{form.coupon_type}</strong> · Status: <strong>{form.status}</strong></div>
            <div>Customer Rules: <strong>{form.conditions.length} condition(s) ({form.rule_operator})</strong></div>
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between border-t pt-4" style={{ borderColor: "#ece7dc" }}>
        <button type="button" className="btn btn-ghost text-sm" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          <ArrowLeft size={16} /> Back
        </button>
        {step < STEPS.length - 1 ? (
          <button type="button" className="btn btn-primary text-sm" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
            Next <ArrowRight size={16} />
          </button>
        ) : (
          <button type="button" className="btn btn-primary text-sm" disabled={saving} onClick={save}>
            <Check size={16} /> {saving ? "Saving…" : initial ? "Update Coupon" : "Create Coupon"}
          </button>
        )}
      </div>
    </div>
  );
}
