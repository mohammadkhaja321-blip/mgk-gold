"use client";

import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Printer, RefreshCw, Truck, Upload, Warehouse as WarehouseIcon } from "lucide-react";
import AdminShell from "@/components/AdminShell";
import { api, formatINRPrecise, getToken } from "@/lib/api";
import { resolveAdminApiUrl } from "@/lib/urls";

type TabKey = "overview" | "pending" | "shipments" | "pickups" | "ndr" | "cod" | "warehouses" | "settings";

type ProviderStatus = {
  environment: "staging" | "production";
  configured: boolean;
  pickupLocationConfigured: boolean;
  pickupLocationName: string | null;
  scanWebhookAuthConfigured: boolean;
  documentWebhookAuthConfigured: boolean;
  internalBridgeConfigured: boolean;
  baseHost: string;
};

type OverviewData = {
  schemaMissing?: boolean;
  provider: ProviderStatus;
  counts: Record<string, number>;
};

type PendingOrder = {
  id: string;
  order_number: string;
  status: string;
  payment_provider: string | null;
  payment_status: string;
  total: number;
  created_at: string;
  shipping_address?: Record<string, string>;
  items?: Array<{ product_name_snapshot: string; quantity: number }>;
};

type Shipment = {
  id: string;
  order_id: string;
  awb: string | null;
  status: string;
  payment_mode: string;
  shipping_mode: string;
  actual_weight_grams: number;
  length_cm: number;
  breadth_cm: number;
  height_cm: number;
  cod_amount_paise: number;
  estimated_courier_cost_paise: number | null;
  rto_inspection_status: string | null;
  label_url: string | null;
  tracking_url: string | null;
  last_error: string | null;
  created_at: string;
  order?: { order_number: string; total: number; payment_provider: string };
};

type Warehouse = {
  id: string;
  warehouse_name: string;
  contact_person: string;
  phone: string;
  email: string | null;
  address_line_1: string;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
  is_active: boolean;
  synced_with_provider: boolean;
};

type PickupReq = {
  id: string;
  pickup_location_name: string;
  pickup_date: string;
  pickup_time: string;
  expected_package_count: number;
  provider_pickup_id: string | null;
  status: string;
  created_at: string;
};

type NdrRecord = {
  id: string;
  awb: string;
  nsl_code: string | null;
  failure_reason: string | null;
  attempt_count: number;
  action_requested: string | null;
  eligible_actions: string[];
  upl_id: string | null;
  upl_status: string | null;
  resolved_at: string | null;
  created_at: string;
};

type CodSummary = {
  totalDeliveredCount: number;
  totalExpectedPaise: number;
  totalReportedPaise: number;
  totalRemittancePendingPaise: number;
  totalRemittedPaise: number;
  totalBankVerifiedPaise: number;
  totalOutstandingPaise: number;
  totalDeductionsPaise: number;
  discrepancyCount: number;
  totalDiscrepancyPaise: number;
  totalRtoChargesPaise: number;
};

type CodCollection = {
  id: string;
  awb: string | null;
  financial_state: string;
  expected_amount_paise: number;
  reported_collected_paise: number | null;
  courier_deductions_paise: number;
  net_settled_paise: number | null;
  discrepancy_paise: number;
  remittance_reference: string | null;
  bank_transaction_reference: string | null;
  order?: { order_number: string };
};

type CodRemittance = {
  id: string;
  remittance_reference: string;
  remittance_date: string | null;
  gross_amount_paise: number;
  deductions_paise: number;
  net_amount_paise: number;
  item_count: number;
  bank_credit_status: string;
  bank_transaction_reference: string | null;
};

type WebhookLog = {
  id: string;
  webhook_type: string;
  awb: string | null;
  auth_valid: boolean;
  processing_status: string;
  attempt_count: number;
  error_message: string | null;
  received_at: string;
};

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "pending", label: "Pending Approval" },
  { key: "shipments", label: "Shipments" },
  { key: "pickups", label: "Pickups" },
  { key: "ndr", label: "NDR" },
  { key: "cod", label: "COD & Bank" },
  { key: "warehouses", label: "Warehouses" },
  { key: "settings", label: "Settings & Webhooks" },
];

