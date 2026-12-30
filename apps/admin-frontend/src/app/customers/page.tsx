"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type StorageOverview = {
  database_bytes: number | null;
  database_pretty: string | null;
  plan_limit_bytes: number;
  plan_limit_pretty: string;
  tables?: Array<{
    table?: string;
    total_pretty?: string;
    total_bytes?: number;
    estimated_rows?: number;
  }>;
  source?: string;
  warning?: string;
};

type CustomerRow = {
  id: string;
  email: string | null;
  full_name: string | null;
  role: string;
  phone?: string | null;
  created_at?: string;
  approx_bytes: number;
  approx_pretty: string;
  orders_count?: number;
  addresses_count?: number;
  reviews_count?: number;
};

type Bucket = {
  key: string;
  label: string;
  rows: number;
  bytes: number;
  pretty?: string;
  deletable?: boolean;
  clearable_fields?: string[];
  warning?: string;
  note?: string;
};

type CustomerDetail = {
  profile: {
    id: string;
    email: string | null;
    full_name: string | null;
    role: string;
    phone: string | null;
    avatar_url: string | null;
  };
  breakdown: {
    total_bytes: number;
    total_pretty?: string;
    buckets: Bucket[];
  };
  warning?: string;
};

const PURGE_OPTIONS: Array<{ key: string; label: string; hint: string }> = [
  { key: "addresses", label: "Addresses", hint: "Saved shipping / billing addresses" },
  { key: "cart", label: "Cart", hint: "Cart + cart line items" },
  { key: "wishlist", label: "Wishlist", hint: "Wishlist + items" },
  { key: "orders", label: "Orders history", hint: "Orders + order items (permanent)" },
  { key: "reviews", label: "Reviews", hint: "Product reviews by this user" },
  {
    key: "inventory_log",
    label: "Inventory log attribution",
    hint: "Keeps log rows, clears who did the change",
  },
];

const PROFILE_FIELDS = [
  { key: "full_name", label: "Full name" },
  { key: "phone", label: "Phone" },
  { key: "avatar_url", label: "Avatar URL" },
  { key: "email", label: "Profile email copy" },
] as const;

function pct(used: number, limit: number) {
  if (!limit) return 0;
  return Math.min(100, Math.round((used / limit) * 1000) / 10);
}

