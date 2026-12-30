"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type InventoryRow = {
  id: string;
  name: string;
  sku: string;
  stock_quantity: number;
  total_stock?: number;
  reserved_stock?: number;
  available_stock?: number;
  low_stock_threshold: number;
  is_active: boolean;
};

type LogRow = {
  id: string;
  change_quantity: number;
  reason: string;
  reference_id?: string | null;
  created_at: string;
  product?: { name: string; sku: string } | null;
};

type ReservationRow = {
  id: string;
  order_id: string;
  user_id: string;
  product_id: string;
  sku: string | null;
  quantity: number;
  status: "ACTIVE" | "CONFIRMED" | "RELEASED" | "EXPIRED";
  payment_provider: string;
  created_at: string;
  expires_at: string | null;
  release_reason: string | null;
  product?: { name: string; sku: string } | null;
  order?: {
    order_number: string;
    status: string;
    payment_status: string;
    reconciliation_status?: string;
  } | null;
};

function reservationBadge(status: ReservationRow["status"]) {
  if (status === "CONFIRMED") return "badge-ok";
  if (status === "ACTIVE") return "badge-warn";
  if (status === "EXPIRED") return "badge-danger";
  return "badge-muted";
}

export default function InventoryPage() {
  const router = useRouter();
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [resFilter, setResFilter] = useState<string>("ACTIVE");
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    productId: "",
    changeQuantity: "",
    reason: "restock",
  });

  async function load(statusFilter = resFilter) {
    const qs = statusFilter ? `?status=${statusFilter}` : "";
    const [inv, log, resv] = await Promise.all([
      api<{ data: InventoryRow[] }>("/api/inventory"),
      api<{ data: LogRow[] }>("/api/inventory/log"),
      api<{ data: ReservationRow[]; migrationRequired?: boolean }>(
        `/api/inventory/reservations${qs}`
      ),
    ]);
    setRows(inv.data);
    setLogs(log.data);
    setReservations(resv.data || []);
    setMigrationRequired(Boolean(resv.migrationRequired));
    if (!form.productId && inv.data[0]) {
      setForm((f) => ({ ...f, productId: inv.data[0].id }));
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function onAdjust(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      const result = await api<{
        newStock: number;
        reservedStock?: number;
        availableStock?: number;
      }>("/api/inventory/adjust", {
        method: "POST",
        body: JSON.stringify({
          productId: form.productId,
          changeQuantity: Number(form.changeQuantity),
          reason: form.reason,
        }),
      });
      setForm((f) => ({ ...f, changeQuantity: "" }));
      setNotice(
        `Stock updated — Total: ${result.newStock}, Reserved: ${result.reservedStock ?? 0}, Available: ${result.availableStock ?? result.newStock}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Adjust failed");
    }
  }

  async function expireOverdue() {
    setError("");
    setNotice("");
    try {
      const res = await api<{ expired: number }>("/api/inventory/reservations/expire", {
        method: "POST",
      });
      setNotice(`Expiration sweep completed — ${res.expired} reservation(s) expired.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Expiration sweep failed");
    }
  }

  async function releaseReservation(orderId: string) {
    if (!confirm("Release this active reservation and cancel the pending order?")) return;
    setError("");
    setNotice("");
    try {
      await api(`/api/inventory/reservations/${orderId}/release`, {
        method: "POST",
      });
      setNotice("Reservation released and available stock restored.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release reservation");
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold mb-1" style={{ fontFamily: "var(--font-display)" }}>
            Inventory &amp; Reservations
          </h1>
          <p className="text-sm opacity-60">
            Available Stock = Total Stock − Reserved Stock. Adjustments protect active reservations.
          </p>
        </div>
        <button className="btn btn-ghost" type="button" onClick={expireOverdue}>
          Expire overdue reservations
        </button>
      </div>

      {migrationRequired && (
        <p className="badge badge-warn mb-4">
          Run database/migrations/inventory_reservations.sql in Supabase to enable reservation tracking.
        </p>
      )}
      {error && <p className="badge badge-danger mb-4">{error}</p>}
      {notice && <p className="badge badge-ok mb-4">{notice}</p>}

      <form onSubmit={onAdjust} className="card mb-6 grid gap-3 md:grid-cols-4">
        <div className="md:col-span-2">
          <label className="text-sm font-medium">Product</label>
          <select
            className="field mt-1"
            value={form.productId}
            onChange={(e) => setForm({ ...form, productId: e.target.value })}
            required
          >
            {rows.map((r) => {
              const total = r.total_stock ?? r.stock_quantity;
              const reserved = r.reserved_stock ?? 0;
              const available = r.available_stock ?? Math.max(0, total - reserved);
              return (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.sku}) — Total: {total}, Reserved: {reserved}, Avail: {available}
                </option>
              );
            })}
          </select>
        </div>
        <div>
          <label className="text-sm font-medium">Change (+/-)</label>
          <input
            className="field mt-1"
            type="number"
            required
            value={form.changeQuantity}
            onChange={(e) => setForm({ ...form, changeQuantity: e.target.value })}
            placeholder="e.g. 10 or -2"
          />
        </div>
        <div>
          <label className="text-sm font-medium">Reason</label>
          <input
            className="field mt-1"
            required
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
        </div>
        <div className="md:col-span-4">
          <button className="btn btn-primary" type="submit">Apply adjustment</button>
        </div>
      </form>

      <div className="card mb-6">
        <h2 className="font-semibold mb-3">Current stock breakdown</h2>
        <div className="table-scroll">
        <table className="table min-w-[600px]">
          <thead>
            <tr>
              <th>Product</th>
              <th>SKU</th>
              <th>Total</th>
              <th>Reserved</th>
              <th>Available</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const total = r.total_stock ?? r.stock_quantity;
              const reserved = r.reserved_stock ?? 0;
              const available = r.available_stock ?? Math.max(0, total - reserved);
              const out = available <= 0;
              const low = !out && available <= (r.low_stock_threshold ?? 5);
              return (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.sku}</td>
                  <td>{total}</td>
                  <td>{reserved > 0 ? <span className="badge badge-warn">{reserved}</span> : 0}</td>
                  <td>
                    <span className={`badge ${out ? "badge-danger" : low ? "badge-warn" : "badge-ok"}`}>
                      {available}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${out ? "badge-danger" : low ? "badge-warn" : "badge-ok"}`}>
                      {out ? "Out of stock" : low ? "Low stock" : "In stock"}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>

      <div className="card mb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="font-semibold">Inventory reservations</h2>
          <select
            className="field w-full sm:w-auto"
            value={resFilter}
            onChange={(e) => {
              setResFilter(e.target.value);
              load(e.target.value).catch((err) => setError(err.message));
            }}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="CONFIRMED">CONFIRMED</option>
            <option value="RELEASED">RELEASED</option>
            <option value="EXPIRED">EXPIRED</option>
          </select>
        </div>
        <div className="table-scroll">
        <table className="table min-w-[700px]">
          <thead>
            <tr>
              <th>Order</th>
              <th>Product</th>
              <th>Qty</th>
              <th>Method</th>
              <th>Status</th>
              <th>Expires</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {reservations.map((rv) => (
              <tr key={rv.id}>
                <td>
                  <div className="font-medium">{rv.order?.order_number || rv.order_id.slice(0, 8)}</div>
                  {rv.order?.reconciliation_status && rv.order.reconciliation_status !== "NONE" && (
                    <span className="badge badge-danger mt-1">{rv.order.reconciliation_status}</span>
                  )}
                </td>
                <td>
                  <div>{rv.product?.name || "—"}</div>
                  <div className="text-xs opacity-50">{rv.sku || rv.product?.sku || ""}</div>
                </td>
                <td>{rv.quantity}</td>
                <td className="uppercase text-xs">{rv.payment_provider}</td>
                <td>
                  <span className={`badge ${reservationBadge(rv.status)}`}>{rv.status}</span>
                </td>
                <td className="text-xs opacity-70">
                  {rv.expires_at ? new Date(rv.expires_at).toLocaleString("en-IN") : "No expiry (COD)"}
                </td>
                <td>
                  {rv.status === "ACTIVE" && (
                    <button
                      type="button"
                      className="btn btn-danger text-xs"
                      onClick={() => releaseReservation(rv.order_id)}
                    >
                      Release
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {reservations.length === 0 && (
              <tr>
                <td colSpan={7} className="opacity-50">No reservations found for this filter.</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className="card">
        <h2 className="font-semibold mb-3">Recent inventory audit log</h2>
        <div className="table-scroll">
        <table className="table min-w-[600px]">
          <thead>
            <tr>
              <th>Product</th>
              <th>Change</th>
              <th>Reason</th>
              <th>Order / Ref</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td>{l.product?.name || "—"}</td>
                <td>
                  <span className={`badge ${l.change_quantity >= 0 ? "badge-ok" : "badge-danger"}`}>
                    {l.change_quantity > 0 ? `+${l.change_quantity}` : l.change_quantity}
                  </span>
                </td>
                <td>{l.reason}</td>
                <td className="text-xs opacity-60">{l.reference_id ? l.reference_id.slice(0, 8) : "—"}</td>
                <td className="text-xs opacity-60">{new Date(l.created_at).toLocaleString("en-IN")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </AdminShell>
  );
}
