"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Share2, Wallet, Users, ShoppingBag, IndianRupee, Edit3, Eye, EyeOff, Shield } from "lucide-react";
import {
  CustomerApiError,
  clearSession,
  customerApi,
  getToken,
} from "@/lib/api";
import { formatPrice, formatPricePrecise } from "@/lib/utils";

type PartnerData = {
  settings?: { default_commission_rate: number; sales_commission_type: "percentage" | "fixed"; sales_fixed_commission_amount: number; visit_commission_amount: number; order_commission_amount: number; attribution_window_days: number } | null;
  application?: { status: string; admin_comment?: string | null } | null;
  partner?: { referral_code: string; status: string; commission_rate: number | null } | null;
  stats?: { visits: number; orders: number; sales: number; salesAmount: number; pendingCommission: number; availableCommission: number; totalEarned: number; visitEarnings: number; orderEarnings: number; salesEarnings: number; conversionRate: number };
  ledger?: Array<{ entry_type: string; amount: number; description: string; created_at: string }>;
  commissions?: Array<{ order_id: string; eligible_amount: number; commission_amount: number; commission_rate: number; status: string; created_at: string }>;
  withdrawals?: Array<{ id: string; request_amount: number; status: string; admin_comment?: string | null; requested_at: string }>;
  paymentDetails?: { account_holder_name: string; bank_account_number?: string | null; ifsc?: string | null; upi_id?: string | null; verification_status: string } | null;
};

const initialForm = {
  full_name: "", email: "", phone: "", city: "", state: "", location_area: "", marketing_interest: "", interested_categories: "", promotion_channels: [] as string[], social_profile_url: "", website_url: "", audience_reach: "", marketing_description: "", additional_comments: "", terms_accepted: false,
};

const channels = ["WhatsApp", "Instagram", "Facebook", "YouTube", "Local Business", "Friends & Family", "Community", "Website/Blog", "Other"];

