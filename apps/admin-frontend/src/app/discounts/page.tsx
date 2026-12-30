"use client";

import { useEffect, useState } from "react";
import { Plus, Copy, Edit3, Archive, AlertTriangle } from "lucide-react";
import AdminShell from "@/components/AdminShell";
import { api } from "@/lib/api";
import OverviewTab from "@/components/discounts/OverviewTab";
import CouponWizard from "@/components/discounts/CouponWizard";
import {
  AssignmentsTab,
  AutomationsTab,
  CampaignsTab,
  RedemptionsTab,
  SettingsTab,
} from "@/components/discounts/SecondaryTabs";
import {
  discountLabel,
  statusBadgeClass,
  type CampaignItem,
  type CatalogOptions,
  type CouponItem,
} from "@/components/discounts/types";

type TabKey =
  | "overview"
  | "coupons"
  | "create"
  | "campaigns"
  | "assignments"
  | "automations"
  | "redemptions"
  | "settings";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "coupons", label: "All Coupons" },
  { key: "create", label: "Create Coupon" },
  { key: "campaigns", label: "Campaigns" },
  { key: "assignments", label: "Assignments" },
  { key: "automations", label: "Automated Rewards" },
  { key: "redemptions", label: "Redemption History" },
  { key: "settings", label: "Settings" },
];

