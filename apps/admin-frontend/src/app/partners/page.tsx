"use client";

import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, formatINRPrecise, getToken } from "@/lib/api";

type Application = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  city: string | null;
  state: string | null;
  location_area: string | null;
  marketing_interest: string | null;
  interested_categories: string | null;
  promotion_channels: string[];
  social_profile_url: string | null;
  website_url: string | null;
  audience_reach: string | null;
  marketing_description: string | null;
  additional_comments: string | null;
  terms_accepted: boolean;
  status: string;
  admin_comment: string | null;
  submitted_at: string;
};

type Partner = {
  id: string;
  partner_code: string;
  referral_code: string;
  status: string;
  visits: number;
  orders: number;
  sales: number;
  salesAmount: number;
  visitEarnings: number;
  orderEarnings: number;
  salesEarnings: number;
  pendingCommission: number;
  availableCommission: number;
  paymentDetails?: {
    account_holder_name: string;
    bank_account_number?: string | null;
    ifsc?: string | null;
    upi_id?: string | null;
    verification_status?: string;
  } | null;
};

type Withdrawal = {
  id: string;
  partner_id: string;
  request_amount: number;
  status: string;
  previous_status?: string | null;
  available_balance_before_paise?: number | null;
  payment_method?: string | null;
  transaction_reference?: string | null;
  admin_comment?: string | null;
  rejection_reason?: string | null;
  failure_reason?: string | null;
  requested_at: string;
  approved_at?: string | null;
  paid_at?: string | null;
  processed_at?: string | null;
  partner?: { partner_code: string; referral_code?: string } | null;
  partner_profile?: { full_name?: string | null; email?: string | null; phone?: string | null } | null;
  payment_details?: {
    account_holder_name?: string | null;
    bank_account_number?: string | null;
    ifsc?: string | null;
    upi_id?: string | null;
  } | null;
  audit_history?: Array<{
    id: string;
    action: string;
    previous_status: string | null;
    new_status: string | null;
    created_at: string;
  }>;
};

type Settings = {
  default_commission_rate: number;
  sales_commission_type: "percentage" | "fixed";
  sales_fixed_commission_amount: number;
  visit_commission_amount: number;
  order_commission_amount: number;
  minimum_withdrawal: number;
  attribution_window_days: number;
  allow_self_purchase: boolean;
};

type CommissionReport = {
  schema_missing: boolean;
  global_default_rate: number;
  liability_paise: {
    pending: number;
    approved: number;
    available: number;
    paid: number;
    reversed: number;
    refunded: number;
  };
  custom_products: Array<{
    id: string;
    name: string;
    sku: string;
    price: number;
    effective_commission_rate: number;
    estimated_commission_paise: number;
    is_active: boolean;
  }>;
  by_partner: Array<{
    partner_id: string;
    partner_code: string;
    orders: number;
    total_commission_paise: number;
    pending_paise: number;
    available_paise: number;
    paid_paise: number;
    reversed_paise: number;
  }>;
  by_product: Array<{
    product_id: string;
    name: string;
    units: number;
    commission_paise: number;
    partner_count: number;
  }>;
};

const DEFAULT_SETTINGS: Settings = {
  default_commission_rate: 10,
  sales_commission_type: "percentage",
  sales_fixed_commission_amount: 0,
  visit_commission_amount: 0,
  order_commission_amount: 0,
  minimum_withdrawal: 100,
  attribution_window_days: 30,
  allow_self_purchase: false,
};

const WITHDRAWAL_STATUS_FILTERS = [
  { key: "all", label: "All" },
  { key: "pending", label: "Requested" },
  { key: "under_review", label: "Under Review" },
  { key: "accepted", label: "Approved" },
  { key: "processing", label: "Processing" },
  { key: "credited", label: "Paid" },
  { key: "rejected", label: "Rejected" },
  { key: "failed", label: "Failed" },
  { key: "cancelled", label: "Cancelled" },
] as const;

function withdrawalLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Requested";
    case "under_review":
      return "Under Review";
    case "accepted":
      return "Approved";
    case "processing":
      return "Processing";
    case "credited":
      return "Paid";
    case "rejected":
      return "Rejected";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

