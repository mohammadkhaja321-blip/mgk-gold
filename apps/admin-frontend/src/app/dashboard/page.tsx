"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, formatINR, getToken } from "@/lib/api";
import { AlertTriangle, Package, ShoppingBag, Wallet } from "lucide-react";

type Dashboard = {
  stats: {
    totalProducts: number;
    totalOrders: number;
    pendingOrders: number;
    revenue: number;
    lowStockCount: number;
    outOfStockCount?: number;
    activeReservationsCount?: number;
  };
  lowStock: Array<{
    id: string;
    name: string;
    sku: string;
    stock_quantity: number;
    reserved_stock?: number;
    available_stock?: number;
    low_stock_threshold: number;
  }>;
  recentOrders: Array<{
    id: string;
    order_number: string;
    status: string;
    payment_status: string;
    total: number;
    created_at: string;
  }>;
};

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    api<Dashboard>("/api/dashboard")
      .then(setData)
      .catch((err) => setError(err.message));
  }, [router]);

  return (
    <AdminShell>
      <h1 className="text-2xl font-bold mb-1" style={{ fontFamily: "var(--font-display)" }}>
        Dashboard
      </h1>
      <p className="text-sm opacity-60 mb-6">Store overview from the shared database.</p>

      {error && <p className="badge badge-danger mb-4">{error}</p>}

      {data && (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 mb-6">
            {[
              { label: "Products", value: data.stats.totalProducts, icon: Package },
              { label: "Orders", value: data.stats.totalOrders, icon: ShoppingBag },
              { label: "Pending", value: data.stats.pendingOrders, icon: AlertTriangle },
              { label: "Paid revenue", value: formatINR(data.stats.revenue), icon: Wallet },
            ].map((item) => (
              <div key={item.label} className="card">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs uppercase tracking-wide opacity-50">{item.label}</span>
                  <item.icon size={18} className="opacity-40" />
                </div>
                <div className="text-2xl font-bold">{item.value}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="font-semibold">
                  Low stock ({data.stats.lowStockCount})
                </h2>
                <div className="flex gap-2">
                  {(data.stats.outOfStockCount ?? 0) > 0 && (
                    <span className="badge badge-danger">
                      {data.stats.outOfStockCount} out
                    </span>
                  )}
                  {(data.stats.activeReservationsCount ?? 0) > 0 && (
                    <span className="badge badge-warn">
                      {data.stats.activeReservationsCount} reserved
                    </span>
                  )}
                </div>
              </div>
              <div className="table-scroll">
                <table className="table min-w-[420px]">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th>Available</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lowStock.slice(0, 8).map((p) => {
                      const avail = p.available_stock ?? p.stock_quantity;
                      const reserved = p.reserved_stock ?? 0;
                      return (
                        <tr key={p.id}>
                          <td>{p.name}</td>
                          <td className="whitespace-nowrap">{p.sku}</td>
                          <td className="whitespace-nowrap">
                            <span className={`badge ${avail <= 0 ? "badge-danger" : "badge-warn"}`}>
                              {avail}
                            </span>
                            {reserved > 0 && (
                              <span className="text-xs opacity-50 ml-1">({reserved} rsv)</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {data.lowStock.length === 0 && (
                      <tr>
                        <td colSpan={3} className="opacity-50">All stock healthy</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2 className="font-semibold mb-3">Recent orders</h2>
              <div className="table-scroll">
                <table className="table min-w-[420px]">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Status</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="whitespace-nowrap">{o.order_number}</td>
                        <td>
                          <span className="badge badge-muted">{o.status}</span>
                        </td>
                        <td className="whitespace-nowrap">{formatINR(Number(o.total))}</td>
                      </tr>
                    ))}
                    {data.recentOrders.length === 0 && (
                      <tr>
                        <td colSpan={3} className="opacity-50">No orders yet</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </AdminShell>
  );
}