export default function DiscountsPage() {
  const [tab, setTab] = useState<TabKey>("overview");
  const [coupons, setCoupons] = useState<CouponItem[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [catalog, setCatalog] = useState<CatalogOptions>({ products: [], categories: [], collections: [] });
  const [editing, setEditing] = useState<CouponItem | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState<CouponItem | null>(null);

  function notify(msg: string, isErr = false) {
    setToast({ msg, isErr });
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 4500);
  }

  async function refreshCore() {
    try {
      const [cpnRes, campRes, catRes] = await Promise.all([
        api<{ data: CouponItem[]; schema_missing?: boolean }>(
          `/api/coupons?search=${encodeURIComponent(search)}${statusFilter ? `&status=${statusFilter}` : ""}`
        ),
        api<{ data: CampaignItem[]; schema_missing?: boolean }>("/api/coupons/campaigns"),
        api<CatalogOptions>("/api/coupons/catalog-options"),
      ]);
      setCoupons(cpnRes.data || []);
      setCampaigns(campRes.data || []);
      setCatalog(catRes || { products: [], categories: [], collections: [] });
      if (cpnRes.schema_missing || campRes.schema_missing) setSchemaMissing(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load promotions", true);
    }
  }

  useEffect(() => {
    void refreshCore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function bulkStatus(status: string) {
    if (!selectedIds.length) return;
    try {
      await api("/api/coupons/bulk-status", {
        method: "PATCH",
        body: JSON.stringify({ ids: selectedIds, status }),
      });
      notify(`Updated ${selectedIds.length} coupon(s) to ${status}.`);
      setSelectedIds([]);
      await refreshCore();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Bulk update failed", true);
    }
  }

  async function duplicateCoupon(id: string) {
    try {
      const copy = await api<CouponItem>(`/api/coupons/${id}/duplicate`, { method: "POST" });
      notify(`Duplicated as draft code ${copy.code}.`);
      await refreshCore();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Duplicate failed", true);
    }
  }

  async function confirmArchive() {
    if (!archiveConfirm) return;
    try {
      await api(`/api/coupons/${archiveConfirm.id}`, { method: "DELETE" });
      notify(`Archived coupon ${archiveConfirm.code}.`);
      setArchiveConfirm(null);
      await refreshCore();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Archive failed", true);
    }
  }

  return (
    <AdminShell>
      <div className="space-y-5 max-w-[1400px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
              Discounts &amp; Coupons
            </h1>
            <p className="text-sm opacity-65 mt-0.5">
              Enterprise promotional campaigns, personalized codes, automated rewards, and real redemption analytics.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary text-sm"
            onClick={() => {
              setEditing(null);
              setTab("create");
            }}
          >
            <Plus size={16} /> Create Coupon
          </button>
        </div>

        {schemaMissing && (
          <div className="card flex items-start gap-3 text-sm" style={{ background: "#fffaeb", borderColor: "#fedf89", color: "#b54708" }}>
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              <strong>Database migration required:</strong> Apply{" "}
              <code className="font-mono text-xs px-1 py-0.5 bg-white/70 rounded">database/migrations/enterprise_coupons.sql</code>{" "}
              in your Supabase SQL Editor to activate campaigns, reservations, automated rewards, and redemption analytics.
            </div>
          </div>
        )}

        {toast && (
          <div
            className="card py-2.5 px-4 text-sm font-medium"
            style={{
              background: toast.isErr ? "#fef3f2" : "#ecfdf3",
              borderColor: toast.isErr ? "#fecdca" : "#abefc6",
              color: toast.isErr ? "var(--color-danger)" : "var(--color-success)",
            }}
          >
            {toast.msg}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-nowrap overflow-x-auto gap-1.5 border-b pb-3 sm:flex-wrap" style={{ borderColor: "#e4e0d6" }}>
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                if (t.key !== "create") setEditing(null);
                setTab(t.key);
              }}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl transition whitespace-nowrap shrink-0"
              style={{
                background: tab === t.key ? "#161b24" : "#fff",
                color: tab === t.key ? "#f3e6c4" : "#434e60",
                border: `1px solid ${tab === t.key ? "#161b24" : "#e4e0d6"}`,
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "overview" && <OverviewTab onSchemaMissing={setSchemaMissing} />}

        {tab === "coupons" && (
          <div className="card space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                <input
                  className="field py-1.5 text-xs w-full sm:w-56"
                  placeholder="Search code or name…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  className="field py-1.5 text-xs w-full sm:w-36"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="paused">Paused</option>
                  <option value="draft">Draft</option>
                  <option value="expired">Expired</option>
                  <option value="disabled">Disabled</option>
                  <option value="archived">Archived</option>
                </select>
                <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={refreshCore}>
                  Filter
                </button>
              </div>
              {selectedIds.length > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="opacity-70">{selectedIds.length} selected:</span>
                  <button type="button" className="btn btn-ghost text-xs py-1" onClick={() => bulkStatus("active")}>Enable</button>
                  <button type="button" className="btn btn-ghost text-xs py-1" onClick={() => bulkStatus("paused")}>Pause</button>
                  <button type="button" className="btn btn-danger text-xs py-1" onClick={() => bulkStatus("disabled")}>Disable</button>
                </div>
              )}
            </div>

            <div className="table-scroll">
            <table className="table min-w-[780px]">
              <thead>
                <tr>
                  <th className="w-8">
                    <input
                      type="checkbox"
                      checked={coupons.length > 0 && selectedIds.length === coupons.length}
                      onChange={(e) => setSelectedIds(e.target.checked ? coupons.map((c) => c.id) : [])}
                    />
                  </th>
                  <th>Code / Name</th>
                  <th>Offer</th>
                  <th>Type</th>
                  <th>Usage</th>
                  <th>Status</th>
                  <th>Expiry</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {coupons.length === 0 ? (
                  <tr><td colSpan={8} className="opacity-60 text-sm">No coupons found. Click &ldquo;Create Coupon&rdquo; to launch your first offer.</td></tr>
                ) : (
                  coupons.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(c.id)}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                            )
                          }
                        />
                      </td>
                      <td>
                        <div className="font-mono font-bold text-xs">{c.code}</div>
                        <div className="text-xs opacity-70">{c.name || c.description || "—"}</div>
                      </td>
                      <td className="text-xs font-medium">{discountLabel(c)}</td>
                      <td className="text-xs capitalize">{(c.coupon_type || "public").replace("_", " ")}</td>
                      <td className="text-xs">
                        {c.usage_count || 0}
                        {c.usage_limit ? ` / ${c.usage_limit}` : ""}
                        {(c.reserved_usage_count || 0) > 0 && (
                          <span className="opacity-60"> (+{c.reserved_usage_count} held)</span>
                        )}
                      </td>
                      <td><span className={statusBadgeClass(c.status || (c.is_active ? "active" : "disabled"))}>{c.status || (c.is_active ? "active" : "disabled")}</span></td>
                      <td className="text-xs">{c.expires_at ? new Date(c.expires_at).toLocaleDateString("en-IN") : "No expiry"}</td>
                      <td>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            className="btn btn-ghost text-xs py-1 px-2"
                            title="Edit"
                            onClick={() => {
                              setEditing(c);
                              setTab("create");
                            }}
                          >
                            <Edit3 size={13} />
                          </button>
                          <button type="button" className="btn btn-ghost text-xs py-1 px-2" title="Duplicate" onClick={() => duplicateCoupon(c.id)}>
                            <Copy size={13} />
                          </button>
                          {c.status !== "archived" && (
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" title="Archive" onClick={() => setArchiveConfirm(c)}>
                              <Archive size={13} />
                            </button>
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

        {tab === "create" && (
          <CouponWizard
            initial={editing}
            campaigns={campaigns}
            catalog={catalog}
            onCancel={() => {
              setEditing(null);
              setTab("coupons");
            }}
            onSaved={(msg) => {
              setEditing(null);
              notify(msg);
              setTab("coupons");
              void refreshCore();
            }}
          />
        )}

        {tab === "campaigns" && (
          <CampaignsTab campaigns={campaigns} onRefresh={refreshCore} notify={notify} />
        )}
        {tab === "assignments" && <AssignmentsTab coupons={coupons} notify={notify} />}
        {tab === "automations" && <AutomationsTab coupons={coupons} notify={notify} />}
        {tab === "redemptions" && <RedemptionsTab />}
        {tab === "settings" && <SettingsTab notify={notify} />}

        {/* In-page confirmation modal (no browser alert/confirm) */}
        {archiveConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="card max-w-md w-full space-y-4">
              <h3 className="font-bold text-lg">Archive Coupon?</h3>
              <p className="text-sm opacity-75">
                Coupon <strong className="font-mono">{archiveConfirm.code}</strong> will be disabled and archived.
                Historical redemption records will be preserved safely.
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn btn-ghost text-sm" onClick={() => setArchiveConfirm(null)}>Cancel</button>
                <button type="button" className="btn btn-danger text-sm" onClick={confirmArchive}>Archive Coupon</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