function withdrawalBadge(status: string): string {
  if (status === "credited") return "badge badge-ok";
  if (["pending", "under_review", "accepted", "processing"].includes(status)) return "badge badge-warn";
  if (["rejected", "failed"].includes(status)) return "badge badge-danger";
  return "badge badge-muted";
}

export default function PartnersPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"applications" | "partners" | "withdrawals" | "report" | "settings">("applications");
  const [applications, setApplications] = useState<Application[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [wStatusFilter, setWStatusFilter] = useState("all");
  const [wSearch, setWSearch] = useState("");
  const [report, setReport] = useState<CommissionReport | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [selected, setSelected] = useState<Application | null>(null);
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<Withdrawal | null>(null);
  const [actionModal, setActionModal] = useState<{
    withdrawal: Withdrawal;
    targetStatus: "under_review" | "accepted" | "processing" | "credited" | "rejected" | "failed" | "cancelled";
  } | null>(null);
  const [actionComment, setActionComment] = useState("");
  const [actionRef, setActionRef] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");

  function notify(msg: string) {
    setToast(msg);
    setError("");
    window.setTimeout(() => setToast((t) => (t === msg ? "" : t)), 4000);
  }

  async function load(statusOverride = wStatusFilter, searchOverride = wSearch) {
    const wQuery = new URLSearchParams();
    if (statusOverride && statusOverride !== "all") wQuery.set("status", statusOverride);
    if (searchOverride.trim()) wQuery.set("search", searchOverride.trim());
    const [apps, active, withdrawalRows, programSettings, commReport] = await Promise.all([
      api<{ data: Application[] }>("/api/partners/applications"),
      api<{ data: Partner[] }>("/api/partners"),
      api<{ data: Withdrawal[] }>(`/api/partners/withdrawals${wQuery.toString() ? `?${wQuery.toString()}` : ""}`),
      api<Settings>("/api/partners/settings"),
      api<CommissionReport>("/api/partners/commission-report").catch(() => null),
    ]);
    setApplications(apps.data);
    setPartners(active.data);
    setWithdrawals(withdrawalRows.data);
    setSettings({ ...DEFAULT_SETTINGS, ...programSettings });
    setReport(commReport);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function updateApplication(id: string, status: "approved" | "rejected") {
    try {
      await api(`/api/partners/applications/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      notify(`Application ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  function openAction(
    withdrawal: Withdrawal,
    targetStatus: "under_review" | "accepted" | "processing" | "credited" | "rejected" | "failed" | "cancelled"
  ) {
    setActionModal({ withdrawal, targetStatus });
    setActionComment("");
    setActionRef(withdrawal.transaction_reference || "");
    setError("");
  }

  async function submitWithdrawalAction(e: FormEvent) {
    e.preventDefault();
    if (!actionModal || actionBusy) return;
    const { withdrawal, targetStatus } = actionModal;
    if (targetStatus === "rejected" && !actionComment.trim()) {
      setError("A rejection reason is required.");
      return;
    }
    if (targetStatus === "credited" && !actionRef.trim()) {
      setError("Enter the bank / UPI payout transaction reference before marking as Paid.");
      return;
    }
    setActionBusy(true);
    setError("");
    try {
      await api(`/api/partners/withdrawals/${withdrawal.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: targetStatus,
          admin_comment: actionComment.trim() || undefined,
          rejection_reason: targetStatus === "rejected" ? actionComment.trim() : undefined,
          failure_reason: targetStatus === "failed" ? actionComment.trim() || "Payout failed" : undefined,
          transaction_reference: actionRef.trim() || undefined,
        }),
      });
      setActionModal(null);
      notify(`Withdrawal ${withdrawal.id.slice(0, 8)} updated to ${withdrawalLabel(targetStatus)}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update withdrawal");
    } finally {
      setActionBusy(false);
    }
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    try {
      await api("/api/partners/settings", {
        method: "PATCH",
        body: JSON.stringify({
          ...settings,
          default_commission_rate: Number(settings.default_commission_rate),
          sales_fixed_commission_amount: Number(settings.sales_fixed_commission_amount),
          visit_commission_amount: Number(settings.visit_commission_amount),
          order_commission_amount: Number(settings.order_commission_amount),
          minimum_withdrawal: Number(settings.minimum_withdrawal),
          attribution_window_days: Number(settings.attribution_window_days),
        }),
      });
      notify("Partner program settings saved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings");
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Partners
          </h1>
          <p className="text-sm opacity-60">Manage partner applications, referrals, commissions and withdrawals.</p>
        </div>
        <div className="flex gap-2 flex-nowrap overflow-x-auto max-w-full pb-1 sm:flex-wrap">
          {(["applications", "partners", "withdrawals", "report", "settings"] as const).map((value) => (
            <button key={value} className={`btn shrink-0 ${tab === value ? "btn-primary" : "btn-ghost"}`} onClick={() => setTab(value)}>
              {value === "report" ? "Commission Report" : value}
            </button>
          ))}
        </div>
      </div>

      {toast && <div className="card py-2.5 px-4 mb-4 text-sm font-medium" style={{ background: "#ecfdf3", borderColor: "#abefc6", color: "var(--color-success)" }}>{toast}</div>}
      {error && <p className="badge badge-danger mb-4">{error}</p>}

      {tab === "applications" && (
        <div className="card overflow-x-auto">
          <div className="table-scroll">
          <table className="table min-w-[920px]">
            <thead>
              <tr><th>Partner</th><th>Contact</th><th>Channels</th><th>Reach</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {applications.map((app) => (
                <tr key={app.id}>
                  <td>{app.full_name}<div className="text-xs opacity-50">{new Date(app.submitted_at).toLocaleDateString("en-IN")}</div></td>
                  <td>{app.email}<br />{app.phone}</td>
                  <td>{app.promotion_channels?.join(", ") || "-"}</td>
                  <td>{app.audience_reach || "-"}</td>
                  <td className="capitalize">{app.status}</td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      <button className="btn btn-ghost text-xs py-1 px-2" onClick={() => setSelected(app)}>View details</button>
                      {app.status === "pending" && (
                        <>
                          <button className="btn btn-primary text-xs py-1 px-2" onClick={() => updateApplication(app.id, "approved")}>Approve</button>
                          <button className="btn btn-danger text-xs py-1 px-2" onClick={() => updateApplication(app.id, "rejected")}>Reject</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === "partners" && (
        <div className="card overflow-x-auto">
          <div className="table-scroll">
          <table className="table min-w-[920px]">
            <thead>
              <tr>
                <th>Partner</th><th>Referral code</th><th>Status</th><th>Payment details</th>
                <th>Visits</th><th>Visit money</th><th>Orders</th><th>Order money</th>
                <th>Sales</th><th>Sales value</th><th>Pending comm.</th><th>Sales comm.</th><th>Available</th>
              </tr>
            </thead>
            <tbody>
              {partners.map((partner) => (
                <tr key={partner.id}>
                  <td className="font-mono text-xs">{partner.partner_code}</td>
                  <td className="font-mono text-xs">{partner.referral_code}</td>
                  <td className="capitalize">{partner.status}</td>
                  <td>
                    {partner.paymentDetails ? (
                      <div className="text-xs space-y-0.5">
                        <p className="font-semibold">{partner.paymentDetails.account_holder_name}</p>
                        {partner.paymentDetails.bank_account_number && <p className="font-mono opacity-70">A/C: {partner.paymentDetails.bank_account_number}</p>}
                        {partner.paymentDetails.ifsc && <p className="font-mono opacity-70">IFSC: {partner.paymentDetails.ifsc}</p>}
                        {partner.paymentDetails.upi_id && <p className="opacity-70">UPI: {partner.paymentDetails.upi_id}</p>}
                      </div>
                    ) : <span className="badge badge-warn text-xs">Not saved</span>}
                  </td>
                  <td>{partner.visits}</td>
                  <td>{formatINRPrecise(partner.visitEarnings)}</td>
                  <td>{partner.orders}</td>
                  <td>{formatINRPrecise(partner.orderEarnings)}</td>
                  <td>{partner.sales}</td>
                  <td>{formatINRPrecise(partner.salesAmount)}</td>
                  <td>{formatINRPrecise(partner.pendingCommission)}</td>
                  <td>{formatINRPrecise(partner.salesEarnings)}</td>
                  <td className="font-semibold">{formatINRPrecise(partner.availableCommission)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === "withdrawals" && (
        <div className="card space-y-4 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {WITHDRAWAL_STATUS_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setWStatusFilter(f.key);
                    load(f.key, wSearch).catch((e) => setError(e.message));
                  }}
                  className={`btn text-xs py-1 px-2.5 ${wStatusFilter === f.key ? "btn-primary" : "btn-ghost"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                className="field py-1.5 text-xs w-60"
                placeholder="Search partner, email, ID, ref…"
                value={wSearch}
                onChange={(e) => setWSearch(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost text-xs py-1.5"
                onClick={() => load(wStatusFilter, wSearch).catch((e) => setError(e.message))}
              >
                Search
              </button>
            </div>
          </div>

          <div className="table-scroll">
          <table className="table min-w-[920px]">
            <thead>
              <tr>
                <th>Withdrawal / Partner</th>
                <th>Amount</th>
                <th>Balance Before</th>
                <th>Status</th>
                <th>Payout Details</th>
                <th>Ref / Remarks</th>
                <th>Requested</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {withdrawals.length === 0 ? (
                <tr><td colSpan={8} className="opacity-60 text-sm">No withdrawal requests match this filter.</td></tr>
              ) : (
                withdrawals.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="font-mono text-xs font-semibold">{item.id.slice(0, 8)}</div>
                      <div className="text-xs">{item.partner_profile?.full_name || item.partner?.partner_code || "Partner"}</div>
                      <div className="text-[11px] opacity-60">{item.partner?.partner_code}</div>
                    </td>
                    <td className="font-semibold text-sm">{formatINRPrecise(Number(item.request_amount))}</td>
                    <td className="text-xs opacity-75">
                      {item.available_balance_before_paise != null ? formatINRPrecise(item.available_balance_before_paise / 100) : "—"}
                    </td>
                    <td><span className={withdrawalBadge(item.status)}>{withdrawalLabel(item.status)}</span></td>
                    <td>
                      {item.payment_details ? (
                        <div className="text-xs space-y-0.5">
                          <p className="font-semibold">{item.payment_details.account_holder_name}</p>
                          {item.payment_details.upi_id && <p className="opacity-75">UPI: {item.payment_details.upi_id}</p>}
                          {item.payment_details.bank_account_number && <p className="font-mono opacity-75">A/C: {item.payment_details.bank_account_number}</p>}
                          {item.payment_details.ifsc && <p className="font-mono opacity-75">IFSC: {item.payment_details.ifsc}</p>}
                        </div>
                      ) : <span className="text-xs opacity-50">No details</span>}
                    </td>
                    <td className="text-xs">
                      {item.transaction_reference && <div className="font-mono">Ref: {item.transaction_reference}</div>}
                      {item.rejection_reason && <div style={{ color: "var(--color-danger)" }}>Reason: {item.rejection_reason}</div>}
                      {item.failure_reason && <div style={{ color: "var(--color-danger)" }}>Failed: {item.failure_reason}</div>}
                      {!item.transaction_reference && !item.rejection_reason && !item.failure_reason && (item.admin_comment || "—")}
                    </td>
                    <td className="text-xs">{new Date(item.requested_at).toLocaleDateString("en-IN")}</td>
                    <td>
                      {/* Explicit status-based action mapping — Actions column is NEVER empty */}
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => setSelectedWithdrawal(item)}>
                          Details
                        </button>
                        {item.status === "pending" && (
                          <>
                            <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => openAction(item, "under_review")}>Review</button>
                            <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => openAction(item, "accepted")}>Approve</button>
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => openAction(item, "rejected")}>Reject</button>
                          </>
                        )}
                        {item.status === "under_review" && (
                          <>
                            <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => openAction(item, "accepted")}>Approve</button>
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => openAction(item, "rejected")}>Reject</button>
                          </>
                        )}
                        {item.status === "accepted" && (
                          <>
                            <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => openAction(item, "processing")}>Mark Processing</button>
                            <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => openAction(item, "credited")}>Mark Paid</button>
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => openAction(item, "rejected")}>Reject</button>
                          </>
                        )}
                        {item.status === "processing" && (
                          <>
                            <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => openAction(item, "credited")}>Mark Paid</button>
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => openAction(item, "failed")}>Mark Failed</button>
                          </>
                        )}
                        {item.status === "failed" && (
                          <>
                            <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => openAction(item, "processing")}>Retry Payout</button>
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => openAction(item, "cancelled")}>Cancel</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === "report" && report && (
        <div className="space-y-5">
          {report.schema_missing && (
            <div className="card text-sm" style={{ background: "#fffaeb", borderColor: "#fedf89", color: "#b54708" }}>
              Run <code>database/migrations/product_partner_commission.sql</code> in Supabase SQL Editor to enable product-level commission overrides.
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            {(Object.entries(report.liability_paise) as Array<[string, number]>).map(([k, v]) => (
              <div key={k} className="card p-3.5">
                <div className="text-[11px] uppercase tracking-wider opacity-60">{k}</div>
                <div className="text-lg font-bold mt-1">{formatINRPrecise(v / 100)}</div>
              </div>
            ))}
          </div>
          <div className="card overflow-x-auto">
            <h2 className="font-semibold text-sm mb-3">Products With Custom Commission Override (Global Default: {report.global_default_rate}%)</h2>
            <div className="table-scroll">
          <table className="table min-w-[920px]">
              <thead><tr><th>Product</th><th>SKU</th><th>Selling Price</th><th>Custom Rate</th><th>Est. Earning / Unit</th></tr></thead>
              <tbody>
                {report.custom_products.length === 0 ? (
                  <tr><td colSpan={5} className="opacity-60 text-sm">No custom overrides configured — all products follow the {report.global_default_rate}% default.</td></tr>
                ) : report.custom_products.map((p) => (
                  <tr key={p.id}>
                    <td className="font-medium">{p.name}</td>
                    <td>{p.sku}</td>
                    <td>{formatINRPrecise(Number(p.price))}</td>
                    <td><span className="badge badge-warn">{p.effective_commission_rate}%</span></td>
                    <td>{formatINRPrecise(p.estimated_commission_paise / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="card overflow-x-auto">
              <h2 className="font-semibold text-sm mb-3">Commission by Product</h2>
              <div className="table-scroll">
          <table className="table min-w-[460px]">
                <thead><tr><th>Product</th><th>Units</th><th>Partners</th><th>Commission</th></tr></thead>
                <tbody>
                  {report.by_product.length === 0 ? <tr><td colSpan={4} className="opacity-60 text-sm">No itemized commission snapshots yet.</td></tr> : report.by_product.map((p) => (
                    <tr key={p.product_id}><td>{p.name}</td><td>{p.units}</td><td>{p.partner_count}</td><td className="font-semibold">{formatINRPrecise(p.commission_paise / 100)}</td></tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
            <div className="card overflow-x-auto">
              <h2 className="font-semibold text-sm mb-3">Commission by Partner</h2>
              <div className="table-scroll">
          <table className="table min-w-[460px]">
                <thead><tr><th>Partner</th><th>Orders</th><th>Pending</th><th>Available</th><th>Paid</th></tr></thead>
                <tbody>
                  {report.by_partner.length === 0 ? <tr><td colSpan={5} className="opacity-60 text-sm">No partner commission records yet.</td></tr> : report.by_partner.map((p) => (
                    <tr key={p.partner_id}><td className="font-mono text-xs">{p.partner_code}</td><td>{p.orders}</td><td>{formatINRPrecise(p.pending_paise / 100)}</td><td>{formatINRPrecise(p.available_paise / 100)}</td><td>{formatINRPrecise(p.paid_paise / 100)}</td></tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "settings" && (
        <form onSubmit={saveSettings} className="card max-w-3xl grid gap-4">
          <h2 className="text-lg font-semibold">Partner program rules</h2>
          <div className="grid md:grid-cols-2 gap-4">
            <label className="text-sm font-medium">Default commission percentage<input className="field mt-1" type="number" min="0" max="100" step="0.01" value={settings.default_commission_rate} onChange={(e) => setSettings({ ...settings, default_commission_rate: Number(e.target.value) })} /></label>
            <label className="text-sm font-medium">Sales commission mode<select className="field mt-1" value={settings.sales_commission_type} onChange={(e) => setSettings({ ...settings, sales_commission_type: e.target.value as Settings["sales_commission_type"] })}><option value="percentage">Percentage of sale amount</option><option value="fixed">Fixed amount per completed sale</option></select></label>
            {settings.sales_commission_type === "fixed" && <label className="text-sm font-medium">Fixed commission per sale<input className="field mt-1" type="number" min="0" step="0.01" value={settings.sales_fixed_commission_amount} onChange={(e) => setSettings({ ...settings, sales_fixed_commission_amount: Number(e.target.value) })} /></label>}
            <label className="text-sm font-medium">Commission per visit<input className="field mt-1" type="number" min="0" step="0.01" value={settings.visit_commission_amount} onChange={(e) => setSettings({ ...settings, visit_commission_amount: Number(e.target.value) })} /></label>
            <label className="text-sm font-medium">Commission per order<input className="field mt-1" type="number" min="0" step="0.01" value={settings.order_commission_amount} onChange={(e) => setSettings({ ...settings, order_commission_amount: Number(e.target.value) })} /></label>
            <label className="text-sm font-medium">Minimum withdrawal<input className="field mt-1" type="number" min="0" step="0.01" value={settings.minimum_withdrawal} onChange={(e) => setSettings({ ...settings, minimum_withdrawal: Number(e.target.value) })} /></label>
            <label className="text-sm font-medium">Attribution window days<input className="field mt-1" type="number" min="1" step="1" value={settings.attribution_window_days} onChange={(e) => setSettings({ ...settings, attribution_window_days: Number(e.target.value) })} /></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.allow_self_purchase} onChange={(e) => setSettings({ ...settings, allow_self_purchase: e.target.checked })} />Allow partner self purchases</label>
          <button className="btn btn-primary w-fit">Save settings</button>
        </form>
      )}

      {/* Withdrawal Action Modal (no browser prompt()) */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setActionModal(null)}>
          <form className="card max-w-md w-full space-y-4" onSubmit={submitWithdrawalAction} onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold">
              Update Withdrawal → {withdrawalLabel(actionModal.targetStatus)}
            </h3>
            <p className="text-xs opacity-75">
              ID: <span className="font-mono">{actionModal.withdrawal.id}</span> · Amount:{" "}
              <strong>{formatINRPrecise(Number(actionModal.withdrawal.request_amount))}</strong>
            </p>
            {actionModal.targetStatus === "credited" && (
              <div>
                <label className="text-xs font-semibold block mb-1">Payout Transaction Reference (UTR / UPI Ref) *</label>
                <input
                  className="field font-mono text-sm"
                  required
                  placeholder="e.g. UTR429812345678"
                  value={actionRef}
                  onChange={(e) => setActionRef(e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="text-xs font-semibold block mb-1">
                {actionModal.targetStatus === "rejected"
                  ? "Rejection Reason (required, shown to partner) *"
                  : actionModal.targetStatus === "failed"
                    ? "Failure Reason"
                    : "Admin Remarks (optional)"}
              </label>
              <textarea
                className="field text-sm min-h-20"
                required={actionModal.targetStatus === "rejected"}
                placeholder={actionModal.targetStatus === "rejected" ? "Explain why this request is rejected…" : "Optional note…"}
                value={actionComment}
                onChange={(e) => setActionComment(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost text-sm" onClick={() => setActionModal(null)}>Cancel</button>
              <button type="submit" disabled={actionBusy} className={`btn text-sm ${["rejected", "failed", "cancelled"].includes(actionModal.targetStatus) ? "btn-danger" : "btn-primary"}`}>
                {actionBusy ? "Updating…" : `Confirm ${withdrawalLabel(actionModal.targetStatus)}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Withdrawal Detail & Audit History Modal */}
      {selectedWithdrawal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelectedWithdrawal(null)}>
          <div className="card max-w-xl w-full max-h-[85vh] overflow-y-auto space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start gap-2">
              <div>
                <h3 className="text-lg font-bold">Withdrawal Details</h3>
                <p className="text-xs font-mono opacity-60">{selectedWithdrawal.id}</p>
              </div>
              <button type="button" className="btn btn-ghost text-xs py-1" onClick={() => setSelectedWithdrawal(null)}>Close</button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><div className="text-xs opacity-60">Amount</div><div className="font-bold">{formatINRPrecise(Number(selectedWithdrawal.request_amount))}</div></div>
              <div><div className="text-xs opacity-60">Status</div><span className={withdrawalBadge(selectedWithdrawal.status)}>{withdrawalLabel(selectedWithdrawal.status)}</span></div>
              <div><div className="text-xs opacity-60">Partner</div><div>{selectedWithdrawal.partner_profile?.full_name || "—"} ({selectedWithdrawal.partner?.partner_code})</div></div>
              <div><div className="text-xs opacity-60">Transaction Ref</div><div className="font-mono text-xs">{selectedWithdrawal.transaction_reference || "—"}</div></div>
              <div><div className="text-xs opacity-60">Requested At</div><div className="text-xs">{new Date(selectedWithdrawal.requested_at).toLocaleString("en-IN")}</div></div>
              <div><div className="text-xs opacity-60">Paid At</div><div className="text-xs">{selectedWithdrawal.paid_at ? new Date(selectedWithdrawal.paid_at).toLocaleString("en-IN") : "—"}</div></div>
            </div>
            {selectedWithdrawal.rejection_reason && (
              <div className="rounded-lg p-3 text-xs" style={{ background: "#fef3f2", color: "var(--color-danger)" }}>
                <strong>Rejection Reason:</strong> {selectedWithdrawal.rejection_reason}
              </div>
            )}
            <div>
              <h4 className="font-semibold text-xs uppercase tracking-wider opacity-60 mb-2">Audit Trail</h4>
              {!selectedWithdrawal.audit_history?.length ? (
                <p className="text-xs opacity-60">No audit trail entries recorded for this request yet.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {selectedWithdrawal.audit_history.map((log) => (
                    <div key={log.id} className="flex justify-between gap-2 border-b pb-1" style={{ borderColor: "#ece7dc" }}>
                      <span>{log.previous_status ? `${withdrawalLabel(log.previous_status)} → ` : ""}<strong>{withdrawalLabel(log.new_status || log.action)}</strong></span>
                      <span className="opacity-60">{new Date(log.created_at).toLocaleString("en-IN")}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelected(null)}>
          <section className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6" onClick={(event) => event.stopPropagation()}>
            <div className="flex justify-between mb-5"><h2 className="text-xl font-bold">Partner application details</h2><button className="btn btn-ghost" onClick={() => setSelected(null)}>Close</button></div>
            <div className="grid gap-3 md:grid-cols-2">
              {([["Full name", selected.full_name], ["Email", selected.email], ["Phone", selected.phone], ["City", selected.city], ["State", selected.state], ["Area", selected.location_area], ["Marketing interest", selected.marketing_interest], ["Interested categories", selected.interested_categories], ["Channels", selected.promotion_channels?.join(", ")], ["Social profile", selected.social_profile_url], ["Website", selected.website_url], ["Audience reach", selected.audience_reach], ["Terms accepted", selected.terms_accepted ? "Yes" : "No"], ["Status", selected.status], ["Admin comment", selected.admin_comment]] as const).map(([label, value]) => (
                <div key={label} className="rounded-lg bg-charcoal-50 p-3"><p className="text-xs opacity-50">{label}</p><p className="text-sm font-medium whitespace-pre-wrap break-words">{value || "-"}</p></div>
              ))}
              <div className="md:col-span-2 rounded-lg bg-charcoal-50 p-3"><p className="text-xs opacity-50">Promotion plan</p><p className="text-sm font-medium whitespace-pre-wrap">{selected.marketing_description || "-"}</p></div>
              <div className="md:col-span-2 rounded-lg bg-charcoal-50 p-3"><p className="text-xs opacity-50">Additional comments</p><p className="text-sm font-medium whitespace-pre-wrap">{selected.additional_comments || "-"}</p></div>
            </div>
          </section>
        </div>
      )}
    </AdminShell>
  );
}
