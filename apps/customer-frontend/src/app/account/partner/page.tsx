"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Share2, Edit3, Eye, EyeOff, Shield, Bell, ChevronDown, ChevronUp } from "lucide-react";
import {
  CustomerApiError,
  clearSession,
  customerApi,
  getToken,
} from "@/lib/api";
import { formatPrice, formatPricePrecise } from "@/lib/utils";

type WithdrawalRow = {
  id: string;
  request_amount: number;
  status: string;
  payment_method?: string | null;
  transaction_reference?: string | null;
  admin_comment?: string | null;
  rejection_reason?: string | null;
  failure_reason?: string | null;
  requested_at: string;
  approved_at?: string | null;
  paid_at?: string | null;
  processed_at?: string | null;
};

type CommissionItemRow = {
  id: string;
  order_id: string;
  order_number: string;
  order_date: string;
  order_status: string | null;
  payment_status: string | null;
  product_name: string;
  quantity: number;
  gross_line_paise: number;
  eligible_line_paise: number;
  commission_source: string;
  commission_rate: number;
  commission_amount_paise: number;
  status: string;
};

type SalesOrderRow = {
  id: string;
  order_number: string;
  order_date: string;
  order_status: string;
  payment_status: string;
  order_amount: number;
  eligible_amount: number;
  products_summary: string;
  total_quantity: number;
  commission_amount: number;
  commission_status: string;
  attribution_status: string;
};

type PartnerData = {
  settings?: {
    default_commission_rate: number;
    sales_commission_type: "percentage" | "fixed";
    sales_fixed_commission_amount: number;
    visit_commission_amount: number;
    order_commission_amount: number;
    minimum_withdrawal?: number;
    attribution_window_days: number;
  } | null;
  application?: { status: string; admin_comment?: string | null } | null;
  partner?: { referral_code: string; status: string; commission_rate: number | null } | null;
  stats?: {
    visits: number;
    orders: number;
    sales: number;
    salesAmount: number;
    totalCommissionEarned: number;
    pendingCommission: number;
    approvedCommission: number;
    availableCommission: number;
    withdrawalRequested: number;
    withdrawalProcessing: number;
    totalPaid: number;
    totalRejected: number;
    totalReversed: number;
    totalEarned: number;
    visitEarnings: number;
    orderEarnings: number;
    salesEarnings: number;
    conversionRate: number;
  };
  ledger?: Array<{ id?: string; entry_type: string; amount: number; description: string; created_at: string }>;
  commissions?: Array<{
    order_id: string;
    order_number?: string;
    eligible_amount: number;
    commission_amount: number;
    commission_rate: number;
    status: string;
    payment_status?: string | null;
    created_at: string;
  }>;
  commissionItems?: CommissionItemRow[];
  salesHistory?: SalesOrderRow[];
  withdrawals?: WithdrawalRow[];
  notifications?: Array<{ id: string; title: string; message: string; is_read: boolean; created_at: string }>;
  paymentDetails?: {
    account_holder_name: string;
    bank_account_number?: string | null;
    ifsc?: string | null;
    upi_id?: string | null;
    verification_status: string;
  } | null;
};

type CommissionRatesResponse = {
  schema_missing: boolean;
  default_commission_rate: number;
  sales_commission_type: "percentage" | "fixed";
  sales_fixed_commission_amount: number;
  attribution_window_days: number;
  policy: string;
  products: Array<{
    id: string;
    name: string;
    slug: string;
    price: number;
    image_url: string | null;
    commission_source: "default" | "custom" | "fixed";
    commission_label: string;
    effective_commission_rate: number;
    estimated_earning_paise: number;
    estimated_earning: number;
  }>;
};

const initialForm = {
  full_name: "", email: "", phone: "", city: "", state: "", location_area: "",
  marketing_interest: "", interested_categories: "", promotion_channels: [] as string[],
  social_profile_url: "", website_url: "", audience_reach: "", marketing_description: "",
  additional_comments: "", terms_accepted: false,
};

const channels = ["WhatsApp", "Instagram", "Facebook", "YouTube", "Local Business", "Friends & Family", "Community", "Website/Blog", "Other"];

