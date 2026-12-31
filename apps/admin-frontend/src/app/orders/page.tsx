"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, formatINR, getToken } from "@/lib/api";

type OrderItem = {
  id?: string;
  product_name_snapshot: string;
  quantity: number;
  unit_price?: number;
  total_price?: number;
};

type Order = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  payment_provider: string | null;
  reservation_status?: string;
  reconciliation_status?: string;
  failure_reason?: string | null;
  coupon_code?: string | null;
  subtotal: number;
  discount: number;
  shipping_fee: number;
  total: number;
  created_at: string;
  items?: OrderItem[];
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

function paymentBadgeClass(status: string) {
  if (status === "paid") return "badge-ok";
  if (status === "failed") return "badge-danger";
  return "badge-warn";
}

function reservationBadgeClass(status?: string) {
  if (status === "CONFIRMED") return "badge-ok";
  if (status === "ACTIVE") return "badge-warn";
  if (status === "EXPIRED") return "badge-danger";
  return "badge-muted";
}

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

  function renderOrderItems(items?: OrderItem[]) {
    if (!items || items.length === 0) {
      return <span className="opacity-50">—</span>;
    }
    const totalUnits = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    return (
      <div className="space-y-1">
        {items.length > 1 && (
          <div className="text-[11px] font-semibold uppercase tracking-wide opacity-55">
            {items.length} products · {totalUnits} units
          </div>
        )}
        <ul className="space-y-1 m-0 p-0 list-none">
          {items.map((item, idx) => (
            <li
              key={item.id || `${item.product_name_snapshot}-${idx}`}
              className="text-sm leading-snug"
            >
              <span className="font-medium">{item.product_name_snapshot}</span>{" "}
              <span className="opacity-65 whitespace-nowrap">×{item.quantity}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <AdminShell>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Orders
          </h1>
          <p className="text-sm opacity-60">Fulfill and update customer orders.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <Link href="/shipping" className="btn btn-ghost text-sm">
            Shipping &amp; Logistics
          </Link>
          <select
            className="field w-full sm:w-48"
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
      </div>

      {error && <p className="badge badge-danger mb-4 whitespace-normal">{error}</p>}

      {/* Mobile card layout */}
      <div className="md:hidden space-y-3">
        {orders.map((o) => (
          <article key={o.id} className="card space-y-3">
            <div className="flex items-start justify-between gap-3 border-b border-[#ece7dc] pb-2.5">
              <div className="min-w-0">
                <div className="font-semibold text-sm break-all">{o.order_number}</div>
                <div className="text-xs opacity-55 mt-0.5">
                  {new Date(o.created_at).toLocaleString("en-IN")}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-bold text-sm whitespace-nowrap">
                  {formatINR(Number(o.total))}
                </div>
                {o.payment_provider && (
                  <div className="text-[11px] uppercase opacity-55 mt-0.5">
                    {o.payment_provider}
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider opacity-50 mb-1.5">
                Items
              </div>
              {renderOrderItems(o.items)}
            </div>

            {Number(o.discount) > 0 && (
              <div className="text-xs rounded-lg bg-[#faf8f3] border border-[#ece7dc] px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="opacity-70">Subtotal: {formatINR(Number(o.subtotal))}</span>
                <span style={{ color: "var(--color-success)" }}>
                  Discount{o.coupon_code ? ` (${o.coupon_code})` : ""}: -{formatINR(Number(o.discount))}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span className={`badge ${paymentBadgeClass(o.payment_status)}`}>
                Payment: {o.payment_status}
              </span>
              <span className={`badge ${reservationBadgeClass(o.reservation_status)}`}>
                Reservation: {o.reservation_status || "NONE"}
              </span>
              {o.reconciliation_status && o.reconciliation_status !== "NONE" && (
                <span className="badge badge-danger">{o.reconciliation_status}</span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 pt-1">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider opacity-55 mb-1">
                  Order status
                </label>
                <select
                  className="field min-h-[44px]"
                  value={o.status}
                  onChange={(e) => updateStatus(o.id, e.target.value)}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              {o.payment_status !== "paid" && o.status !== "cancelled" && (
                <button
                  type="button"
                  className="btn btn-primary w-full min-h-[44px]"
                  onClick={() => markPaid(o.id)}
                >
                  Mark paid
                </button>
              )}
            </div>
          </article>
        ))}
        {orders.length === 0 && (
          <div className="card text-sm opacity-60 text-center py-8">
            No orders found.
          </div>
        )}
      </div>

      {/* Desktop table layout */}
      <div className="card hidden md:block">
        <div className="table-scroll">
          <table className="table min-w-[920px]">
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
                  <td className="whitespace-nowrap">
                    <div className="font-medium">{o.order_number}</div>
                    <div className="text-xs opacity-50 mt-0.5">
                      {new Date(o.created_at).toLocaleString("en-IN")}
                    </div>
                    {o.reconciliation_status && o.reconciliation_status !== "NONE" && (
                      <div className="mt-1">
                        <span className="badge badge-danger">{o.reconciliation_status}</span>
                      </div>
                    )}
                  </td>
                  <td className="min-w-[240px] max-w-[360px]">
                    {renderOrderItems(o.items)}
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="font-medium">{formatINR(Number(o.total))}</div>
                    {Number(o.discount) > 0 && (
                      <div className="text-xs opacity-55 mt-0.5">
                        Sub: {formatINR(Number(o.subtotal))} · Disc: -{formatINR(Number(o.discount))}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${paymentBadgeClass(o.payment_status)}`}>
                      {o.payment_status}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${reservationBadgeClass(o.reservation_status)}`}>
                      {o.reservation_status || "NONE"}
                    </span>
                  </td>
                  <td className="min-w-[148px]">
                    <select
                      className="field min-w-[136px] py-2"
                      value={o.status}
                      onChange={(e) => updateStatus(o.id, e.target.value)}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="whitespace-nowrap">
                    {o.payment_status !== "paid" && o.status !== "cancelled" && (
                      <button
                        type="button"
                        className="btn btn-ghost text-sm"
                        onClick={() => markPaid(o.id)}
                      >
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
      </div>
    </AdminShell>
  );
}