export default function ShippingPage() {
  const [tab, setTab] = useState<TabKey>("overview");
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [pickups, setPickups] = useState<PickupReq[]>([]);
  const [ndrList, setNdrList] = useState<NdrRecord[]>([]);
  const [codSummary, setCodSummary] = useState<CodSummary | null>(null);
  const [codCollections, setCodCollections] = useState<CodCollection[]>([]);
  const [remittances, setRemittances] = useState<CodRemittance[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookLog[]>([]);
  const [providerSettings, setProviderSettings] = useState<Record<string, unknown> | null>(null);

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Explicit Admin Approval modal for creating a Delhivery shipment
  const [approveOrder, setApproveOrder] = useState<PendingOrder | null>(null);
  const [manifestForm, setManifestForm] = useState({
    warehouseId: "",
    shippingMode: "Surface" as "Surface" | "Express",
    actualWeightGrams: "250",
    lengthCm: "15",
    breadthCm: "12",
    heightCm: "6",
    hsnCode: "7117",
    ewaybillNumber: "",
  });

  // Warehouse form
  const [whForm, setWhForm] = useState({
    warehouse_name: "",
    contact_person: "",
    phone: "",
    email: "",
    address_line_1: "",
    city: "",
    state: "",
    pincode: "",
    is_default: true,
    syncWithDelhivery: false,
  });

  // Pickup batch form
  const [pickupDate, setPickupDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pickupTime, setPickupTime] = useState("14:00");
  const [selectedPickupIds, setSelectedPickupIds] = useState<string[]>([]);

  // COD CSV import & bank verification
  const [remRef, setRemRef] = useState("");
  const [remDate, setRemDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [remCsv, setRemCsv] = useState("");
  const [bankModal, setBankModal] = useState<CodRemittance | null>(null);
  const [bankRef, setBankRef] = useState("");
  const [bankAmount, setBankAmount] = useState("");

  async function loadAll() {
    setError("");
    const [ov, st, po, sh, wh, pk, ndr, cs, cc, rm, wl] = await Promise.all([
      api<OverviewData>("/api/shipping/overview"),
      api<{ settings: Record<string, unknown> | null }>("/api/shipping/status"),
      api<{ data: PendingOrder[] }>("/api/shipping/pending-orders").catch(() => ({ data: [] })),
      api<{ data: Shipment[] }>("/api/shipping/shipments").catch(() => ({ data: [] })),
      api<{ data: Warehouse[] }>("/api/shipping/warehouses").catch(() => ({ data: [] })),
      api<{ data: PickupReq[] }>("/api/shipping/pickups").catch(() => ({ data: [] })),
      api<{ data: NdrRecord[] }>("/api/shipping/ndr").catch(() => ({ data: [] })),
      api<{ summary: CodSummary | null }>("/api/cod/summary").catch(() => ({ summary: null })),
      api<{ data: CodCollection[] }>("/api/cod/collections").catch(() => ({ data: [] })),
      api<{ data: CodRemittance[] }>("/api/cod/remittances").catch(() => ({ data: [] })),
      api<{ data: WebhookLog[] }>("/api/shipping/webhooks/logs").catch(() => ({ data: [] })),
    ]);
    setOverview(ov);
    setProviderSettings(st.settings);
    setPendingOrders(po.data || []);
    setShipments(sh.data || []);
    setWarehouses(wh.data || []);
    setPickups(pk.data || []);
    setNdrList(ndr.data || []);
    setCodSummary(cs.summary);
    setCodCollections(cc.data || []);
    setRemittances(rm.data || []);
    setWebhookLogs(wl.data || []);
    if (!manifestForm.warehouseId && wh.data?.[0]) {
      setManifestForm((f) => ({ ...f, warehouseId: wh.data[0].id }));
    }
  }

  useEffect(() => {
    loadAll().catch((err) => setError(err instanceof Error ? err.message : "Failed to load shipping module"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onApproveAndManifest(e: FormEvent) {
    e.preventDefault();
    if (!approveOrder || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await api<{ awb?: string }>("/api/shipping/shipments", {
        method: "POST",
        body: JSON.stringify({
          orderId: approveOrder.id,
          warehouseId: manifestForm.warehouseId || undefined,
          shippingMode: manifestForm.shippingMode,
          actualWeightGrams: Number(manifestForm.actualWeightGrams),
          lengthCm: Number(manifestForm.lengthCm),
          breadthCm: Number(manifestForm.breadthCm),
          heightCm: Number(manifestForm.heightCm),
          hsnCode: manifestForm.hsnCode || undefined,
          ewaybillNumber: manifestForm.ewaybillNumber || undefined,
          idempotencyKey: `manifest-${approveOrder.id}`,
        }),
      });
      setNotice(`Shipment manifested for ${approveOrder.order_number}. AWB: ${created.awb || "pending"}`);
      setApproveOrder(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not manifest shipment");
    } finally {
      setBusy(false);
    }
  }

  async function onCreateWarehouse(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/shipping/warehouses", { method: "POST", body: JSON.stringify(whForm) });
      setNotice("Warehouse saved.");
      setWhForm({
        warehouse_name: "",
        contact_person: "",
        phone: "",
        email: "",
        address_line_1: "",
        city: "",
        state: "",
        pincode: "",
        is_default: false,
        syncWithDelhivery: false,
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Warehouse save failed");
    } finally {
      setBusy(false);
    }
  }

  async function onSchedulePickup(e: FormEvent) {
    e.preventDefault();
    if (!selectedPickupIds.length) {
      setError("Select at least one manifested shipment.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/shipping/pickups", {
        method: "POST",
        body: JSON.stringify({
          pickupDate,
          pickupTime,
          shipmentIds: selectedPickupIds,
        }),
      });
      setNotice(`Pickup request submitted for ${selectedPickupIds.length} shipment(s).`);
      setSelectedPickupIds([]);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pickup request failed");
    } finally {
      setBusy(false);
    }
  }

  async function onImportRemittance(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ summary: { total: number; matched: number; mismatched: number; unmatched: number } }>(
        "/api/cod/remittances/import",
        {
          method: "POST",
          body: JSON.stringify({
            remittanceReference: remRef,
            remittanceDate: remDate,
            csvText: remCsv,
          }),
        }
      );
      setNotice(
        `Imported ${res.summary.total} row(s): ${res.summary.matched} matched, ${res.summary.mismatched} discrepancy, ${res.summary.unmatched} unmatched.`
      );
      setRemRef("");
      setRemCsv("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV import failed");
    } finally {
      setBusy(false);
    }
  }

  async function onVerifyBank(e: FormEvent) {
    e.preventDefault();
    if (!bankModal) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/cod/remittances/${bankModal.id}/verify-bank`, {
        method: "POST",
        body: JSON.stringify({
          bankTransactionReference: bankRef,
          bankCreditedAmountRupees: Number(bankAmount),
        }),
      });
      setNotice("Bank credit verification recorded.");
      setBankModal(null);
      setBankRef("");
      setBankAmount("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bank verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function downloadCodCsv() {
    try {
      const token = getToken();
      const base = resolveAdminApiUrl();
      const res = await fetch(`${base.replace(/\/+$/, "")}/api/cod/export.csv`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "mgk-cod-reconciliation.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    }
  }

  async function shipmentAction(path: string, method: "POST" | "GET" = "POST", body?: unknown, successMsg?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api<Record<string, unknown>>(path, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (typeof res.pdfDownloadUrl === "string" && res.pdfDownloadUrl) {
        window.open(res.pdfDownloadUrl, "_blank", "noopener,noreferrer");
      }
      setNotice(successMsg || "Action completed.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell>
      <div className="space-y-5 max-w-[1400px]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2" style={{ fontFamily: "var(--font-display)" }}>
              <Truck size={22} /> Shipping &amp; Logistics
            </h1>
            <p className="text-sm opacity-60">
              Delhivery B2C · Admin-approved manifestation · NDR/RTO · Separate COD &amp; bank reconciliation.
            </p>
          </div>
          <button type="button" className="btn btn-ghost text-sm w-fit" onClick={() => loadAll().catch(() => null)}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>

        {overview?.schemaMissing && (
          <div className="card flex items-start gap-3 text-sm" style={{ background: "#fffaeb", borderColor: "#fedf89", color: "#b54708" }}>
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              <strong>Migration required for review:</strong> Run{" "}
              <code className="font-mono text-xs bg-white/80 px-1 rounded">database/migrations/delhivery_logistics.sql</code>{" "}
              in Supabase SQL Editor after reviewing it.
            </div>
          </div>
        )}

        {overview?.provider && !overview.provider.configured && (
          <div className="card flex items-start gap-3 text-sm" style={{ background: "#f6f7f8", borderColor: "#d5dae2" }}>
            <AlertTriangle size={18} className="shrink-0 mt-0.5 opacity-70" />
            <div>
              <strong>Delhivery credentials not configured ({overview.provider.environment}):</strong>{" "}
              Add <code className="font-mono text-xs">DELHIVERY_API_TOKEN</code> and{" "}
              <code className="font-mono text-xs">DELHIVERY_PICKUP_LOCATION</code> to{" "}
              <code className="font-mono text-xs">apps/admin-backend/.env</code> (local staging first).
            </div>
          </div>
        )}

        {notice && (
          <div className="card py-2.5 px-4 text-sm flex items-center gap-2" style={{ background: "#ecfdf3", borderColor: "#abefc6", color: "var(--color-success)" }}>
            <CheckCircle2 size={16} /> {notice}
          </div>
        )}
        {error && (
          <div className="card py-2.5 px-4 text-sm" style={{ background: "#fef3f2", borderColor: "#fecdca", color: "var(--color-danger)" }}>
            {error}
          </div>
        )}

        {/* Responsive horizontally scrollable tab bar */}
        <div className="flex flex-nowrap overflow-x-auto gap-1.5 border-b pb-3 sm:flex-wrap" style={{ borderColor: "#e4e0d6" }}>
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl whitespace-nowrap shrink-0 transition"
              style={{
                background: tab === t.key ? "#161b24" : "#fff",
                color: tab === t.key ? "#f3e6c4" : "#434e60",
                border: `1px solid ${tab === t.key ? "#161b24" : "#e4e0d6"}`,
              }}
            >
              {t.label}
              {t.key === "pending" && pendingOrders.length > 0 && ` (${pendingOrders.length})`}
              {t.key === "ndr" && (overview?.counts?.openNdr || 0) > 0 && ` (${overview?.counts?.openNdr})`}
            </button>
          ))}
        </div>

        {/* OVERVIEW */}
        {tab === "overview" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: "Pending Approval", value: pendingOrders.length },
                { label: "Ready for Pickup", value: overview?.counts?.readyForPickup ?? 0 },
                { label: "In Transit", value: overview?.counts?.inTransit ?? 0 },
                { label: "Out for Delivery", value: overview?.counts?.outForDelivery ?? 0 },
                { label: "Delivered", value: overview?.counts?.delivered ?? 0 },
                { label: "Open NDR", value: overview?.counts?.openNdr ?? 0 },
                { label: "RTO Active / Done", value: overview?.counts?.rto ?? 0 },
                { label: "COD Discrepancies", value: overview?.counts?.codDiscrepancyCount ?? 0 },
              ].map((stat) => (
                <div key={stat.label} className="card">
                  <div className="text-[11px] uppercase tracking-wider opacity-55">{stat.label}</div>
                  <div className="text-2xl font-bold mt-1">{stat.value}</div>
                </div>
              ))}
            </div>
            <div className="card text-sm space-y-1.5">
              <div className="font-semibold">Delhivery Environment Summary</div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="badge badge-muted">Env: {overview?.provider?.environment || "staging"}</span>
                <span className={`badge ${overview?.provider?.configured ? "badge-ok" : "badge-warn"}`}>
                  API Token: {overview?.provider?.configured ? "Configured" : "Missing"}
                </span>
                <span className={`badge ${overview?.provider?.scanWebhookAuthConfigured ? "badge-ok" : "badge-warn"}`}>
                  Scan Webhook Auth: {overview?.provider?.scanWebhookAuthConfigured ? "Set" : "Unset"}
                </span>
                <span className={`badge ${overview?.provider?.documentWebhookAuthConfigured ? "badge-ok" : "badge-warn"}`}>
                  Doc Webhook Auth: {overview?.provider?.documentWebhookAuthConfigured ? "Set" : "Unset"}
                </span>
                <span className={`badge ${overview?.provider?.internalBridgeConfigured ? "badge-ok" : "badge-warn"}`}>
                  Checkout Bridge: {overview?.provider?.internalBridgeConfigured ? "Ready" : "Unset"}
                </span>
              </div>
              <p className="text-xs opacity-65 pt-1">
                Host: <code className="font-mono">{overview?.provider?.baseHost || "staging-express.delhivery.com"}</code> ·
                Auto-manifest is <strong>disabled</strong> — every order requires explicit admin approval.
              </p>
            </div>
          </div>
        )}

        {/* PENDING APPROVAL */}
        {tab === "pending" && (
          <div className="card space-y-3">
            <div className="text-sm opacity-75">
              Verify address, payment status, and packed parcel weight/dimensions before handing an order to Delhivery. Unpaid Razorpay orders are excluded automatically.
            </div>
            <div className="table-scroll">
              <table className="table min-w-[720px]">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Items</th>
                    <th>Payment</th>
                    <th>Destination</th>
                    <th>Total</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="whitespace-nowrap">
                        <div className="font-medium">{o.order_number}</div>
                        <div className="text-xs opacity-55">{new Date(o.created_at).toLocaleDateString("en-IN")}</div>
                      </td>
                      <td className="text-xs">
                        {(o.items || []).map((i) => `${i.product_name_snapshot} ×${i.quantity}`).join(", ") || "—"}
                      </td>
                      <td>
                        <span className={`badge ${o.payment_provider === "cod" ? "badge-warn" : "badge-ok"}`}>
                          {o.payment_provider === "cod" ? "COD" : "Prepaid Paid"}
                        </span>
                      </td>
                      <td className="text-xs">
                        {o.shipping_address?.city || "—"}, {o.shipping_address?.pincode || "—"}
                      </td>
                      <td className="whitespace-nowrap font-medium">{formatINRPrecise(Number(o.total))}</td>
                      <td className="whitespace-nowrap">
                        <button
                          type="button"
                          className="btn btn-primary text-xs py-1.5"
                          onClick={() => setApproveOrder(o)}
                        >
                          Approve &amp; Manifest
                        </button>
                      </td>
                    </tr>
                  ))}
                  {pendingOrders.length === 0 && (
                    <tr><td colSpan={6} className="opacity-55 text-sm">No orders awaiting shipment approval.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SHIPMENTS */}
        {tab === "shipments" && (
          <div className="card">
            <div className="table-scroll">
              <table className="table min-w-[900px]">
                <thead>
                  <tr>
                    <th>AWB / Order</th>
                    <th>Status</th>
                    <th>Mode / Wt</th>
                    <th>COD</th>
                    <th>Est. Cost</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shipments.map((s) => (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap">
                        <div className="font-mono font-semibold text-xs">{s.awb || "PENDING AWB"}</div>
                        <div className="text-xs opacity-60">{s.order?.order_number || s.order_id.slice(0, 8)}</div>
                        {s.last_error && <div className="text-[11px] max-w-[200px] truncate" style={{ color: "var(--color-danger)" }}>{s.last_error}</div>}
                      </td>
                      <td>
                        <span className="badge badge-muted">{s.status}</span>
                        {s.rto_inspection_status === "pending" && (
                          <div className="mt-1"><span className="badge badge-warn">RTO Inspect Pending</span></div>
                        )}
                      </td>
                      <td className="text-xs whitespace-nowrap">
                        {s.payment_mode} · {s.shipping_mode}
                        <div className="opacity-60">{s.actual_weight_grams}g ({s.length_cm}×{s.breadth_cm}×{s.height_cm} cm)</div>
                      </td>
                      <td className="text-xs whitespace-nowrap">
                        {s.cod_amount_paise > 0 ? formatINRPrecise(s.cod_amount_paise / 100) : "—"}
                      </td>
                      <td className="text-xs whitespace-nowrap">
                        {s.estimated_courier_cost_paise != null ? formatINRPrecise(s.estimated_courier_cost_paise / 100) : "—"}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/shipments/${s.id}/sync-tracking`, "POST", undefined, "Tracking synced.")}>
                            <RefreshCw size={12} /> Sync
                          </button>
                          {s.awb && (
                            <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/shipments/${s.id}/label`, "POST", { pdfSize: "4R" }, "Label fetched.")}>
                              <Printer size={12} /> Label
                            </button>
                          )}
                          {s.awb && ["MANIFESTED", "PICKUP_PENDING", "NOT_PICKED"].includes(s.status) && (
                            <button type="button" className="btn btn-danger text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/shipments/${s.id}/cancel`, "POST", { reason: "Admin cancelled" }, "Shipment cancelled.")}>
                              Cancel
                            </button>
                          )}
                          {s.status === "RTO_DELIVERED" && s.rto_inspection_status === "pending" && (
                            <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/shipments/${s.id}/rto-inspect`, "POST", { restock: confirm("Restock returned item after inspection?\nOK = Restock, Cancel = Damaged (no restock)") }, "RTO inspection saved.")}>
                              Inspect RTO
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {shipments.length === 0 && (
                    <tr><td colSpan={6} className="opacity-55 text-sm">No shipments created yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PICKUPS */}
        {tab === "pickups" && (
          <div className="space-y-4">
            <form onSubmit={onSchedulePickup} className="card space-y-3">
              <div className="font-semibold text-sm">Create Batched Pickup Request</div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-medium block mb-1">Pickup Date</label>
                  <input className="field" type="date" required value={pickupDate} onChange={(e) => setPickupDate(e.target.value)} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Pickup Time</label>
                  <input className="field" type="time" required value={pickupTime} onChange={(e) => setPickupTime(e.target.value)} />
                </div>
                <div className="flex items-end">
                  <button className="btn btn-primary w-full" type="submit" disabled={busy}>
                    Schedule Pickup ({selectedPickupIds.length})
                  </button>
                </div>
              </div>
              <div className="space-y-1.5 text-xs">
                {shipments.filter((s) => ["MANIFESTED", "NOT_PICKED"].includes(s.status)).map((s) => (
                  <label key={s.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedPickupIds.includes(s.id)}
                      onChange={() =>
                        setSelectedPickupIds((prev) =>
                          prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                        )
                      }
                    />
                    <span className="font-mono">{s.awb}</span> · {s.order?.order_number}
                  </label>
                ))}
              </div>
            </form>
            <div className="card table-scroll">
              <table className="table min-w-[600px]">
                <thead><tr><th>Warehouse</th><th>Date / Time</th><th>Packages</th><th>Provider ID</th><th>Status</th></tr></thead>
                <tbody>
                  {pickups.map((p) => (
                    <tr key={p.id}>
                      <td>{p.pickup_location_name}</td>
                      <td className="whitespace-nowrap">{p.pickup_date} · {p.pickup_time}</td>
                      <td>{p.expected_package_count}</td>
                      <td className="font-mono text-xs">{p.provider_pickup_id || "—"}</td>
                      <td><span className="badge badge-muted">{p.status}</span></td>
                    </tr>
                  ))}
                  {pickups.length === 0 && <tr><td colSpan={5} className="opacity-55 text-sm">No pickup requests yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* NDR */}
        {tab === "ndr" && (
          <div className="card table-scroll">
            <table className="table min-w-[760px]">
              <thead><tr><th>AWB</th><th>Reason / NSL</th><th>Attempt</th><th>Async UPL</th><th>Actions</th></tr></thead>
              <tbody>
                {ndrList.map((n) => (
                  <tr key={n.id}>
                    <td className="font-mono text-xs font-semibold">{n.awb}</td>
                    <td className="text-xs">{n.failure_reason || "—"} {n.nsl_code && <span className="badge badge-muted ml-1">{n.nsl_code}</span>}</td>
                    <td>{n.attempt_count}</td>
                    <td className="text-xs">
                      {n.upl_id ? <span className="badge badge-warn">{n.upl_status || "submitted"} ({n.upl_id.slice(0, 8)})</span> : "—"}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {n.eligible_actions?.includes("RE-ATTEMPT") && (
                          <button type="button" className="btn btn-primary text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/ndr/${n.id}/action`, "POST", { action: "RE-ATTEMPT" }, "RE-ATTEMPT submitted asynchronously.")}>
                            Re-attempt
                          </button>
                        )}
                        {n.upl_id && (
                          <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/ndr/${n.id}/upl-status`, "GET", undefined, "UPL status refreshed.")}>
                            Check UPL
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {ndrList.length === 0 && <tr><td colSpan={5} className="opacity-55 text-sm">No NDR records.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {/* COD & BANK RECONCILIATION */}
        {tab === "cod" && (
          <div className="space-y-4">
            <div className="card text-xs" style={{ background: "#faf8f3", borderColor: "#e4e0d6" }}>
              <strong>Strict Financial Separation:</strong> Delivered ≠ COD Collected ≠ Remitted ≠ Bank Credited.
              All calculations use exact integer paise. Financial records cannot be deleted.
            </div>
            {codSummary && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: "Expected COD", value: formatINRPrecise(codSummary.totalExpectedPaise / 100) },
                  { label: "Remittance Pending", value: formatINRPrecise(codSummary.totalRemittancePendingPaise / 100) },
                  { label: "Bank Verified", value: formatINRPrecise(codSummary.totalBankVerifiedPaise / 100) },
                  { label: "Outstanding", value: formatINRPrecise(codSummary.totalOutstandingPaise / 100) },
                  { label: "Courier Deductions", value: formatINRPrecise(codSummary.totalDeductionsPaise / 100) },
                  { label: "Discrepancies", value: `${codSummary.discrepancyCount} (${formatINRPrecise(codSummary.totalDiscrepancyPaise / 100)})` },
                  { label: "RTO Charges", value: formatINRPrecise(codSummary.totalRtoChargesPaise / 100) },
                ].map((c) => (
                  <div key={c.label} className="card">
                    <div className="text-[11px] uppercase tracking-wider opacity-55">{c.label}</div>
                    <div className="text-lg font-bold mt-1">{c.value}</div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={onImportRemittance} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-sm flex items-center gap-2"><Upload size={15} /> Import Delhivery COD Remittance CSV</div>
                <button type="button" className="btn btn-ghost text-xs py-1.5" onClick={downloadCodCsv}>
                  <Download size={13} /> Export CSV
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input className="field" required placeholder="Remittance batch reference (unique)" value={remRef} onChange={(e) => setRemRef(e.target.value)} />
                <input className="field" type="date" value={remDate} onChange={(e) => setRemDate(e.target.value)} />
              </div>
              <textarea
                className="field min-h-[100px] font-mono text-xs"
                required
                placeholder={"awb,order_number,collected_amount,deductions,net_amount\n1234567890,MGK-20261230-XXXX,2500.00,65.00,2435.00"}
                value={remCsv}
                onChange={(e) => setRemCsv(e.target.value)}
              />
              <button type="submit" className="btn btn-primary text-sm" disabled={busy}>Import &amp; Reconcile Batch</button>
            </form>

            <div className="card table-scroll">
              <div className="font-semibold text-sm mb-3">Remittance Batches</div>
              <table className="table min-w-[720px]">
                <thead><tr><th>Batch Ref</th><th>Date</th><th>Gross</th><th>Deductions</th><th>Net</th><th>Bank Status</th><th></th></tr></thead>
                <tbody>
                  {remittances.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono text-xs font-semibold">{r.remittance_reference}</td>
                      <td className="text-xs">{r.remittance_date || "—"}</td>
                      <td className="text-xs">{formatINRPrecise(r.gross_amount_paise / 100)}</td>
                      <td className="text-xs">{formatINRPrecise(r.deductions_paise / 100)}</td>
                      <td className="text-xs font-semibold">{formatINRPrecise(r.net_amount_paise / 100)}</td>
                      <td><span className={`badge ${r.bank_credit_status === "BANK_CREDIT_VERIFIED" ? "badge-ok" : "badge-warn"}`}>{r.bank_credit_status}</span></td>
                      <td>
                        {r.bank_credit_status !== "BANK_CREDIT_VERIFIED" && (
                          <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => { setBankModal(r); setBankAmount(String(r.net_amount_paise / 100)); }}>
                            Match Bank Credit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {remittances.length === 0 && <tr><td colSpan={7} className="opacity-55 text-sm">No remittances imported yet.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="card table-scroll">
              <div className="font-semibold text-sm mb-3">COD Collections Ledger</div>
              <table className="table min-w-[760px]">
                <thead><tr><th>Order / AWB</th><th>State</th><th>Expected</th><th>Reported</th><th>Discrepancy</th><th>Bank Ref</th></tr></thead>
                <tbody>
                  {codCollections.map((c) => (
                    <tr key={c.id}>
                      <td><div className="text-xs font-semibold">{c.order?.order_number || "—"}</div><div className="font-mono text-[11px] opacity-60">{c.awb || "—"}</div></td>
                      <td><span className={`badge ${c.financial_state === "BANK_CREDIT_VERIFIED" ? "badge-ok" : c.financial_state === "DISCREPANCY" ? "badge-danger" : "badge-warn"}`}>{c.financial_state}</span></td>
                      <td className="text-xs">{formatINRPrecise(c.expected_amount_paise / 100)}</td>
                      <td className="text-xs">{c.reported_collected_paise != null ? formatINRPrecise(c.reported_collected_paise / 100) : "—"}</td>
                      <td className="text-xs">{c.discrepancy_paise !== 0 ? formatINRPrecise(c.discrepancy_paise / 100) : "—"}</td>
                      <td className="font-mono text-xs">{c.bank_transaction_reference || "—"}</td>
                    </tr>
                  ))}
                  {codCollections.length === 0 && <tr><td colSpan={6} className="opacity-55 text-sm">No COD collection records yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* WAREHOUSES */}
        {tab === "warehouses" && (
          <div className="space-y-4">
            <form onSubmit={onCreateWarehouse} className="card grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2 flex items-center gap-2 font-semibold text-sm">
                <WarehouseIcon size={16} /> Register Pickup Warehouse (exact Delhivery name, case &amp; spaces)
              </div>
              <input className="field" required placeholder="Exact Delhivery Warehouse Name" value={whForm.warehouse_name} onChange={(e) => setWhForm({ ...whForm, warehouse_name: e.target.value })} />
              <input className="field" required placeholder="Contact Person" value={whForm.contact_person} onChange={(e) => setWhForm({ ...whForm, contact_person: e.target.value })} />
              <input className="field" required placeholder="Phone (10 digits)" value={whForm.phone} onChange={(e) => setWhForm({ ...whForm, phone: e.target.value })} />
              <input className="field" type="email" placeholder="Email (optional)" value={whForm.email} onChange={(e) => setWhForm({ ...whForm, email: e.target.value })} />
              <input className="field sm:col-span-2" required placeholder="Complete Pickup Address" value={whForm.address_line_1} onChange={(e) => setWhForm({ ...whForm, address_line_1: e.target.value })} />
              <input className="field" required placeholder="City" value={whForm.city} onChange={(e) => setWhForm({ ...whForm, city: e.target.value })} />
              <input className="field" required placeholder="State" value={whForm.state} onChange={(e) => setWhForm({ ...whForm, state: e.target.value })} />
              <input className="field" required pattern="[0-9]{6}" placeholder="6-digit PIN Code" value={whForm.pincode} onChange={(e) => setWhForm({ ...whForm, pincode: e.target.value })} />
              <div className="flex flex-col gap-1.5 justify-center text-xs">
                <label className="flex items-center gap-2"><input type="checkbox" checked={whForm.is_default} onChange={(e) => setWhForm({ ...whForm, is_default: e.target.checked })} /> Set as default pickup warehouse</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={whForm.syncWithDelhivery} onChange={(e) => setWhForm({ ...whForm, syncWithDelhivery: e.target.checked })} /> Also register via Delhivery API now</label>
              </div>
              <div className="sm:col-span-2">
                <button type="submit" className="btn btn-primary text-sm" disabled={busy}>Save Warehouse</button>
              </div>
            </form>
            <div className="card table-scroll">
              <table className="table min-w-[680px]">
                <thead><tr><th>Name</th><th>City / PIN</th><th>Phone</th><th>Synced</th><th>Default</th></tr></thead>
                <tbody>
                  {warehouses.map((w) => (
                    <tr key={w.id}>
                      <td className="font-medium">{w.warehouse_name}</td>
                      <td className="text-xs">{w.city}, {w.state} — {w.pincode}</td>
                      <td className="text-xs">{w.phone}</td>
                      <td><span className={`badge ${w.synced_with_provider ? "badge-ok" : "badge-muted"}`}>{w.synced_with_provider ? "Synced" : "Local only"}</span></td>
                      <td>{w.is_default ? <span className="badge badge-ok">Default</span> : "—"}</td>
                    </tr>
                  ))}
                  {warehouses.length === 0 && <tr><td colSpan={5} className="opacity-55 text-sm">No warehouses configured yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SETTINGS & WEBHOOKS */}
        {tab === "settings" && (
          <div className="space-y-4">
            <div className="card space-y-2 text-xs">
              <div className="font-semibold text-sm">Webhook Endpoints (configure in Delhivery One &amp; verify activation)</div>
              <div>Scan Push: <code className="font-mono bg-[#f6f7f8] px-1.5 py-0.5 rounded">POST /api/webhooks/delhivery/scan</code></div>
              <div>Document / POD Push: <code className="font-mono bg-[#f6f7f8] px-1.5 py-0.5 rounded">POST /api/webhooks/delhivery/document</code></div>
              <p className="opacity-65 pt-1">
                Do not treat webhooks as active until Delhivery activates and sends a verified test event.
                Current DB flags: Scan={String(Boolean(providerSettings?.scan_webhook_active))}, Doc={String(Boolean(providerSettings?.document_webhook_active))}, AutoPickup={String(Boolean(providerSettings?.auto_pickup_enabled))}.
              </p>
            </div>
            <div className="card table-scroll">
              <div className="font-semibold text-sm mb-3">Recent Webhook Event Logs</div>
              <table className="table min-w-[720px]">
                <thead><tr><th>Type</th><th>AWB</th><th>Auth</th><th>Status</th><th>Received</th><th></th></tr></thead>
                <tbody>
                  {webhookLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="uppercase text-xs">{l.webhook_type}</td>
                      <td className="font-mono text-xs">{l.awb || "—"}</td>
                      <td><span className={`badge ${l.auth_valid ? "badge-ok" : "badge-danger"}`}>{l.auth_valid ? "Valid" : "Invalid"}</span></td>
                      <td><span className={`badge ${l.processing_status === "processed" ? "badge-ok" : l.processing_status === "failed" ? "badge-danger" : "badge-muted"}`}>{l.processing_status}</span></td>
                      <td className="text-xs whitespace-nowrap">{new Date(l.received_at).toLocaleString("en-IN")}</td>
                      <td>
                        {l.processing_status === "failed" && (
                          <button type="button" className="btn btn-ghost text-xs py-1 px-2" onClick={() => shipmentAction(`/api/shipping/webhooks/logs/${l.id}/retry`, "POST", undefined, "Webhook reprocessed.")}>
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {webhookLogs.length === 0 && <tr><td colSpan={6} className="opacity-55 text-sm">No webhook events received yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* APPROVE & MANIFEST MODAL */}
        {approveOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <form onSubmit={onApproveAndManifest} className="card w-full max-w-lg space-y-3">
              <h3 className="font-bold text-lg">Approve &amp; Create Delhivery Shipment</h3>
              <p className="text-xs opacity-75">
                Order <strong>{approveOrder.order_number}</strong> · Mode:{" "}
                <strong>{approveOrder.payment_provider === "cod" ? `COD (Collect ${formatINRPrecise(Number(approveOrder.total))})` : "Prepaid (Collect ₹0)"}</strong>.
                Enter actual <strong>packed parcel</strong> weight &amp; dimensions (never product net quantity).
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium block mb-1">Warehouse</label>
                  <select className="field" value={manifestForm.warehouseId} onChange={(e) => setManifestForm({ ...manifestForm, warehouseId: e.target.value })}>
                    <option value="">Default active warehouse</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.warehouse_name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Shipping Mode</label>
                  <select className="field" value={manifestForm.shippingMode} onChange={(e) => setManifestForm({ ...manifestForm, shippingMode: e.target.value as "Surface" | "Express" })}>
                    <option value="Surface">Surface</option>
                    <option value="Express">Express</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Packed Weight (grams)</label>
                  <input className="field" type="number" min="10" required value={manifestForm.actualWeightGrams} onChange={(e) => setManifestForm({ ...manifestForm, actualWeightGrams: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">HSN Code</label>
                  <input className="field" value={manifestForm.hsnCode} onChange={(e) => setManifestForm({ ...manifestForm, hsnCode: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Length (cm)</label>
                  <input className="field" type="number" min="1" step="0.1" required value={manifestForm.lengthCm} onChange={(e) => setManifestForm({ ...manifestForm, lengthCm: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Breadth (cm)</label>
                  <input className="field" type="number" min="1" step="0.1" required value={manifestForm.breadthCm} onChange={(e) => setManifestForm({ ...manifestForm, breadthCm: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">Height (cm)</label>
                  <input className="field" type="number" min="1" step="0.1" required value={manifestForm.heightCm} onChange={(e) => setManifestForm({ ...manifestForm, heightCm: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1">E-Waybill (optional)</label>
                  <input className="field" value={manifestForm.ewaybillNumber} onChange={(e) => setManifestForm({ ...manifestForm, ewaybillNumber: e.target.value })} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" className="btn btn-ghost text-sm" onClick={() => setApproveOrder(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary text-sm" disabled={busy}>
                  {busy ? "Creating…" : "Confirm & Manifest"}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* VERIFY BANK CREDIT MODAL */}
        {bankModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <form onSubmit={onVerifyBank} className="card w-full max-w-md space-y-3">
              <h3 className="font-bold text-lg">Match Bank Credit</h3>
              <p className="text-xs opacity-75">
                Batch <strong>{bankModal.remittance_reference}</strong> · Expected net payout:{" "}
                <strong>{formatINRPrecise(bankModal.net_amount_paise / 100)}</strong>.
              </p>
              <input className="field" required placeholder="Bank UTR / Transaction Reference" value={bankRef} onChange={(e) => setBankRef(e.target.value)} />
              <input className="field" type="number" step="0.01" min="0" required placeholder="Amount credited in bank (₹)" value={bankAmount} onChange={(e) => setBankAmount(e.target.value)} />
              <div className="flex justify-end gap-2">
                <button type="button" className="btn btn-ghost text-sm" onClick={() => setBankModal(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary text-sm" disabled={busy}>Verify Bank Credit</button>
              </div>
            </form>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