function withdrawalStatusInfo(status: string): { label: string; hint: string; cls: string } {
  switch (status) {
    case "pending":
      return { label: "Requested", hint: "Awaiting admin review", cls: "bg-amber-50 text-amber-800 border-amber-200" };
    case "under_review":
      return { label: "Under Review", hint: "Admin is examining the request", cls: "bg-amber-50 text-amber-800 border-amber-200" };
    case "accepted":
      return { label: "Approved", hint: "Approved and awaiting payout processing", cls: "bg-blue-50 text-blue-800 border-blue-200" };
    case "processing":
      return { label: "Processing", hint: "Payment is being processed", cls: "bg-blue-50 text-blue-800 border-blue-200" };
    case "credited":
      return { label: "Paid", hint: "Payment successfully completed", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
    case "rejected":
      return { label: "Rejected", hint: "Funds returned to available balance", cls: "bg-red-50 text-red-700 border-red-200" };
    case "failed":
      return { label: "Failed", hint: "Payout failed; funds restored", cls: "bg-red-50 text-red-700 border-red-200" };
    case "cancelled":
      return { label: "Cancelled", hint: "Request cancelled", cls: "bg-charcoal-100 text-charcoal-600 border-charcoal-200" };
    default:
      return { label: status, hint: "", cls: "bg-charcoal-100 text-charcoal-600 border-charcoal-200" };
  }
}

export default function PartnerPage() {
  const router = useRouter();
  const [data, setData] = useState<PartnerData | null>(null);
  const [rates, setRates] = useState<CommissionRatesResponse | null>(null);
  const [rateSearch, setRateSearch] = useState("");
  const [showAllRates, setShowAllRates] = useState(false);
  const [commFilter, setCommFilter] = useState("all");
  const [commSearch, setCommSearch] = useState("");
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<WithdrawalRow | null>(null);
  const [form, setForm] = useState(initialForm);
  const [payment, setPayment] = useState({ account_holder_name: "", bank_account_number: "", ifsc: "", upi_id: "" });
  const [withdrawalAmount, setWithdrawalAmount] = useState("");
  const [productPath, setProductPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [redirecting, setRedirecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editingPayment, setEditingPayment] = useState(false);

  async function load() {
    if (!getToken()) { router.replace("/login?next=/account/partner"); return; }
    try {
      const result = await customerApi<PartnerData>("/api/partners/me");
      setData(result);
      if (result.partner) {
        const commRates = await customerApi<CommissionRatesResponse>("/api/partners/commission-rates").catch(() => null);
        setRates(commRates);
      }
      if (result.paymentDetails) {
        setPayment({
          account_holder_name: result.paymentDetails.account_holder_name,
          bank_account_number: "",
          ifsc: result.paymentDetails.ifsc || "",
          upi_id: result.paymentDetails.upi_id || "",
        });
        setEditingPayment(false);
      }
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        setRedirecting(true);
        try { await clearSession(); } catch { /* ignore */ }
        router.replace("/login?next=/account/partner");
        return;
      }
      setError(err instanceof Error ? err.message : "Could not load partner account");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitApplication(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      await customerApi("/api/partners/application", { method: "POST", body: JSON.stringify(form) });
      setMessage("Your Partner Application has been submitted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Application failed");
    } finally { setSaving(false); }
  }

  async function savePayment(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try {
      await customerApi("/api/partners/payment-details", { method: "PUT", body: JSON.stringify(payment) });
      setMessage("Payment details saved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save payment details");
    } finally { setSaving(false); }
  }

  async function requestWithdrawal(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      const res = await customerApi<{ id: string; withdrawal?: WithdrawalRow }>("/api/partners/withdrawals", {
        method: "POST",
        body: JSON.stringify({ amount: Number(withdrawalAmount) }),
      });
      setWithdrawalAmount("");
      setMessage(`Withdrawal request #${String(res.id).slice(0, 8)} saved in database (${formatPricePrecise(Number(res.withdrawal?.request_amount ?? 0))}) — awaiting admin review.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Withdrawal failed");
    } finally { setSaving(false); }
  }

  async function cancelWithdrawal(id: string) {
    setSaving(true); setError(""); setMessage("");
    try {
      await customerApi(`/api/partners/withdrawals/${id}/cancel`, { method: "POST" });
      setMessage("Withdrawal cancelled and funds restored to your available balance.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel withdrawal");
    } finally { setSaving(false); }
  }

  async function markNotifRead(id: string) {
    await customerApi(`/api/partners/notifications/${id}/read`, { method: "POST" }).catch(() => null);
    setData((prev) =>
      prev
        ? { ...prev, notifications: (prev.notifications || []).map((n) => (n.id === id ? { ...n, is_read: true } : n)) }
        : prev
    );
  }

  const hasSavedPayment = !!data?.paymentDetails;
  const showPaymentForm = !hasSavedPayment || editingPayment;

  if (loading || redirecting) return <div className="mgk-container py-20 text-center text-charcoal-500">Loading partner account…</div>;
  const application = data?.application;
  const partner = data?.partner;
  const stats = data?.stats;
  const referralLink = partner ? `${typeof window !== "undefined" ? window.location.origin : ""}/?ref=${partner.referral_code}` : "";
  const rewardSettings = data?.settings;
  const minWithdrawal = Number(rewardSettings?.minimum_withdrawal ?? 100);

  const filteredRateProducts = (rates?.products || []).filter(
    (p) => !rateSearch.trim() || p.name.toLowerCase().includes(rateSearch.toLowerCase())
  );
  const visibleRateProducts = showAllRates ? filteredRateProducts : filteredRateProducts.slice(0, 5);

  const hasItemizedCommissions = (data?.commissionItems?.length || 0) > 0;
  const filteredCommItems = (data?.commissionItems || []).filter((ci) => {
    const matchStatus =
      commFilter === "all" ||
      (commFilter === "credited" ? ["available", "paid"].includes(ci.status) : commFilter === "reversed" ? ["reversed", "refunded", "cancelled"].includes(ci.status) : ci.status === commFilter);
    const matchSearch = !commSearch.trim() || `${ci.order_number} ${ci.product_name}`.toLowerCase().includes(commSearch.toLowerCase());
    return matchStatus && matchSearch;
  });

  const filteredLegacyComms = (data?.commissions || []).filter((c) => {
    const matchStatus =
      commFilter === "all" ||
      (commFilter === "credited" ? ["available", "paid"].includes(c.status) : commFilter === "reversed" ? ["reversed", "refunded", "cancelled"].includes(c.status) : c.status === commFilter);
    const matchSearch = !commSearch.trim() || `${c.order_number || c.order_id}`.toLowerCase().includes(commSearch.toLowerCase());
    return matchStatus && matchSearch;
  });

  const unreadNotifications = (data?.notifications || []).filter((n) => !n.is_read);

  return (
    <div className="py-12 bg-charcoal-50 min-h-screen">
      <div className="mgk-container max-w-5xl">
        <div className="flex items-center justify-between mb-8 gap-3 flex-wrap">
          <div>
            <Link href="/account" className="text-sm text-gold-700">← Account</Link>
            <h1 className="text-3xl font-bold text-charcoal-900 mt-2" style={{ fontFamily: "var(--font-display)" }}>
              {partner ? "Partner Dashboard" : "Become a Partner"}
            </h1>
          </div>
          {partner && (
            <button type="button" onClick={() => load()} className="mgk-btn mgk-btn-secondary text-xs">
              Refresh Balances
            </button>
          )}
        </div>

        {error && <p className="mb-4 text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2">{error}</p>}
        {message && <p className="mb-4 text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">{message}</p>}

        {!partner && !application && (
          <section className="bg-white rounded-2xl border border-charcoal-100 p-8 mb-6">
            <p className="text-lg text-charcoal-700 leading-relaxed">
              Promote MGK GOLD COVERING and earn commission on purchases made through your referral. Share your unique link with friends, customers, followers or your local network.
            </p>
            <button className="mgk-btn mgk-btn-primary mt-6" onClick={() => document.getElementById("partner-form")?.scrollIntoView({ behavior: "smooth" })}>
              Become a Partner
            </button>
          </section>
        )}

        {application && !partner && (
          <section className="bg-white rounded-2xl border border-charcoal-100 p-8 mb-6">
            <p className="text-sm text-charcoal-500">Your Partner Application has been submitted.</p>
            <p className="text-xl font-bold text-gold-700 mt-2 uppercase">{application.status === "pending" ? "Pending Review" : `Application ${application.status}`}</p>
            {application.admin_comment && <p className="mt-4 text-sm text-charcoal-600">{application.admin_comment}</p>}
          </section>
        )}

        {!partner && (!application || application.status === "rejected") && (
          <form id="partner-form" onSubmit={submitApplication} className="bg-white rounded-2xl border border-charcoal-100 p-6 grid md:grid-cols-2 gap-4">
            <h2 className="md:col-span-2 text-xl font-bold">Partner application</h2>
            {(["full_name","email","phone","city","state","location_area","marketing_interest","interested_categories","social_profile_url","website_url","audience_reach"] as const).map((key) => {
              const isUrl = key === "social_profile_url" || key === "website_url";
              return (
                <div key={key} className={key === "marketing_interest" || key === "interested_categories" ? "md:col-span-2" : ""}>
                  <label className="mgk-label">{key.replaceAll("_", " ")}</label>
                  <input
                    className="mgk-input"
                    type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
                    placeholder={key === "social_profile_url" ? "https://instagram.com/yourhandle (optional)" : key === "website_url" ? "https://yourwebsite.com (optional)" : undefined}
                    required={["full_name","email","phone"].includes(key)}
                    value={form[key]}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                  {isUrl && <p className="mt-1 text-xs text-charcoal-400">Optional — enter a full link or leave blank.</p>}
                </div>
              );
            })}
            <div className="md:col-span-2">
              <label className="mgk-label">Where will you promote MGK?</label>
              <div className="flex flex-wrap gap-3 mt-2">
                {channels.map((channel) => (
                  <label key={channel} className="text-sm flex gap-2 items-center">
                    <input type="checkbox" checked={form.promotion_channels.includes(channel)} onChange={(e) => setForm({ ...form, promotion_channels: e.target.checked ? [...form.promotion_channels, channel] : form.promotion_channels.filter((x) => x !== channel) })} />
                    {channel}
                  </label>
                ))}
              </div>
            </div>
            <div className="md:col-span-2"><label className="mgk-label">Describe how you plan to promote MGK</label><textarea className="mgk-input min-h-28" value={form.marketing_description} onChange={(e) => setForm({ ...form, marketing_description: e.target.value })} /></div>
            <label className="md:col-span-2 flex gap-2 text-sm items-start"><input type="checkbox" required checked={form.terms_accepted} onChange={(e) => setForm({ ...form, terms_accepted: e.target.checked })} />I agree to the MGK GOLD COVERING Partner Program terms and commission rules.</label>
            <button className="mgk-btn mgk-btn-primary md:col-span-2 w-fit" disabled={saving}>{saving ? "Submitting…" : "Submit Partner Application"}</button>
          </form>
        )}

        {partner && stats && (
          <>
            {unreadNotifications.length > 0 && (
              <div className="space-y-2 mb-6">
                {unreadNotifications.slice(0, 3).map((n) => (
                  <div key={n.id} className="bg-gold-50 border border-gold-200 rounded-2xl p-3.5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-sm">
                      <Bell className="w-4 h-4 text-gold-700 mt-0.5 flex-shrink-0" />
                      <div>
                        <div className="font-semibold text-charcoal-900">{n.title}</div>
                        <p className="text-xs text-charcoal-600">{n.message}</p>
                      </div>
                    </div>
                    <button type="button" onClick={() => markNotifRead(n.id)} className="text-xs font-semibold text-gold-800 hover:underline flex-shrink-0">Dismiss</button>
                  </div>
                ))}
              </div>
            )}

            {/* Referral Link Hero */}
            <section className="bg-charcoal-900 text-white rounded-2xl p-6 mb-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-widest text-gold-400">Your Referral Link</p>
                  <p className="mt-2 break-all text-sm">{referralLink}</p>
                </div>
                <div className="flex gap-2">
                  <button className="mgk-btn mgk-btn-secondary" onClick={() => { navigator.clipboard.writeText(referralLink); setMessage("Referral link copied!"); }}><Copy className="w-4 h-4" />Copy Link</button>
                  <a className="mgk-btn mgk-btn-primary" href={`https://wa.me/?text=${encodeURIComponent(`Shop MGK GOLD COVERING: ${referralLink}`)}`} target="_blank" rel="noreferrer"><Share2 className="w-4 h-4" />WhatsApp</a>
                </div>
              </div>
              <div className="mt-5 border-t border-white/10 pt-4">
                <label className="text-xs text-gold-300">Generate a product or category link</label>
                <div className="flex gap-2 mt-2">
                  <input className="mgk-input text-charcoal-900" value={productPath} onChange={(e) => setProductPath(e.target.value)} placeholder="/product/temple-item-slug" />
                  <button className="mgk-btn mgk-btn-secondary" onClick={() => { navigator.clipboard.writeText(`${typeof window !== "undefined" ? window.location.origin : ""}${productPath || "/"}?ref=${partner.referral_code}`); setMessage("Custom link copied!"); }}>Copy link</button>
                </div>
              </div>
              <Link href="/account/partner/terms" className="inline-block mt-4 text-xs text-gold-300 underline">Read Partner Program Terms</Link>
            </section>

            {/* 10-Card Financial Overview (single source of DB truth) */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
              {([
                { label: "Total Sales", value: formatPricePrecise(stats.salesAmount), sub: `${stats.sales} delivered & paid` },
                { label: "Total Commission Earned", value: formatPricePrecise(stats.totalCommissionEarned), sub: `${stats.visits} visits · ${stats.orders} orders` },
                { label: "Pending Commission", value: formatPricePrecise(stats.pendingCommission), sub: "Awaiting delivery" },
                { label: "Approved Commission", value: formatPricePrecise(stats.approvedCommission), sub: "Confirmed" },
                { label: "Available for Withdrawal", value: formatPricePrecise(stats.availableCommission), sub: "Ready to request", accent: "text-emerald-700" },
                { label: "Withdrawal Requested", value: formatPricePrecise(stats.withdrawalRequested), sub: "Awaiting review" },
                { label: "Withdrawal Processing", value: formatPricePrecise(stats.withdrawalProcessing), sub: "Approved / paying" },
                { label: "Total Commission Paid", value: formatPricePrecise(stats.totalPaid), sub: "Completed payouts", accent: "text-emerald-700" },
                { label: "Withdrawals Rejected", value: formatPricePrecise(stats.totalRejected), sub: "Returned to balance" },
                { label: "Commission Reversed", value: formatPricePrecise(stats.totalReversed), sub: "Cancelled / refunded", accent: "text-burgundy-700" },
              ] as Array<{ label: string; value: string; sub: string; accent?: string }>).map((card) => (
                <div key={card.label} className="bg-white rounded-2xl border border-charcoal-100 p-4">
                  <p className="text-[11px] uppercase tracking-wider text-charcoal-500">{card.label}</p>
                  <p className={`text-lg font-bold mt-1 ${card.accent || "text-charcoal-900"}`}>{card.value}</p>
                  <p className="text-[11px] text-charcoal-400 mt-0.5">{card.sub}</p>
                </div>
              ))}
            </div>

            {/* Withdraw + Payment Details */}
            <div className="grid lg:grid-cols-2 gap-6">
              <section className="bg-white rounded-2xl border border-charcoal-100 p-6">
                <h2 className="font-bold mb-2">Request Withdrawal</h2>
                <p className="text-sm text-charcoal-600 mb-4">
                  Available: <strong>{formatPricePrecise(stats.availableCommission)}</strong> · Minimum: {formatPricePrecise(minWithdrawal)}.
                </p>
                {!hasSavedPayment && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
                    Save your bank or UPI payout details on the right before requesting a withdrawal.
                  </p>
                )}
                <form onSubmit={requestWithdrawal} className="flex gap-2">
                  <input
                    className="mgk-input"
                    type="number"
                    min={minWithdrawal}
                    step="0.01"
                    required
                    disabled={!hasSavedPayment}
                    value={withdrawalAmount}
                    onChange={(e) => setWithdrawalAmount(e.target.value)}
                    placeholder={`Amount (min ₹${minWithdrawal})`}
                  />
                  <button className="mgk-btn mgk-btn-primary" disabled={saving || !hasSavedPayment}>
                    {saving ? "Saving…" : "Request"}
                  </button>
                </form>
              </section>

              <section className="bg-white rounded-2xl border border-charcoal-100 p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-bold">Payment Details</h2>
                  {hasSavedPayment && !editingPayment && (
                    <button className="mgk-btn mgk-btn-secondary text-xs px-3 py-1.5" onClick={() => setEditingPayment(true)}>
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                  )}
                </div>
                {hasSavedPayment && !showPaymentForm ? (
                  <div className="space-y-2.5">
                    <div className="rounded-lg bg-charcoal-50 p-3">
                      <p className="text-xs text-charcoal-500 flex items-center gap-1"><Eye className="w-3 h-3" /> Account holder</p>
                      <p className="text-sm font-semibold mt-0.5">{data!.paymentDetails!.account_holder_name}</p>
                    </div>
                    {data!.paymentDetails!.upi_id && (
                      <div className="rounded-lg bg-charcoal-50 p-3">
                        <p className="text-xs text-charcoal-500">UPI ID</p>
                        <p className="text-sm font-semibold mt-0.5">{data!.paymentDetails!.upi_id}</p>
                      </div>
                    )}
                    {data!.paymentDetails!.bank_account_number && (
                      <div className="rounded-lg bg-charcoal-50 p-3">
                        <p className="text-xs text-charcoal-500 flex items-center gap-1"><EyeOff className="w-3 h-3" /> Bank account</p>
                        <p className="text-sm font-semibold font-mono mt-0.5">{data!.paymentDetails!.bank_account_number}</p>
                      </div>
                    )}
                    <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg border border-emerald-100">
                      <Shield className="w-3.5 h-3.5" />
                      <span>Stored securely for payouts</span>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={savePayment} className="grid gap-3">
                    <input className="mgk-input" required placeholder="Account holder name" value={payment.account_holder_name} onChange={(e) => setPayment({ ...payment, account_holder_name: e.target.value })} />
                    <input className="mgk-input font-mono" placeholder="Bank account number" value={payment.bank_account_number} onChange={(e) => setPayment({ ...payment, bank_account_number: e.target.value.replace(/\D/g, "") })} />
                    <input className="mgk-input font-mono uppercase" placeholder="IFSC code" value={payment.ifsc} onChange={(e) => setPayment({ ...payment, ifsc: e.target.value.toUpperCase() })} maxLength={11} />
                    <input className="mgk-input" placeholder="UPI ID" value={payment.upi_id} onChange={(e) => setPayment({ ...payment, upi_id: e.target.value })} />
                    <div className="flex gap-2">
                      <button className="mgk-btn mgk-btn-primary w-fit" disabled={saving}>{saving ? "Saving…" : "Save payment details"}</button>
                      {editingPayment && <button type="button" className="mgk-btn mgk-btn-secondary w-fit" onClick={() => setEditingPayment(false)}>Cancel</button>}
                    </div>
                  </form>
                )}
              </section>
            </div>

            {/* Withdrawal History (every request preserved forever) */}
            <section className="partner-panel mt-6">
              <h2 className="mb-4 font-bold">Withdrawal History</h2>
              <div className="partner-table-wrap">
                <table className="partner-table">
                  <thead>
                    <tr>
                      <th>Withdrawal ID</th>
                      <th>Date</th>
                      <th>Amount</th>
                      <th>Method</th>
                      <th>Status</th>
                      <th>Ref / Remarks</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!(data?.withdrawals?.length) ? (
                      <tr><td colSpan={7} className="text-sm text-charcoal-500 py-4">No withdrawal requests submitted yet.</td></tr>
                    ) : (
                      data.withdrawals.map((w) => {
                        const info = withdrawalStatusInfo(w.status);
                        return (
                          <tr key={w.id}>
                            <td className="font-mono text-xs">{w.id.slice(0, 8)}</td>
                            <td className="partner-nowrap text-xs">{new Date(w.requested_at).toLocaleDateString("en-IN")}</td>
                            <td className="partner-nowrap font-semibold">{formatPricePrecise(Number(w.request_amount))}</td>
                            <td className="text-xs uppercase">{w.payment_method || "bank/upi"}</td>
                            <td>
                              <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${info.cls}`}>
                                {info.label}
                              </span>
                            </td>
                            <td className="text-xs">
                              {w.transaction_reference && <div className="font-mono">Ref: {w.transaction_reference}</div>}
                              {w.rejection_reason && <div className="text-red-700">Reason: {w.rejection_reason}</div>}
                              {!w.transaction_reference && !w.rejection_reason && (w.admin_comment || info.hint)}
                            </td>
                            <td>
                              <div className="flex gap-2">
                                <button type="button" className="text-xs font-semibold text-gold-700 hover:underline" onClick={() => setSelectedWithdrawal(w)}>View</button>
                                {w.status === "pending" && (
                                  <button type="button" className="text-xs font-semibold text-red-600 hover:underline" onClick={() => cancelWithdrawal(w.id)}>Cancel</button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Compact My Commission Rates (max 5 rows initially + Show All / Show Less) */}
            <section className="partner-panel mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div>
                  <h2 className="font-bold">My Commission Rates</h2>
                  <p className="text-xs text-charcoal-500 mt-0.5">
                    Default partner rate: <strong>{rates?.default_commission_rate ?? rewardSettings?.default_commission_rate ?? 0}%</strong>
                    {rates?.attribution_window_days ? ` · Attribution window: ${rates.attribution_window_days} days` : ""}
                  </p>
                </div>
                <input
                  className="mgk-input py-1.5 text-xs w-56"
                  placeholder="Search products…"
                  value={rateSearch}
                  onChange={(e) => { setRateSearch(e.target.value); setShowAllRates(false); }}
                />
              </div>
              {rates?.policy && (
                <p className="text-xs text-charcoal-600 bg-cream-50 border border-cream-200 rounded-xl px-3 py-2 mb-4">
                  {rates.policy}
                </p>
              )}
              <div className="partner-table-wrap">
                <table className="partner-table">
                  <thead>
                    <tr>
                      <th>Product</th><th>Selling Price</th><th>Rate</th><th>Est. Earning / Unit</th><th>Type</th><th>Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRateProducts.map((p) => (
                      <tr key={p.id}>
                        <td className="font-medium">{p.name}</td>
                        <td className="partner-nowrap">{formatPricePrecise(p.price)}</td>
                        <td className="partner-nowrap font-semibold">{p.commission_source === "fixed" ? "Fixed" : `${p.effective_commission_rate}%`}</td>
                        <td className="partner-nowrap text-emerald-700 font-semibold">{formatPricePrecise(p.estimated_earning)}</td>
                        <td>
                          <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold border ${p.commission_source === "custom" ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-charcoal-50 text-charcoal-600 border-charcoal-200"}`}>
                            {p.commission_label}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="mgk-btn mgk-btn-secondary text-xs py-1 px-2.5"
                            onClick={() => {
                              const link = `${typeof window !== "undefined" ? window.location.origin : ""}/product/${p.slug}?ref=${partner.referral_code}`;
                              navigator.clipboard?.writeText(link).catch(() => null);
                              setMessage(`Copied referral link for ${p.name}`);
                            }}
                          >
                            <Copy className="w-3 h-3" /> Copy
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filteredRateProducts.length > 5 && (
                <div className="mt-3 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllRates((v) => !v)}
                    className="mgk-btn mgk-btn-secondary text-xs inline-flex items-center gap-1.5"
                  >
                    {showAllRates ? (
                      <>Show Less <ChevronUp className="w-3.5 h-3.5" /></>
                    ) : (
                      <>Show All Commission Rates ({filteredRateProducts.length}) <ChevronDown className="w-3.5 h-3.5" /></>
                    )}
                  </button>
                </div>
              )}
            </section>

            {/* Commission History (product-level snapshots + filters) */}
            <section className="partner-panel mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="font-bold">Commission History</h2>
                <div className="flex flex-wrap gap-2">
                  <select className="mgk-input py-1.5 text-xs w-36" value={commFilter} onChange={(e) => setCommFilter(e.target.value)}>
                    <option value="all">All</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="credited">Credited</option>
                    <option value="reversed">Reversed</option>
                  </select>
                  <input className="mgk-input py-1.5 text-xs w-48" placeholder="Search order / product…" value={commSearch} onChange={(e) => setCommSearch(e.target.value)} />
                </div>
              </div>
              <div className="partner-table-wrap">
                {hasItemizedCommissions ? (
                  <table className="partner-table">
                    <thead>
                      <tr><th>Date</th><th>Order</th><th>Product</th><th>Qty</th><th>Eligible</th><th>Rate</th><th>Commission</th><th>Status</th></tr>
                    </thead>
                    <tbody>
                      {filteredCommItems.map((ci) => (
                        <tr key={ci.id}>
                          <td className="partner-nowrap text-xs">{new Date(ci.order_date).toLocaleDateString("en-IN")}</td>
                          <td className="font-mono text-xs">{ci.order_number}</td>
                          <td className="text-xs">{ci.product_name}</td>
                          <td className="text-xs">{ci.quantity}</td>
                          <td className="partner-nowrap text-xs">{formatPricePrecise(ci.eligible_line_paise / 100)}</td>
                          <td className="partner-nowrap text-xs">{ci.commission_source === "fixed" ? "Fixed" : `${ci.commission_rate}%`}</td>
                          <td className="partner-nowrap font-semibold text-xs">{formatPricePrecise(ci.commission_amount_paise / 100)}</td>
                          <td className="capitalize text-xs">{ci.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="partner-table partner-commission-table">
                    <thead><tr><th>Date</th><th>Order</th><th>Eligible Amount</th><th>Rate</th><th>Commission</th><th>Status</th></tr></thead>
                    <tbody>
                      {filteredLegacyComms.length === 0 ? (
                        <tr><td colSpan={6} className="text-sm text-charcoal-500 py-4">No commission transactions match this filter.</td></tr>
                      ) : filteredLegacyComms.map((c) => (
                        <tr key={c.order_id}>
                          <td className="partner-nowrap">{new Date(c.created_at).toLocaleDateString("en-IN")}</td>
                          <td className="font-mono text-xs">{c.order_number || c.order_id.slice(0, 8)}</td>
                          <td className="partner-nowrap">{formatPrice(Number(c.eligible_amount))}</td>
                          <td className="partner-nowrap">{c.commission_rate}%</td>
                          <td className="partner-nowrap font-semibold">{formatPricePrecise(Number(c.commission_amount))}</td>
                          <td className="capitalize">{c.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            {/* Sales Transparency */}
            <section className="partner-panel mt-6">
              <h2 className="mb-4 font-bold">Referred Sales History</h2>
              <div className="partner-table-wrap">
                <table className="partner-table">
                  <thead>
                    <tr><th>Date</th><th>Order</th><th>Products</th><th>Qty</th><th>Amount</th><th>Order Status</th><th>Payment</th><th>Commission</th></tr>
                  </thead>
                  <tbody>
                    {!(data?.salesHistory?.length) ? (
                      <tr><td colSpan={8} className="text-sm text-charcoal-500 py-4">No attributed orders yet.</td></tr>
                    ) : data.salesHistory.map((s) => (
                      <tr key={s.id}>
                        <td className="partner-nowrap text-xs">{new Date(s.order_date).toLocaleDateString("en-IN")}</td>
                        <td className="font-mono text-xs">{s.order_number}</td>
                        <td className="text-xs max-w-xs truncate">{s.products_summary}</td>
                        <td className="text-xs">{s.total_quantity}</td>
                        <td className="partner-nowrap text-xs font-medium">{formatPricePrecise(s.order_amount)}</td>
                        <td className="capitalize text-xs">{s.order_status}</td>
                        <td className="capitalize text-xs">{s.payment_status}</td>
                        <td className="partner-nowrap text-xs">{formatPricePrecise(s.commission_amount)} <span className="opacity-60">({s.commission_status.replaceAll("_", " ")})</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Full Earnings Ledger */}
            <section className="partner-panel mt-6">
              <h2 className="mb-4 font-bold">Full Earnings &amp; Withdrawal Ledger</h2>
              <div className="partner-table-wrap">
                <table className="partner-table partner-ledger-table">
                  <thead><tr><th>Date</th><th>Type</th><th>Explanation</th><th>Amount</th></tr></thead>
                  <tbody>
                    {(data!.ledger || []).map((entry, index) => (
                      <tr key={`${entry.id || entry.created_at}-${index}`}>
                        <td className="partner-nowrap">{new Date(entry.created_at).toLocaleDateString("en-IN")}</td>
                        <td className="capitalize">{entry.entry_type.replaceAll("_", " ")}</td>
                        <td>{entry.description}</td>
                        <td className={Number(entry.amount) >= 0 ? "partner-nowrap text-emerald-700" : "partner-nowrap text-red-700"}>{formatPricePrecise(Number(entry.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {/* Withdrawal Detail Modal */}
        {selectedWithdrawal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelectedWithdrawal(null)}>
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="font-bold text-lg">Withdrawal Details</h3>
                  <p className="text-xs font-mono text-charcoal-400">{selectedWithdrawal.id}</p>
                </div>
                <button type="button" className="text-sm font-semibold text-charcoal-500" onClick={() => setSelectedWithdrawal(null)}>Close</button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm pt-2 border-t border-charcoal-100">
                <div><span className="text-xs text-charcoal-400 block">Amount</span><strong>{formatPricePrecise(Number(selectedWithdrawal.request_amount))}</strong></div>
                <div><span className="text-xs text-charcoal-400 block">Status</span><strong>{withdrawalStatusInfo(selectedWithdrawal.status).label}</strong></div>
                <div><span className="text-xs text-charcoal-400 block">Requested</span><span className="text-xs">{new Date(selectedWithdrawal.requested_at).toLocaleString("en-IN")}</span></div>
                <div><span className="text-xs text-charcoal-400 block">Paid At</span><span className="text-xs">{selectedWithdrawal.paid_at ? new Date(selectedWithdrawal.paid_at).toLocaleString("en-IN") : "—"}</span></div>
                <div className="col-span-2"><span className="text-xs text-charcoal-400 block">Transaction Reference</span><span className="font-mono text-xs">{selectedWithdrawal.transaction_reference || "Pending payout"}</span></div>
                {selectedWithdrawal.rejection_reason && (
                  <div className="col-span-2 bg-red-50 border border-red-200 rounded-lg p-2.5 text-xs text-red-700">
                    <strong>Rejection Reason:</strong> {selectedWithdrawal.rejection_reason}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