export default function CustomersPage() {
  const router = useRouter();
  const [storage, setStorage] = useState<StorageOverview | null>(null);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedDelete, setSelectedDelete] = useState<string[]>([]);
  const [clearFields, setClearFields] = useState<string[]>([]);
  const [deleteAccount, setDeleteAccount] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadList(q = search) {
    const [stor, list] = await Promise.all([
      api<StorageOverview>("/api/customers/storage"),
      api<{ data: CustomerRow[]; warning?: string }>(
        `/api/customers?search=${encodeURIComponent(q)}`
      ),
    ]);
    setStorage(stor);
    setCustomers(list.data);
    if (list.warning || stor.warning) {
      setInfo(list.warning || stor.warning || "");
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    loadList()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function openUser(id: string) {
    setSelectedId(id);
    setDetail(null);
    setSelectedDelete([]);
    setClearFields([]);
    setDeleteAccount(false);
    setConfirmText("");
    setError("");
    setDetailLoading(true);
    try {
      const data = await api<CustomerDetail>(`/api/customers/${id}`);
      setDetail(data);
      if (data.warning) setInfo(data.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user");
    } finally {
      setDetailLoading(false);
    }
  }

  function toggleDelete(key: string) {
    setSelectedDelete((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  function toggleField(key: string) {
    setClearFields((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  function selectHeavyData() {
    setSelectedDelete(["addresses", "cart", "wishlist", "orders", "reviews"]);
    setDeleteAccount(false);
  }

  function selectEverythingExceptAccount() {
    setSelectedDelete(PURGE_OPTIONS.map((o) => o.key));
    setClearFields(PROFILE_FIELDS.map((f) => f.key));
    setDeleteAccount(false);
  }

  async function runPurge() {
    if (!selectedId) return;
    if (deleteAccount && confirmText !== "DELETE") {
      setError('Type DELETE in the confirm box to remove the entire account.');
      return;
    }
    if (!deleteAccount && selectedDelete.length === 0 && clearFields.length === 0) {
      setError("Select at least one data type or profile field.");
      return;
    }

    const summary = [
      ...selectedDelete,
      ...(clearFields.length ? [`clear:${clearFields.join(",")}`] : []),
      ...(deleteAccount ? ["ENTIRE ACCOUNT"] : []),
    ].join(", ");

    if (
      !confirm(
        `Apply purge for this user?\n\n${summary}\n\nThis cannot be undone.`
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await api<{ ok: boolean; actions: string[] }>(
        `/api/customers/${selectedId}/purge`,
        {
          method: "POST",
          body: JSON.stringify({
            delete: selectedDelete,
            clearProfileFields: clearFields,
            deleteAccount,
            confirm: confirmText || undefined,
          }),
        }
      );
      setInfo(`Done: ${result.actions.join(" · ")}`);
      if (deleteAccount) {
        setSelectedId(null);
        setDetail(null);
      } else {
        await openUser(selectedId);
      }
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Purge failed");
    } finally {
      setBusy(false);
    }
  }

  const usedPct = useMemo(() => {
    if (!storage?.database_bytes || !storage.plan_limit_bytes) return null;
    return pct(storage.database_bytes, storage.plan_limit_bytes);
  }, [storage]);

  const remainingPretty = useMemo(() => {
    if (storage?.database_bytes == null) return null;
    const left = Math.max(0, storage.plan_limit_bytes - storage.database_bytes);
    const mb = left / (1024 * 1024);
    return `${mb.toFixed(1)} MB est. free (of ${storage.plan_limit_pretty} soft limit)`;
  }, [storage]);

  return (
    <AdminShell>
      <div className="mb-6">
        <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
          Customers & storage
        </h1>
        <p className="text-sm opacity-60">
          See how much each user occupies, wipe selective data, or delete accounts.
        </p>
      </div>

      {error && <p className="badge badge-danger mb-4">{error}</p>}
      {info && <p className="badge badge-muted mb-4">{info}</p>}

      <div className="card mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="font-semibold">Database storage</h2>
            <p className="text-xs opacity-60 mt-0.5">
              {storage?.database_pretty
                ? `Using ${storage.database_pretty}`
                : "Exact size needs SQL helpers (see SETUP.md)"}
              {remainingPretty ? ` · ${remainingPretty}` : ""}
            </p>
          </div>
          <button
            className="btn btn-ghost"
            onClick={() =>
              loadList().catch((e) => setError(e.message))
            }
          >
            Refresh
          </button>
        </div>

        {usedPct != null && (
          <div className="mb-4">
            <div className="h-2 rounded-full bg-black/10 overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${usedPct}%`,
                  background: usedPct > 85 ? "#b91c1c" : "#d4a84b",
                }}
              />
            </div>
            <p className="text-xs opacity-60 mt-1">{usedPct}% of soft {storage?.plan_limit_pretty} limit</p>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Table</th>
                <th>Size / rows</th>
              </tr>
            </thead>
            <tbody>
              {(storage?.tables || []).slice(0, 12).map((t) => (
                <tr key={t.table}>
                  <td>{t.table}</td>
                  <td>
                    {t.total_pretty ||
                      `${t.estimated_rows ?? 0} rows (estimate)`}
                  </td>
                </tr>
              ))}
              {!storage?.tables?.length && !loading && (
                <tr>
                  <td colSpan={2} className="opacity-50">
                    No table stats yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="card">
          <div className="flex flex-wrap gap-2 mb-4">
            <input
              className="field flex-1 min-w-[180px]"
              placeholder="Search name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  loadList().catch((err) => setError(err.message));
                }
              }}
            />
            <button
              className="btn btn-ghost"
              onClick={() => loadList().catch((err) => setError(err.message))}
            >
              Search
            </button>
          </div>

          <div className="table-scroll">
          <table className="table min-w-[540px]">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Approx size</th>
                <th>Orders</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr
                  key={c.id}
                  style={{
                    background:
                      selectedId === c.id ? "rgba(212,168,75,0.08)" : undefined,
                  }}
                >
                  <td>
                    <div className="font-medium">{c.full_name || "—"}</div>
                    <div className="text-xs opacity-60">{c.email || c.id.slice(0, 8)}</div>
                  </td>
                  <td>
                    <span className="badge badge-muted">{c.role}</span>
                  </td>
                  <td className="whitespace-nowrap">{c.approx_pretty}</td>
                  <td>{c.orders_count ?? "—"}</td>
                  <td className="whitespace-nowrap">
                    <button className="btn btn-ghost" onClick={() => openUser(c.id)}>
                      Manage
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && customers.length === 0 && (
                <tr>
                  <td colSpan={5} className="opacity-50">
                    No customers found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </div>

        <div className="card">
          {!selectedId && (
            <p className="text-sm opacity-60">
              Select a user to see their storage breakdown and choose what to delete.
            </p>
          )}

          {detailLoading && <p className="opacity-60 text-sm">Loading user…</p>}

          {detail && !detailLoading && (
            <div className="space-y-4">
              <div>
                <h2 className="font-semibold text-lg" style={{ fontFamily: "var(--font-display)" }}>
                  {detail.profile.full_name || "Unnamed user"}
                </h2>
                <p className="text-sm opacity-60">{detail.profile.email}</p>
                <p className="text-xs mt-1">
                  Role: <span className="badge badge-muted">{detail.profile.role}</span>
                  {" · "}
                  Occupying ~{detail.breakdown.total_pretty || "—"}
                </p>
              </div>

              <div>
                <h3 className="text-sm font-semibold mb-2">What they occupy</h3>
                <ul className="space-y-2 text-sm">
                  {detail.breakdown.buckets.map((b) => (
                    <li
                      key={b.key}
                      className="flex items-start justify-between gap-2 border-b border-black/5 pb-2"
                    >
                      <div>
                        <div className="font-medium">{b.label}</div>
                        <div className="text-xs opacity-60">
                          {b.rows} row(s)
                          {b.warning ? ` · ${b.warning}` : ""}
                          {b.note ? ` · ${b.note}` : ""}
                        </div>
                      </div>
                      <div className="text-xs font-medium whitespace-nowrap">
                        {b.pretty || `${b.bytes} B`}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="flex flex-wrap gap-2 mb-2">
                  <button type="button" className="btn btn-ghost" onClick={selectHeavyData}>
                    Select heavy data
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={selectEverythingExceptAccount}
                  >
                    Select all data
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setSelectedDelete([]);
                      setClearFields([]);
                      setDeleteAccount(false);
                      setConfirmText("");
                    }}
                  >
                    Clear selection
                  </button>
                </div>

                <h3 className="text-sm font-semibold mb-2">Delete data types</h3>
                <div className="space-y-2">
                  {PURGE_OPTIONS.map((opt) => (
                    <label key={opt.key} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedDelete.includes(opt.key)}
                        onChange={() => toggleDelete(opt.key)}
                        disabled={deleteAccount}
                      />
                      <span>
                        <span className="font-medium">{opt.label}</span>
                        <span className="block text-xs opacity-60">{opt.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold mb-2">Clear profile fields (keep account)</h3>
                <div className="grid grid-cols-2 gap-2">
                  {PROFILE_FIELDS.map((f) => (
                    <label key={f.key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={clearFields.includes(f.key)}
                        onChange={() => toggleField(f.key)}
                        disabled={deleteAccount}
                      />
                      {f.label}
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 space-y-2">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={deleteAccount}
                    onChange={(e) => {
                      setDeleteAccount(e.target.checked);
                      if (e.target.checked) {
                        setSelectedDelete(PURGE_OPTIONS.map((o) => o.key));
                        setClearFields([]);
                      }
                    }}
                  />
                  <span>
                    <span className="font-semibold text-red-800">Delete entire account</span>
                    <span className="block text-xs text-red-700/80">
                      Removes auth user + profile and all related customer data.
                    </span>
                  </span>
                </label>
                {deleteAccount && (
                  <div>
                    <label className="text-xs font-medium text-red-800">
                      Type DELETE to confirm
                    </label>
                    <input
                      className="field mt-1"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder="DELETE"
                    />
                  </div>
                )}
              </div>

              <button
                className="btn btn-danger w-full"
                disabled={busy}
                onClick={runPurge}
              >
                {busy ? "Working…" : deleteAccount ? "Delete account permanently" : "Apply selected purge"}
              </button>
            </div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
