"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, formatINR, getToken } from "@/lib/api";

type Order = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  payment_provider: string | null;
  reservation_status?: string;
  reconciliation_status?: string;
  failure_reason?: string | null;
  subtotal: number;
  discount: number;
  shipping_fee: number;
  total: number;
  created_at: string;
  items?: Array<{ product_name_snapshot: string; quantity: number }>;
};

const STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
];

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  async function load(status = filter) {
    const qs = status ? `?status=${status}` : "";
    const res = await api<{ data: Order[] }>(`/api/orders${qs}`);
    setOrders(res.data);
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    load().catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function updateStatus(id: string, status: string) {
    try {
      let restock: boolean | undefined;
      if (status === "returned") {
        restock = confirm(
          "Is the returned item in resalable condition and should it be restocked?\n\nOK = Restock inventory\nCancel = Mark returned WITHOUT restocking"
        );
      }
      await api(`/api/orders/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, ...(restock !== undefined ? { restock } : {}) }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function markPaid(id: string) {
    try {
      await api(`/api/orders/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ payment_status: "paid" }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  return (
    <AdminShell>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Orders
          </h1>
          <p className="text-sm opacity-60">Fulfill and update customer orders.</p>
        </div>
        <select
          className="field w-auto"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            load(e.target.value).catch((err) => setError(err.message));
          }}
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Items</th>
              <th>Total</th>
              <th>Payment</th>
              <th>Reservation</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>
                  <div className="font-medium">{o.order_number}</div>
                  <div className="text-xs opacity-50">
                    {new Date(o.created_at).toLocaleString("en-IN")}
                  </div>
                  {o.reconciliation_status && o.reconciliation_status !== "NONE" && (
                    <div className="mt-1">
                      <span className="badge badge-danger">{o.reconciliation_status}</span>
                    </div>
                  )}
                </td>
                <td>
                  {(o.items || [])
                    .slice(0, 2)
                    .map((i) => `${i.product_name_snapshot} ×${i.quantity}`)
                    .join(", ") || "—"}
                </td>
                <td>
                  <div>{formatINR(Number(o.total))}</div>
                  {Number(o.discount) > 0 && (
                    <div className="text-xs opacity-50">
                      Sub: {formatINR(Number(o.subtotal))} · Disc: -{formatINR(Number(o.discount))}
                    </div>
                  )}
                </td>
                <td>
                  <span className={`badge ${o.payment_status === "paid" ? "badge-ok" : o.payment_status === "failed" ? "badge-danger" : "badge-warn"}`}>
                    {o.payment_status}
                  </span>
                </td>
                <td>
                  <span className="badge badge-muted">
                    {o.reservation_status || "NONE"}
                  </span>
                </td>
                <td>
                  <select
                    className="field"
                    value={o.status}
                    onChange={(e) => updateStatus(o.id, e.target.value)}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </td>
                <td>
                  {o.payment_status !== "paid" && o.status !== "cancelled" && (
                    <button className="btn btn-ghost" onClick={() => markPaid(o.id)}>
                      Mark paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={7} className="opacity-50">No orders found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
