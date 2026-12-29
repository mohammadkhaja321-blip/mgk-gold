"use client";

import { useEffect, useState } from "react";
import { Download, Plus, Copy, Trash2, Users, Sparkles } from "lucide-react";
import { api, getToken } from "@/lib/api";
import { resolveAdminApiUrl } from "@/lib/urls";
import {
  ELIGIBILITY_FIELDS,
  paiseToINR,
  statusBadgeClass,
  type CampaignItem,
  type CouponItem,
  type RuleCondition,
} from "./types";

/* ── Campaigns Tab ──────────────────────────────────────────────────────── */
export function CampaignsTab({
  campaigns,
  onRefresh,
  notify,
}: {
  campaigns: CampaignItem[];
  onRefresh: () => void;
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [form, setForm] = useState({
    name: "",
    description: "",
    status: "active",
    total_budget_rupees: "",
    total_redemption_limit: "",
    starts_at: "",
    expires_at: "",
    notifications_enabled: true,
  });
  const [busy, setBusy] = useState(false);

  async function createCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      await api("/api/coupons/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(),
          description: form.description || null,
          status: form.status,
          total_budget_rupees: form.total_budget_rupees ? Number(form.total_budget_rupees) : null,
          total_redemption_limit: form.total_redemption_limit ? Number(form.total_redemption_limit) : null,
          starts_at: form.starts_at ? new Date(form.starts_at).toISOString() : null,
          expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
          notifications_enabled: form.notifications_enabled,
        }),
      });
      setForm({ name: "", description: "", status: "active", total_budget_rupees: "", total_redemption_limit: "", starts_at: "", expires_at: "", notifications_enabled: true });
      notify("Campaign created.");
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create campaign", true);
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(id: string, status: string) {
    try {
      await api(`/api/coupons/campaigns/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      notify(`Campaign status updated to ${status}.`);
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update campaign", true);
    }
  }

  async function duplicate(id: string) {
    try {
      await api(`/api/coupons/campaigns/${id}/duplicate`, { method: "POST" });
      notify("Campaign duplicated as draft.");
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Duplicate failed", true);
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={createCampaign} className="card grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="md:col-span-3 font-semibold text-sm">Create Discount Campaign</div>
        <input className="field text-sm" required placeholder="Campaign Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="field text-sm" placeholder="Total Budget (₹, optional)" type="number" min="0" value={form.total_budget_rupees} onChange={(e) => setForm({ ...form, total_budget_rupees: e.target.value })} />
        <input className="field text-sm" placeholder="Redemption Limit (optional)" type="number" min="1" value={form.total_redemption_limit} onChange={(e) => setForm({ ...form, total_redemption_limit: e.target.value })} />
        <input className="field text-sm" type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
        <input className="field text-sm" type="datetime-local" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} />
        <select className="field text-sm" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
          <option value="active">Active</option>
          <option value="scheduled">Scheduled</option>
          <option value="draft">Draft</option>
          <option value="paused">Paused</option>
        </select>
        <input className="field text-sm md:col-span-2" placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <button type="submit" className="btn btn-primary text-sm" disabled={busy}>
          <Plus size={16} /> Create Campaign
        </button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Status</th>
              <th>Redemptions</th>
              <th>Budget Spent</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.length === 0 ? (
              <tr><td colSpan={5} className="opacity-60 text-sm">No campaigns created yet.</td></tr>
            ) : (
              campaigns.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="font-semibold">{c.name}</div>
                    <div className="text-xs opacity-60">{c.description || "—"}</div>
                  </td>
                  <td><span className={statusBadgeClass(c.status)}>{c.status}</span></td>
                  <td>{c.current_redemption_count}{c.total_redemption_limit ? ` / ${c.total_redemption_limit}` : ""}</td>
                  <td>{paiseToINR(c.spent_budget_paise)}{c.total_budget_paise ? ` / ${paiseToINR(c.total_budget_paise)}` : ""}</td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      {c.status !== "active" && (
                        <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => updateStatus(c.id, "active")}>Resume</button>
                      )}
                      {c.status === "active" && (
                        <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => updateStatus(c.id, "paused")}>Pause</button>
                      )}
                      <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => duplicate(c.id)} title="Duplicate">
                        <Copy size={13} />
                      </button>
                      {c.status !== "archived" && (
                        <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => updateStatus(c.id, "archived")}>Archive</button>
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
  );
}

/* ── Customer Assignments Tab ───────────────────────────────────────────── */
type CustomerLite = { id: string; full_name: string | null; phone: string | null; email: string | null };
type AssignmentRow = {
  id: string;
  assigned_code: string;
  assigned_reason: string | null;
  status: string;
  assigned_at: string;
  expires_at: string | null;
  customer: CustomerLite | null;
  coupon: { code: string; name: string | null } | null;
};

export function AssignmentsTab({
  coupons,
  notify,
}: {
  coupons: CouponItem[];
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const [customers, setCustomers] = useState<CustomerLite[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [couponId, setCouponId] = useState(coupons[0]?.id || "");
  const [reason, setReason] = useState("Exclusive reward");
  const [uniqueCodes, setUniqueCodes] = useState(true);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [busy, setBusy] = useState(false);

  async function loadAll(q = search) {
    const [cRes, aRes] = await Promise.all([
      api<{ data: CustomerLite[] }>(`/api/coupons/customers/search?q=${encodeURIComponent(q)}`),
      api<{ data: AssignmentRow[] }>("/api/coupons/assignments"),
    ]);
    setCustomers(cRes.data || []);
    setAssignments(aRes.data || []);
  }

  useEffect(() => {
    void loadAll("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!couponId && coupons[0]?.id) setCouponId(coupons[0].id);
  }, [coupons, couponId]);

  async function assignSelected() {
    if (!couponId || selectedIds.length === 0) {
      notify("Select a coupon and at least one customer.", true);
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ assigned: number }>("/api/coupons/assignments", {
        method: "POST",
        body: JSON.stringify({
          coupon_id: couponId,
          customer_ids: selectedIds,
          unique_codes: uniqueCodes,
          assigned_reason: reason,
          notify_customer: true,
        }),
      });
      notify(`Assigned coupon to ${res.assigned} customer(s).`);
      setSelectedIds([]);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Assignment failed", true);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    try {
      await api(`/api/coupons/assignments/${id}/revoke`, { method: "POST" });
      notify("Assignment revoked.");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Revoke failed", true);
    }
  }

  return (
    <div className="space-y-5">
      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-sm flex items-center gap-2"><Users size={16} /> Bulk / Individual Customer Assignment</div>
          <div className="flex gap-2">
            <input className="field py-1.5 text-xs w-56" placeholder="Search name, phone, email…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={() => loadAll(search)}>Search</button>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <select className="field text-sm" value={couponId} onChange={(e) => setCouponId(e.target.value)}>
            <option value="">Select coupon…</option>
            {coupons.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name || c.code}</option>)}
          </select>
          <input className="field text-sm" placeholder="Assignment reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={uniqueCodes} onChange={(e) => setUniqueCodes(e.target.checked)} />
            Generate unique personalized codes
          </label>
        </div>

        <div className="max-h-52 overflow-auto border rounded-xl p-2 space-y-1" style={{ borderColor: "#ece7dc" }}>
          <div className="flex justify-between px-2 pb-1 text-xs opacity-60">
            <button type="button" className="underline" onClick={() => setSelectedIds(customers.map((c) => c.id))}>Select all shown ({customers.length})</button>
            <button type="button" className="underline" onClick={() => setSelectedIds([])}>Clear ({selectedIds.length})</button>
          </div>
          {customers.map((c) => (
            <label key={c.id} className="flex items-center justify-between px-2 py-1 text-xs rounded hover:bg-stone-50 cursor-pointer">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(c.id)}
                  onChange={() => setSelectedIds((prev) => (prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]))}
                />
                <strong>{c.full_name || "Customer"}</strong> — {c.phone || c.email || c.id.slice(0, 8)}
              </span>
            </label>
          ))}
        </div>

        <button type="button" className="btn btn-primary text-sm" disabled={busy || !selectedIds.length} onClick={assignSelected}>
          Assign to {selectedIds.length} Selected Customer(s)
        </button>
      </div>

      <div className="card overflow-x-auto">
        <div className="font-semibold text-sm mb-3">Assignment History</div>
        <table className="table">
          <thead>
            <tr>
              <th>Personalized Code</th>
              <th>Coupon</th>
              <th>Customer</th>
              <th>Reason</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {assignments.length === 0 ? (
              <tr><td colSpan={6} className="opacity-60 text-sm">No assignments yet.</td></tr>
            ) : (
              assignments.map((a) => (
                <tr key={a.id}>
                  <td className="font-mono font-semibold text-xs">{a.assigned_code}</td>
                  <td className="text-xs">{a.coupon?.name || a.coupon?.code || "—"}</td>
                  <td className="text-xs">{a.customer?.full_name || "—"} <span className="opacity-50">{a.customer?.phone || ""}</span></td>
                  <td className="text-xs opacity-75">{a.assigned_reason || "—"}</td>
                  <td><span className={statusBadgeClass(a.status)}>{a.status}</span></td>
                  <td>
                    {a.status === "available" && (
                      <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => revoke(a.id)}>Revoke</button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Automated Rewards Tab ──────────────────────────────────────────────── */
type AutomationRow = {
  id: string;
  name: string;
  trigger_event: string;
  is_active: boolean;
  assign_unique_code: boolean;
  assignment_expiry_days: number | null;
  max_triggers_per_customer: number;
  conditions: { operator: "AND" | "OR"; conditions: RuleCondition[] };
  coupon: { code: string; name: string | null } | null;
};

export function AutomationsTab({
  coupons,
  notify,
}: {
  coupons: CouponItem[];
  notify: (msg: string, isErr?: boolean) => void;
}) {
  const [rules, setRules] = useState<AutomationRow[]>([]);
  const [form, setForm] = useState({
    name: "",
    trigger_event: "new_customer",
    coupon_id: coupons[0]?.id || "",
    code_prefix: "MGK",
    assignment_expiry_days: "14",
    max_triggers_per_customer: "1",
    notification_template: "",
    operator: "AND" as "AND" | "OR",
    conditions: [] as RuleCondition[],
  });

  async function load() {
    const res = await api<{ data: AutomationRow[] }>("/api/coupons/automations");
    setRules(res.data || []);
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!form.coupon_id && coupons[0]?.id) setForm((f) => ({ ...f, coupon_id: coupons[0].id }));
  }, [coupons, form.coupon_id]);

  async function createRule(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/api/coupons/automations", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          trigger_event: form.trigger_event,
          coupon_id: form.coupon_id,
          code_prefix: form.code_prefix || "MGK",
          assignment_expiry_days: form.assignment_expiry_days ? Number(form.assignment_expiry_days) : null,
          max_triggers_per_customer: Number(form.max_triggers_per_customer || 1),
          notification_template: form.notification_template || null,
          notify_customer: true,
          assign_unique_code: true,
          conditions: { operator: form.operator, conditions: form.conditions },
        }),
      });
      setForm((f) => ({ ...f, name: "", notification_template: "", conditions: [] }));
      notify("Automation rule created.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create rule", true);
    }
  }

  async function toggleActive(r: AutomationRow) {
    try {
      await api(`/api/coupons/automations/${r.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !r.is_active }) });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Update failed", true);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/coupons/automations/${id}`, { method: "DELETE" });
      notify("Automation rule deleted.");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed", true);
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={createRule} className="card space-y-3">
        <div className="font-semibold text-sm flex items-center gap-2"><Sparkles size={16} /> New Automated Reward Rule</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input className="field text-sm" required placeholder="Rule Name (e.g. 5th Order Reward)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="field text-sm" value={form.trigger_event} onChange={(e) => setForm({ ...form, trigger_event: e.target.value })}>
            <option value="new_customer">New Customer Registration</option>
            <option value="order_completed">Order Completed Milestone</option>
            <option value="spending_milestone">Lifetime Spending Milestone</option>
            <option value="loyalty_milestone">Loyalty Milestone</option>
            <option value="inactive_customer">Inactive Customer Win-Back</option>
            <option value="birthday">Customer Birthday</option>
          </select>
          <select className="field text-sm" value={form.coupon_id} onChange={(e) => setForm({ ...form, coupon_id: e.target.value })}>
            <option value="">Select Reward Coupon…</option>
            {coupons.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name || c.code}</option>)}
          </select>
          <input className="field text-sm" placeholder="Code Prefix (MGK)" value={form.code_prefix} onChange={(e) => setForm({ ...form, code_prefix: e.target.value.toUpperCase() })} />
          <input className="field text-sm" type="number" min="1" placeholder="Valid days after issue" value={form.assignment_expiry_days} onChange={(e) => setForm({ ...form, assignment_expiry_days: e.target.value })} />
          <input className="field text-sm" type="number" min="1" placeholder="Max triggers / customer" value={form.max_triggers_per_customer} onChange={(e) => setForm({ ...form, max_triggers_per_customer: e.target.value })} />
        </div>
        <input className="field text-sm" placeholder="Notification message template (use {{code}} placeholder)" value={form.notification_template} onChange={(e) => setForm({ ...form, notification_template: e.target.value })} />

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span>Extra Conditions ({form.operator}):</span>
            <button type="button" className="btn btn-ghost text-xs py-1" onClick={() => setForm((f) => ({ ...f, conditions: [...f.conditions, { field: "completed_orders", op: "gte", value: 3 }] }))}>
              + Condition
            </button>
          </div>
          {form.conditions.map((cond, idx) => (
            <div key={idx} className="flex flex-wrap gap-2 items-center">
              <select className="field py-1 text-xs flex-1" value={cond.field} onChange={(e) => setForm((f) => ({ ...f, conditions: f.conditions.map((c, i) => (i === idx ? { ...c, field: e.target.value } : c)) }))}>
                {ELIGIBILITY_FIELDS.map((ef) => <option key={ef.key} value={ef.key}>{ef.label}</option>)}
              </select>
              <select className="field py-1 text-xs w-24" value={cond.op} onChange={(e) => setForm((f) => ({ ...f, conditions: f.conditions.map((c, i) => (i === idx ? { ...c, op: e.target.value as RuleCondition["op"] } : c)) }))}>
                <option value="gte">≥</option><option value="gt">&gt;</option><option value="eq">=</option><option value="lte">≤</option>
              </select>
              <input className="field py-1 text-xs w-32" value={String(cond.value ?? "")} onChange={(e) => setForm((f) => ({ ...f, conditions: f.conditions.map((c, i) => (i === idx ? { ...c, value: Number.isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value) } : c)) }))} />
              <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => setForm((f) => ({ ...f, conditions: f.conditions.filter((_, i) => i !== idx) }))}><Trash2 size={13} /></button>
            </div>
          ))}
        </div>

        <button type="submit" className="btn btn-primary text-sm"><Plus size={16} /> Save Automation Rule</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Trigger</th>
              <th>Reward Coupon</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 ? (
              <tr><td colSpan={5} className="opacity-60 text-sm">No automated rules configured yet.</td></tr>
            ) : (
              rules.map((r) => (
                <tr key={r.id}>
                  <td className="font-semibold">{r.name}</td>
                  <td className="text-xs capitalize">{r.trigger_event.replace(/_/g, " ")}</td>
                  <td className="text-xs font-mono">{r.coupon?.code || "—"}</td>
                  <td><span className={r.is_active ? "badge badge-ok" : "badge badge-muted"}>{r.is_active ? "Active" : "Paused"}</span></td>
                  <td>
                    <div className="flex gap-1.5">
                      <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => toggleActive(r)}>{r.is_active ? "Pause" : "Enable"}</button>
                      <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => remove(r.id)}><Trash2 size={13} /></button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Redemptions History & CSV Export Tab ───────────────────────────────── */
type RedemptionRow = {
  id: string;
  applied_code: string;
  order_id: string;
  gross_order_paise: number;
  discount_amount_paise: number;
  shipping_discount_paise: number;
  net_payable_paise: number;
  payment_provider: string | null;
  status: string;
  redeemed_at: string;
  customer: { full_name: string | null; phone: string | null } | null;
};

export function RedemptionsTab() {
  const [rows, setRows] = useState<RedemptionRow[]>([]);
  const [status, setStatus] = useState("");

  async function load(st = status) {
    const res = await api<{ data: RedemptionRow[] }>(`/api/coupons/redemptions${st ? `?status=${st}` : ""}`);
    setRows(res.data || []);
  }

  useEffect(() => {
    void load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function downloadCsv() {
    const token = getToken();
    const res = await fetch(`${resolveAdminApiUrl()}/api/coupons/redemptions/export`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mgk-coupon-redemptions.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="card space-y-4 overflow-x-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-sm">Redemption Ledger (Real Financial Records)</div>
        <div className="flex gap-2">
          <select className="field py-1.5 text-xs w-40" value={status} onChange={(e) => { setStatus(e.target.value); void load(e.target.value); }}>
            <option value="">All Statuses</option>
            <option value="redeemed">Redeemed</option>
            <option value="refunded">Refunded</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={downloadCsv}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Customer</th>
            <th>Gross</th>
            <th>Discount</th>
            <th>Net Payable</th>
            <th>Payment</th>
            <th>Status</th>
            <th>Date</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={8} className="opacity-60 text-sm">No coupon redemptions recorded yet.</td></tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id}>
                <td className="font-mono font-semibold text-xs">{r.applied_code}</td>
                <td className="text-xs">{r.customer?.full_name || "Customer"} <span className="opacity-50">{r.customer?.phone || ""}</span></td>
                <td className="text-xs">{paiseToINR(r.gross_order_paise)}</td>
                <td className="text-xs" style={{ color: "#b42318" }}>-{paiseToINR(r.discount_amount_paise + r.shipping_discount_paise)}</td>
                <td className="text-xs font-semibold">{paiseToINR(r.net_payable_paise)}</td>
                <td className="text-xs uppercase">{r.payment_provider || "—"}</td>
                <td><span className={statusBadgeClass(r.status)}>{r.status}</span></td>
                <td className="text-xs">{new Date(r.redeemed_at).toLocaleDateString("en-IN")}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ── Promotion Settings & Audit Logs Tab ────────────────────────────────── */
export function SettingsTab({ notify }: { notify: (msg: string, isErr?: boolean) => void }) {
  const [settings, setSettings] = useState({
    auto_select_best_coupon: false,
    default_reservation_minutes: 10,
    allow_stacking_with_payment_offer: false,
    cod_redemption_policy: "reserve_until_delivered",
    restore_coupon_on_cancel: true,
    restore_coupon_on_full_refund: false,
    brute_force_max_attempts_per_min: 15,
    default_timezone: "Asia/Kolkata",
  });
  const [logs, setLogs] = useState<{ id: string; action: string; entity_type: string; created_at: string }[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      api<typeof settings>("/api/coupons/settings"),
      api<{ data: typeof logs }>("/api/coupons/audit-logs"),
    ])
      .then(([s, l]) => {
        setSettings((prev) => ({ ...prev, ...s }));
        setLogs(l.data || []);
      })
      .catch(() => null);
  }, []);

  async function save() {
    setSaving(true);
    try {
      await api("/api/coupons/settings", { method: "PATCH", body: JSON.stringify(settings) });
      notify("Promotion settings saved.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save settings", true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="card space-y-4">
        <div className="font-semibold text-sm">Global Promotion Rules</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.allow_stacking_with_payment_offer} onChange={(e) => setSettings({ ...settings, allow_stacking_with_payment_offer: e.target.checked })} />
            Allow stacking coupons with Razorpay payment offer globally
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.restore_coupon_on_cancel} onChange={(e) => setSettings({ ...settings, restore_coupon_on_cancel: e.target.checked })} />
            Restore coupon usage when an order is cancelled
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.restore_coupon_on_full_refund} onChange={(e) => setSettings({ ...settings, restore_coupon_on_full_refund: e.target.checked })} />
            Restore coupon usage on full refund
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.auto_select_best_coupon} onChange={(e) => setSettings({ ...settings, auto_select_best_coupon: e.target.checked })} />
            Suggest / highlight highest-value coupon automatically
          </label>
          <div>
            <label className="text-xs font-semibold block mb-1">Checkout Coupon Reservation Timeout (minutes)</label>
            <input type="number" min="1" max="60" className="field text-sm" value={settings.default_reservation_minutes} onChange={(e) => setSettings({ ...settings, default_reservation_minutes: Number(e.target.value) })} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">COD Coupon Redemption Policy</label>
            <select className="field text-sm" value={settings.cod_redemption_policy} onChange={(e) => setSettings({ ...settings, cod_redemption_policy: e.target.value })}>
              <option value="reserve_until_delivered">Reserve until COD payment collected</option>
              <option value="confirm_on_order">Confirm redemption immediately on order</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Anti-Brute-Force Attempts / Minute</label>
            <input type="number" min="3" max="120" className="field text-sm" value={settings.brute_force_max_attempts_per_min} onChange={(e) => setSettings({ ...settings, brute_force_max_attempts_per_min: Number(e.target.value) })} />
          </div>
        </div>
        <button type="button" className="btn btn-primary text-sm" disabled={saving} onClick={save}>
          {saving ? "Saving…" : "Save Settings"}
        </button>
      </div>

      <div className="card overflow-x-auto">
        <div className="font-semibold text-sm mb-3">Recent Promotion Audit Logs</div>
        <table className="table">
          <thead><tr><th>Action</th><th>Entity</th><th>Timestamp</th></tr></thead>
          <tbody>
            {logs.length === 0 ? (
              <tr><td colSpan={3} className="opacity-60 text-sm">No admin actions recorded yet.</td></tr>
            ) : (
              logs.slice(0, 20).map((l) => (
                <tr key={l.id}>
                  <td className="text-xs font-mono">{l.action}</td>
                  <td className="text-xs">{l.entity_type}</td>
                  <td className="text-xs">{new Date(l.created_at).toLocaleString("en-IN")}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
