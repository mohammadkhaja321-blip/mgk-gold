"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { paiseToINR, statusBadgeClass } from "./types";

type OverviewResponse = {
  schema_missing?: boolean;
  range: { from: string; to: string };
  kpis: {
    total_coupons: number;
    active_coupons: number;
    scheduled_coupons: number;
    expired_coupons: number;
    disabled_coupons: number;
    total_issued: number;
    available_assignments: number;
    total_redeemed: number;
    total_discount_paise: number;
    gross_order_paise: number;
    net_revenue_paise: number;
    avg_order_value_paise: number;
    redemption_rate_pct: number;
    unique_customers: number;
  };
  most_popular_coupon: { coupon_id: string; code: string; redemptions: number; discount_paise: number; revenue_paise: number } | null;
  best_campaign: { id: string; name: string; status: string; redemptions: number; discount_paise: number; revenue_paise: number } | null;
  timeseries: { date: string; redemptions: number; discount_paise: number; revenue_paise: number; assignments: number }[];
  campaign_performance: { id: string; name: string; status: string; redemptions: number; discount_paise: number; revenue_paise: number }[];
};

const PRESETS = [
  { key: "today", label: "Today", days: 1 },
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
  { key: "custom", label: "Custom", days: 0 },
] as const;

export default function OverviewTab({ onSchemaMissing }: { onSchemaMissing: (missing: boolean) => void }) {
  const [preset, setPreset] = useState<string>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load(p = preset, f = customFrom, t = customTo) {
    setLoading(true);
    setError("");
    try {
      const now = new Date();
      let fromDate = new Date(now.getTime() - 30 * 86_400_000);
      let toDate = now;
      if (p === "today") {
        fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      } else if (p === "7d") {
        fromDate = new Date(now.getTime() - 7 * 86_400_000);
      } else if (p === "90d") {
        fromDate = new Date(now.getTime() - 90 * 86_400_000);
      } else if (p === "custom" && f && t) {
        fromDate = new Date(f);
        toDate = new Date(`${t}T23:59:59.999Z`);
      }
      const res = await api<OverviewResponse>(
        `/api/coupons/analytics/overview?from=${encodeURIComponent(fromDate.toISOString())}&to=${encodeURIComponent(toDate.toISOString())}`
      );
      setData(res);
      onSchemaMissing(Boolean(res.schema_missing));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load("30d");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const k = data?.kpis;
  const maxRedemptions = Math.max(1, ...(data?.timeseries.map((d) => d.redemptions) || [1]));
  const maxDiscount = Math.max(1, ...(data?.timeseries.map((d) => d.discount_paise) || [1]));
  const maxRevenue = Math.max(1, ...(data?.timeseries.map((d) => d.revenue_paise) || [1]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                setPreset(p.key);
                if (p.key !== "custom") void load(p.key);
              }}
              className={preset === p.key ? "btn btn-primary text-xs py-1.5 px-3" : "btn btn-ghost text-xs py-1.5 px-3"}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="flex items-center gap-2">
            <input type="date" className="field py-1.5 text-xs w-auto" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            <span className="text-xs opacity-60">to</span>
            <input type="date" className="field py-1.5 text-xs w-auto" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            <button type="button" className="btn btn-primary text-xs py-1.5" onClick={() => load("custom", customFrom, customTo)}>
              Apply
            </button>
          </div>
        )}
      </div>

      {error && <div className="card text-sm" style={{ color: "var(--color-danger)", borderColor: "#fecdca" }}>{error}</div>}
      {loading ? (
        <div className="card text-sm opacity-60">Loading promotional analytics…</div>
      ) : k ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: "Total Coupons", value: k.total_coupons },
              { label: "Active", value: k.active_coupons, accent: "#067647" },
              { label: "Scheduled", value: k.scheduled_coupons, accent: "#b54708" },
              { label: "Expired", value: k.expired_coupons, accent: "#b42318" },
              { label: "Disabled", value: k.disabled_coupons },
              { label: "Issued", value: k.total_issued },
              { label: "Redeemed", value: k.total_redeemed, accent: "#c08f2e" },
            ].map((item) => (
              <div key={item.label} className="card p-3.5">
                <div className="text-[11px] uppercase tracking-wider opacity-60">{item.label}</div>
                <div className="text-2xl font-bold mt-1" style={{ color: item.accent || "inherit" }}>{item.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60">Total Discount Granted</div>
              <div className="text-2xl font-bold mt-1" style={{ color: "#b42318" }}>{paiseToINR(k.total_discount_paise)}</div>
              <div className="text-xs opacity-60 mt-1">Gross order value: {paiseToINR(k.gross_order_paise)}</div>
            </div>
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60">Net Payable Revenue (Promo Orders)</div>
              <div className="text-2xl font-bold mt-1" style={{ color: "#067647" }}>{paiseToINR(k.net_revenue_paise)}</div>
              <div className="text-xs opacity-60 mt-1">Associated with coupon orders</div>
            </div>
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60">Avg Order Value (With Coupon)</div>
              <div className="text-2xl font-bold mt-1">{paiseToINR(k.avg_order_value_paise)}</div>
              <div className="text-xs opacity-60 mt-1">{k.unique_customers} unique customer(s)</div>
            </div>
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60">Redemption Rate</div>
              <div className="text-2xl font-bold mt-1" style={{ color: "#a07424" }}>{k.redemption_rate_pct}%</div>
              <div className="text-xs opacity-60 mt-1">{k.available_assignments} unused assignment(s)</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60 mb-1">Most Popular Coupon</div>
              {data?.most_popular_coupon ? (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-lg font-bold font-mono">{data.most_popular_coupon.code}</div>
                    <div className="text-xs opacity-70">{data.most_popular_coupon.redemptions} redemption(s)</div>
                  </div>
                  <div className="text-right text-sm">
                    <div className="font-semibold">{paiseToINR(data.most_popular_coupon.revenue_paise)}</div>
                    <div className="text-xs opacity-60">Discount: {paiseToINR(data.most_popular_coupon.discount_paise)}</div>
                  </div>
                </div>
              ) : (
                <p className="text-sm opacity-60">No coupon redemptions in this period yet.</p>
              )}
            </div>
            <div className="card">
              <div className="text-xs uppercase tracking-wider opacity-60 mb-1">Best Performing Campaign</div>
              {data?.best_campaign ? (
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-lg font-bold">{data.best_campaign.name}</div>
                    <span className={statusBadgeClass(data.best_campaign.status)}>{data.best_campaign.status}</span>
                  </div>
                  <div className="text-right text-sm">
                    <div className="font-semibold">{paiseToINR(data.best_campaign.revenue_paise)}</div>
                    <div className="text-xs opacity-60">{data.best_campaign.redemptions} redemption(s)</div>
                  </div>
                </div>
              ) : (
                <p className="text-sm opacity-60">No campaign data in this period yet.</p>
              )}
            </div>
          </div>

          {/* Time-series charts (real DB records) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="card">
              <div className="text-sm font-semibold mb-3">Redemptions Over Time</div>
              {!data?.timeseries.length ? (
                <p className="text-xs opacity-60">No activity yet.</p>
              ) : (
                <div className="flex items-end gap-1.5 h-32">
                  {data.timeseries.slice(-14).map((d) => (
                    <div key={d.date} className="flex-1 flex flex-col items-center gap-1" title={`${d.date}: ${d.redemptions}`}>
                      <div className="w-full rounded-t" style={{ height: `${Math.max(6, (d.redemptions / maxRedemptions) * 100)}%`, background: "#c08f2e" }} />
                      <span className="text-[9px] opacity-50">{d.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="card">
              <div className="text-sm font-semibold mb-3">Discount Expenditure</div>
              {!data?.timeseries.length ? (
                <p className="text-xs opacity-60">No activity yet.</p>
              ) : (
                <div className="flex items-end gap-1.5 h-32">
                  {data.timeseries.slice(-14).map((d) => (
                    <div key={d.date} className="flex-1 flex flex-col items-center gap-1" title={`${d.date}: ${paiseToINR(d.discount_paise)}`}>
                      <div className="w-full rounded-t" style={{ height: `${Math.max(6, (d.discount_paise / maxDiscount) * 100)}%`, background: "#b42318" }} />
                      <span className="text-[9px] opacity-50">{d.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="card">
              <div className="text-sm font-semibold mb-3">Associated Order Revenue</div>
              {!data?.timeseries.length ? (
                <p className="text-xs opacity-60">No activity yet.</p>
              ) : (
                <div className="flex items-end gap-1.5 h-32">
                  {data.timeseries.slice(-14).map((d) => (
                    <div key={d.date} className="flex-1 flex flex-col items-center gap-1" title={`${d.date}: ${paiseToINR(d.revenue_paise)}`}>
                      <div className="w-full rounded-t" style={{ height: `${Math.max(6, (d.revenue_paise / maxRevenue) * 100)}%`, background: "#067647" }} />
                      <span className="text-[9px] opacity-50">{d.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Campaign Performance Table */}
          <div className="card overflow-x-auto">
            <h3 className="font-semibold text-sm mb-3">Campaign Performance</h3>
            {!data?.campaign_performance.length ? (
              <p className="text-sm opacity-60">No campaigns created yet.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Status</th>
                    <th>Redemptions</th>
                    <th>Discount Spent</th>
                    <th>Net Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.campaign_performance.map((c) => (
                    <tr key={c.id}>
                      <td className="font-medium">{c.name}</td>
                      <td><span className={statusBadgeClass(c.status)}>{c.status}</span></td>
                      <td>{c.redemptions}</td>
                      <td>{paiseToINR(c.discount_paise)}</td>
                      <td className="font-semibold">{paiseToINR(c.revenue_paise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