export default function PartnerPage() {
  const router = useRouter();
  const [data, setData] = useState<PartnerData | null>(null);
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
      if (result.paymentDetails) {
        setPayment({
          account_holder_name: result.paymentDetails.account_holder_name,
          bank_account_number: "", // Don't prefill masked value — user enters fresh when editing
          ifsc: result.paymentDetails.ifsc || "",
          upi_id: result.paymentDetails.upi_id || "",
        });
        setEditingPayment(false); // Show read-only view after load
      }
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 401) {
        setRedirecting(true);
        try {
          await clearSession();
        } catch (clearError) {
          console.error("Failed to clear the expired customer session:", clearError);
        }
        router.replace("/login?next=/account/partner");
        return;
      }
      setError(err instanceof Error ? err.message : "Could not load partner account");
    }
    finally { setLoading(false); }
  }

  useEffect(() => { load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitApplication(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try { await customerApi("/api/partners/application", { method: "POST", body: JSON.stringify(form) }); setMessage("Your Partner Application has been submitted."); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Application failed"); }
    finally { setSaving(false); }
  }

  async function savePayment(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try { await customerApi("/api/partners/payment-details", { method: "PUT", body: JSON.stringify(payment) }); setMessage("Payment details saved."); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not save payment details"); }
    finally { setSaving(false); }
  }

  async function requestWithdrawal(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try { await customerApi("/api/partners/withdrawals", { method: "POST", body: JSON.stringify({ amount: Number(withdrawalAmount) }) }); setWithdrawalAmount(""); setMessage("Withdrawal request submitted."); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Withdrawal failed"); }
    finally { setSaving(false); }
  }

  const hasSavedPayment = !!data?.paymentDetails;
  const showPaymentForm = !hasSavedPayment || editingPayment;

  if (loading || redirecting) return <div className="mgk-container py-20 text-center text-charcoal-500">Loading partner account…</div>;
  const application = data?.application;
  const partner = data?.partner;
  const stats = data?.stats;
  const referralLink = partner ? `${typeof window !== "undefined" ? window.location.origin : ""}/?ref=${partner.referral_code}` : "";
  const rewardSettings = data?.settings;

  return <div className="py-12 bg-charcoal-50 min-h-screen"><div className="mgk-container max-w-5xl">
    <div className="flex items-center justify-between mb-8"><div><Link href="/account" className="text-sm text-gold-700">← Account</Link><h1 className="text-3xl font-bold text-charcoal-900 mt-2" style={{ fontFamily: "var(--font-display)" }}>{partner ? "Partner Dashboard" : "Become a Partner"}</h1></div></div>
    {error && <p className="mb-4 text-sm text-burgundy-600 bg-burgundy-50 border border-burgundy-100 rounded-xl px-3 py-2">{error}</p>}
    {message && <p className="mb-4 text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">{message}</p>}

    {!partner && !application && <section className="bg-white rounded-2xl border border-charcoal-100 p-8 mb-6"><p className="text-lg text-charcoal-700 leading-relaxed">Promote MGK GOLD COVERING and earn commission on purchases made through your referral. Share your unique link with friends, customers, followers or your local network.</p><button className="mgk-btn mgk-btn-primary mt-6" onClick={() => document.getElementById("partner-form")?.scrollIntoView({ behavior: "smooth" })}>Become a Partner</button></section>}
    {application && !partner && <section className="bg-white rounded-2xl border border-charcoal-100 p-8 mb-6"><p className="text-sm text-charcoal-500">Your Partner Application has been submitted.</p><p className="text-xl font-bold text-gold-700 mt-2 uppercase">{application.status === "pending" ? "Pending Review" : `Application ${application.status}`}</p>{application.admin_comment && <p className="mt-4 text-sm text-charcoal-600">{application.admin_comment}</p>}</section>}

    {!partner && (!application || application.status === "rejected") && <form id="partner-form" onSubmit={submitApplication} className="bg-white rounded-2xl border border-charcoal-100 p-6 grid md:grid-cols-2 gap-4">
      <h2 className="md:col-span-2 text-xl font-bold">Partner application</h2>
      {(["full_name","email","phone","city","state","location_area","marketing_interest","interested_categories","social_profile_url","website_url","audience_reach"] as const).map((key) => {
        const isUrl = key === "social_profile_url" || key === "website_url";
        const placeholder =
          key === "social_profile_url"
            ? "https://instagram.com/yourhandle (optional)"
            : key === "website_url"
              ? "https://yourwebsite.com (optional)"
              : undefined;
        return (
          <div key={key} className={key === "marketing_interest" || key === "interested_categories" ? "md:col-span-2" : ""}>
            <label className="mgk-label">{key.replaceAll("_", " ")}</label>
            <input
              className="mgk-input"
              type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
              placeholder={placeholder}
              required={["full_name","email","phone"].includes(key)}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
            {isUrl && (
              <p className="mt-1 text-xs text-charcoal-400">
                Optional — enter a full link (e.g. https://instagram.com/yourname) or leave blank.
              </p>
            )}
          </div>
        );
      })}
      <div className="md:col-span-2"><label className="mgk-label">Where will you promote MGK?</label><div className="flex flex-wrap gap-3 mt-2">{channels.map((channel) => <label key={channel} className="text-sm flex gap-2 items-center"><input type="checkbox" checked={form.promotion_channels.includes(channel)} onChange={(e) => setForm({ ...form, promotion_channels: e.target.checked ? [...form.promotion_channels, channel] : form.promotion_channels.filter((x) => x !== channel) })} />{channel}</label>)}</div></div>
      <div className="md:col-span-2"><label className="mgk-label">Describe how you plan to promote MGK</label><textarea className="mgk-input min-h-28" value={form.marketing_description} onChange={(e) => setForm({ ...form, marketing_description: e.target.value })} /></div>
      <label className="md:col-span-2 flex gap-2 text-sm items-start"><input type="checkbox" required checked={form.terms_accepted} onChange={(e) => setForm({ ...form, terms_accepted: e.target.checked })} />I agree to the MGK GOLD COVERING Partner Program terms and commission rules.</label>
      <button className="mgk-btn mgk-btn-primary md:col-span-2 w-fit" disabled={saving}>{saving ? "Submitting…" : "Submit Partner Application"}</button>
    </form>}

    {partner && stats && <><section className="bg-charcoal-900 text-white rounded-2xl p-6 mb-6"><div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-xs uppercase tracking-widest text-gold-400">Your Referral Link</p><p className="mt-2 break-all text-sm">{referralLink}</p></div><div className="flex gap-2"><button className="mgk-btn mgk-btn-secondary" onClick={() => navigator.clipboard.writeText(referralLink)}><Copy className="w-4 h-4" />Copy Link</button><a className="mgk-btn mgk-btn-primary" href={`https://wa.me/?text=${encodeURIComponent(`Shop MGK GOLD COVERING: ${referralLink}`)}`} target="_blank" rel="noreferrer"><Share2 className="w-4 h-4" />WhatsApp</a></div></div><div className="mt-5 border-t border-white/10 pt-4"><label className="text-xs text-gold-300">Generate a product or category link</label><div className="flex gap-2 mt-2"><input className="mgk-input text-charcoal-900" value={productPath} onChange={(e) => setProductPath(e.target.value)} placeholder="/product/temple-item-slug" /><button className="mgk-btn mgk-btn-secondary" onClick={() => navigator.clipboard.writeText(`${typeof window !== "undefined" ? window.location.origin : ""}${productPath || "/"}?ref=${partner.referral_code}`)}>Copy link</button></div></div><Link href="/account/partner/terms" className="inline-block mt-4 text-xs text-gold-300 underline">Read Partner Program Terms</Link></section>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">{([
        { label: "Visits", value: stats.visits, icon: Users, detail: `Visits are unique referral sessions started from your link. Refreshing the same session does not create another visit. This program pays ${formatPricePrecise(Number(rewardSettings?.visit_commission_amount || 0))} per visit. If the amount is 0, visits are tracked but not paid.` },
        { label: "Orders", value: stats.orders, icon: ShoppingBag, detail: `Orders are purchases linked to your referral attribution. This program pays ${formatPricePrecise(Number(rewardSettings?.order_commission_amount || 0))} per referred order. If the amount is 0, orders are tracked but not paid.` },
        { label: "Sales", value: stats.sales, icon: IndianRupee, detail: `Sales counts only referred orders that are both delivered and paid. The completed sale value is ${formatPricePrecise(stats.salesAmount)}. Commission mode: ${rewardSettings?.sales_commission_type === "fixed" ? `fixed ${formatPricePrecise(Number(rewardSettings.sales_fixed_commission_amount || 0))} per sale` : `${Number(rewardSettings?.default_commission_rate || 0)}% of the eligible sale amount`}.` },
        { label: "Available", value: formatPricePrecise(stats.availableCommission), icon: Wallet, detail: "Available is commission you can request for withdrawal. It includes available commission and subtracts amounts already reserved for withdrawals." },
      ] as const).map(({ label, value, icon: Icon, detail }) => <div key={label} className="group relative bg-white rounded-2xl border border-charcoal-100 p-4" tabIndex={0}><Icon className="w-5 h-5 text-gold-600 mb-3" /><p className="text-xs text-charcoal-500">{label}</p><p className="text-xl font-bold">{value}</p><div role="tooltip" className="pointer-events-none invisible absolute bottom-full left-1/2 z-20 mb-3 w-64 -translate-x-1/2 rounded-lg bg-charcoal-900 px-3 py-2 text-xs leading-relaxed text-white opacity-0 shadow-xl transition-opacity group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100">{detail}<span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-charcoal-900" /></div></div>)}</div>
      <div className="grid lg:grid-cols-2 gap-6"><section className="bg-white rounded-2xl border border-charcoal-100 p-6"><h2 className="font-bold mb-4">Withdraw commission</h2><p className="text-sm text-charcoal-600 mb-4">Available: {formatPricePrecise(stats.availableCommission)}. Minimum withdrawal: ₹100.00.</p><form onSubmit={requestWithdrawal} className="flex gap-2"><input className="mgk-input" type="number" min="100" step="0.01" required value={withdrawalAmount} onChange={(e) => setWithdrawalAmount(e.target.value)} placeholder="Amount, e.g. 100.50" /><button className="mgk-btn mgk-btn-primary" disabled={saving}>Request</button></form></section>
      <section className="bg-white rounded-2xl border border-charcoal-100 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold">Payment Details</h2>
          {hasSavedPayment && !editingPayment && (
            <button className="mgk-btn mgk-btn-secondary text-xs px-3 py-1.5" onClick={() => setEditingPayment(true)}>
              <Edit3 className="w-3.5 h-3.5" /> Edit
            </button>
          )}
        </div>

        {/* Read-only saved details view */}
        {hasSavedPayment && !showPaymentForm && (
          <div className="space-y-3">
            <div className="grid gap-3">
              <div className="rounded-lg bg-charcoal-50 p-3">
                <p className="text-xs text-charcoal-500 flex items-center gap-1"><Eye className="w-3 h-3" /> Account holder name</p>
                <p className="text-sm font-semibold text-charcoal-900 mt-0.5">{data!.paymentDetails!.account_holder_name}</p>
              </div>
              {data!.paymentDetails!.upi_id && (
                <div className="rounded-lg bg-charcoal-50 p-3">
                  <p className="text-xs text-charcoal-500 flex items-center gap-1"><Eye className="w-3 h-3" /> UPI ID</p>
                  <p className="text-sm font-semibold text-charcoal-900 mt-0.5">{data!.paymentDetails!.upi_id}</p>
                </div>
              )}
              {data!.paymentDetails!.bank_account_number && (
                <div className="rounded-lg bg-charcoal-50 p-3">
                  <p className="text-xs text-charcoal-500 flex items-center gap-1"><EyeOff className="w-3 h-3" /> Bank account number</p>
                  <p className="text-sm font-semibold text-charcoal-900 mt-0.5 font-mono tracking-wide">{data!.paymentDetails!.bank_account_number}</p>
                </div>
              )}
              {data!.paymentDetails!.ifsc && (
                <div className="rounded-lg bg-charcoal-50 p-3">
                  <p className="text-xs text-charcoal-500 flex items-center gap-1"><EyeOff className="w-3 h-3" /> IFSC code</p>
                  <p className="text-sm font-semibold text-charcoal-900 mt-0.5 font-mono">{data!.paymentDetails!.ifsc.length > 4 ? data!.paymentDetails!.ifsc.slice(0, 4) + "•••••••" : data!.paymentDetails!.ifsc}</p>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-emerald-600 bg-emerald-50 px-3 py-2 rounded-lg border border-emerald-100">
              <Shield className="w-3.5 h-3.5" />
              <span>Your payment details are securely stored</span>
            </div>
          </div>
        )}

        {/* Editable form */}
        {showPaymentForm && (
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
      </section></div>
      <section className="partner-panel mt-6">
        <h2 className="mb-4 font-bold">Commission history</h2>
        <div className="partner-table-wrap">
          <table className="partner-table partner-commission-table">
            <thead><tr><th>Date</th><th>Order</th><th>Amount</th><th>Commission</th><th>Status</th></tr></thead>
            <tbody>{(data!.commissions || []).map((c) => <tr key={c.order_id}><td className="partner-nowrap">{new Date(c.created_at).toLocaleDateString("en-IN")}</td><td className="partner-nowrap">{c.order_id.slice(0, 8)}</td><td className="partner-nowrap">{formatPrice(Number(c.eligible_amount))}</td><td className="partner-nowrap">{formatPrice(Number(c.commission_amount))}</td><td className="capitalize">{c.status}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="partner-panel mt-6">
        <h2 className="mb-4 font-bold">Money breakdown</h2>
        <div className="grid gap-3 text-sm md:grid-cols-3"><div className="rounded-lg bg-charcoal-50 p-3"><p className="text-charcoal-500">Visit rewards</p><p className="text-lg font-bold">{formatPricePrecise(stats.visitEarnings)}</p><p className="text-xs text-charcoal-500">Configured amount × valid visits</p></div><div className="rounded-lg bg-charcoal-50 p-3"><p className="text-charcoal-500">Order rewards</p><p className="text-lg font-bold">{formatPricePrecise(stats.orderEarnings)}</p><p className="text-xs text-charcoal-500">Configured amount × referred orders</p></div><div className="rounded-lg bg-charcoal-50 p-3"><p className="text-charcoal-500">Sales commission</p><p className="text-lg font-bold">{formatPricePrecise(stats.salesEarnings)}</p><p className="text-xs text-charcoal-500">Completed delivered and paid sales</p></div></div>
        <h3 className="mb-3 mt-6 font-semibold">Full earnings ledger</h3>
        <div className="partner-table-wrap">
          <table className="partner-table partner-ledger-table">
            <thead><tr><th>Date</th><th>Type</th><th>Explanation</th><th>Amount</th></tr></thead>
            <tbody>{(data!.ledger || []).map((entry, index) => <tr key={`${entry.created_at}-${index}`}><td className="partner-nowrap">{new Date(entry.created_at).toLocaleDateString("en-IN")}</td><td className="capitalize">{entry.entry_type.replaceAll("_", " ")}</td><td>{entry.description}</td><td className={Number(entry.amount) >= 0 ? "partner-nowrap text-emerald-700" : "partner-nowrap text-red-700"}>{formatPricePrecise(Number(entry.amount))}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </>}
  </div></div>;
}