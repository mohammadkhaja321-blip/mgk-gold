"use client";

import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Search as SearchIcon, Trash2 } from "lucide-react";
import AdminShell from "@/components/AdminShell";
import { api } from "@/lib/api";

type TabKey = "overview" | "synonyms" | "analytics" | "jobs";

type SearchStatus = {
  schemaMissing?: boolean;
  engine: string;
  typesenseConfigured: boolean;
  collection?: string;
  pendingJobs: number;
  failedJobs: number;
};

type SynonymGroup = {
  id: string;
  group_name: string;
  terms: string[];
  languages: string[];
  is_active: boolean;
  notes: string | null;
};

type AnalyticsData = {
  schemaMissing?: boolean;
  totalSearches: number;
  topQueries: Array<{ query: string; count: number; zeroCount: number; clicks: number }>;
  zeroResultQueries: Array<{ query: string; count: number; zeroCount: number }>;
};

type IndexJob = {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  status: string;
  attempt_count: number;
  last_error: string | null;
  created_at: string;
};

export default function SearchAdminPage() {
  const [tab, setTab] = useState<TabKey>("overview");
  const [status, setStatus] = useState<SearchStatus | null>(null);
  const [synonyms, setSynonyms] = useState<SynonymGroup[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [jobs, setJobs] = useState<IndexJob[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [synForm, setSynForm] = useState({
    group_name: "",
    terms: "",
    languages: "en,te,hi,hinglish,tinglish",
    notes: "",
  });

  async function loadAll() {
    setError("");
    const [st, syn, an, jb] = await Promise.all([
      api<SearchStatus>("/api/search/status"),
      api<{ data: SynonymGroup[] }>("/api/search/synonyms").catch(() => ({ data: [] })),
      api<AnalyticsData>("/api/search/analytics").catch(() => null),
      api<{ data: IndexJob[] }>("/api/search/jobs").catch(() => ({ data: [] })),
    ]);
    setStatus(st);
    setSynonyms(syn.data || []);
    setAnalytics(an);
    setJobs(jb.data || []);
  }

  useEffect(() => {
    loadAll().catch((err) => setError(err instanceof Error ? err.message : "Failed to load search module"));
  }, []);

  async function onReindexAll() {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await api<{ mode?: string; processed?: number }>("/api/search/reindex", { method: "POST" });
      setNotice(`Reindex triggered (${res.mode || "ok"}, processed: ${res.processed ?? 0}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reindex failed");
    } finally {
      setBusy(false);
    }
  }

  async function onCreateSynonym(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const terms = synForm.terms.split(",").map((t) => t.trim()).filter(Boolean);
      const languages = synForm.languages.split(",").map((t) => t.trim()).filter(Boolean);
      await api("/api/search/synonyms", {
        method: "POST",
        body: JSON.stringify({
          group_name: synForm.group_name,
          terms,
          languages,
          notes: synForm.notes || null,
        }),
      });
      setNotice("Synonym group saved.");
      setSynForm({ group_name: "", terms: "", languages: "en,te,hi,hinglish,tinglish", notes: "" });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleSynonym(s: SynonymGroup) {
    await api(`/api/search/synonyms/${s.id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: !s.is_active }),
    });
    await loadAll();
  }

  async function deleteSynonym(id: string) {
    await api(`/api/search/synonyms/${id}`, { method: "DELETE" });
    await loadAll();
  }

  return (
    <AdminShell>
      <div className="space-y-5 max-w-[1300px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2" style={{ fontFamily: "var(--font-display)" }}>
              <SearchIcon size={22} /> Search Management
            </h1>
            <p className="text-sm opacity-60">
              Multilingual synonyms (English, Telugu, Hindi, Hinglish, Tinglish), index sync &amp; analytics.
            </p>
          </div>
          <button type="button" className="btn btn-primary text-sm" disabled={busy} onClick={onReindexAll}>
            <RefreshCw size={15} /> Rebuild Full Index
          </button>
        </div>

        {status?.schemaMissing && (
          <div className="card flex items-start gap-3 text-sm" style={{ background: "#fffaeb", borderColor: "#fedf89", color: "#b54708" }}>
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              Run <code className="font-mono text-xs bg-white/80 px-1 rounded">database/migrations/dynamic_categories_and_search.sql</code> in Supabase SQL Editor after reviewing it.
            </div>
          </div>
        )}

        {notice && <div className="card py-2 px-4 text-sm flex items-center gap-2" style={{ background: "#ecfdf3", borderColor: "#abefc6", color: "var(--color-success)" }}><CheckCircle2 size={15} /> {notice}</div>}
        {error && <div className="card py-2 px-4 text-sm" style={{ background: "#fef3f2", borderColor: "#fecdca", color: "var(--color-danger)" }}>{error}</div>}

        <div className="flex flex-nowrap overflow-x-auto gap-1.5 border-b pb-3 sm:flex-wrap" style={{ borderColor: "#e4e0d6" }}>
          {(["overview", "synonyms", "analytics", "jobs"] as TabKey[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl capitalize whitespace-nowrap shrink-0"
              style={{
                background: tab === t ? "#161b24" : "#fff",
                color: tab === t ? "#f3e6c4" : "#434e60",
                border: `1px solid ${tab === t ? "#161b24" : "#e4e0d6"}`,
              }}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === "overview" && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="card">
              <div className="text-[11px] uppercase opacity-55">Active Engine</div>
              <div className="text-lg font-bold mt-1">{status?.typesenseConfigured ? "Typesense" : "PostgreSQL Multilingual"}</div>
            </div>
            <div className="card">
              <div className="text-[11px] uppercase opacity-55">Pending Jobs</div>
              <div className="text-2xl font-bold mt-1">{status?.pendingJobs ?? 0}</div>
            </div>
            <div className="card">
              <div className="text-[11px] uppercase opacity-55">Failed Jobs</div>
              <div className="text-2xl font-bold mt-1">{status?.failedJobs ?? 0}</div>
            </div>
            <div className="card">
              <div className="text-[11px] uppercase opacity-55">Synonym Groups</div>
              <div className="text-2xl font-bold mt-1">{synonyms.length}</div>
            </div>
          </div>
        )}

        {tab === "synonyms" && (
          <div className="space-y-4">
            <form onSubmit={onCreateSynonym} className="card grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2 font-semibold text-sm flex items-center gap-1.5"><Plus size={15} /> Add Global Synonym Group</div>
              <input className="field" required placeholder="Group name (e.g. Jhumka Variants)" value={synForm.group_name} onChange={(e) => setSynForm({ ...synForm, group_name: e.target.value })} />
              <input className="field" placeholder="Languages (comma-separated)" value={synForm.languages} onChange={(e) => setSynForm({ ...synForm, languages: e.target.value })} />
              <input className="field sm:col-span-2" required placeholder="Comma-separated terms (e.g. jhumka, jhumki, జుంకాలు, झुमका)" value={synForm.terms} onChange={(e) => setSynForm({ ...synForm, terms: e.target.value })} />
              <div className="sm:col-span-2">
                <button type="submit" className="btn btn-primary text-sm" disabled={busy}>Save Synonym Group</button>
              </div>
            </form>
            <div className="card table-scroll">
              <table className="table min-w-[680px]">
                <thead><tr><th>Group</th><th>Terms</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {synonyms.map((s) => (
                    <tr key={s.id}>
                      <td className="font-medium text-sm whitespace-nowrap">{s.group_name}</td>
                      <td className="text-xs">{s.terms.join(", ")}</td>
                      <td>
                        <button type="button" className={`badge cursor-pointer ${s.is_active ? "badge-ok" : "badge-muted"}`} onClick={() => toggleSynonym(s)}>
                          {s.is_active ? "Active" : "Disabled"}
                        </button>
                      </td>
                      <td><button type="button" className="btn btn-danger text-xs p-1.5" onClick={() => deleteSynonym(s.id)}><Trash2 size={13} /></button></td>
                    </tr>
                  ))}
                  {synonyms.length === 0 && <tr><td colSpan={4} className="opacity-55 text-sm">No synonym groups configured yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "analytics" && (
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="card table-scroll">
              <div className="font-semibold text-sm mb-3">Popular Search Terms ({analytics?.totalSearches ?? 0} total)</div>
              <table className="table min-w-[360px]">
                <thead><tr><th>Query</th><th>Searches</th><th>Clicks</th></tr></thead>
                <tbody>
                  {(analytics?.topQueries || []).map((q) => (
                    <tr key={q.query}><td>{q.query}</td><td>{q.count}</td><td>{q.clicks}</td></tr>
                  ))}
                  {!analytics?.topQueries?.length && <tr><td colSpan={3} className="opacity-55 text-sm">No search events recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card table-scroll">
              <div className="font-semibold text-sm mb-3">Zero-Result Queries (Add Missing Aliases!)</div>
              <table className="table min-w-[320px]">
                <thead><tr><th>Query</th><th>Count</th></tr></thead>
                <tbody>
                  {(analytics?.zeroResultQueries || []).map((q) => (
                    <tr key={q.query}><td>{q.query}</td><td>{q.zeroCount}</td></tr>
                  ))}
                  {!analytics?.zeroResultQueries?.length && <tr><td colSpan={2} className="opacity-55 text-sm">No zero-result searches yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "jobs" && (
          <div className="card table-scroll">
            <div className="flex items-center justify-between mb-3">
              <div className="font-semibold text-sm">Async Search Outbox Jobs</div>
              <button type="button" className="btn btn-ghost text-xs py-1" onClick={() => api("/api/search/jobs/process", { method: "POST" }).then(() => loadAll())}>
                Process Pending
              </button>
            </div>
            <table className="table min-w-[640px]">
              <thead><tr><th>Entity</th><th>Action</th><th>Status</th><th>Attempts</th><th>Error</th></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="text-xs">{j.entity_type} {j.entity_id ? `(${j.entity_id.slice(0, 8)})` : ""}</td>
                    <td className="text-xs">{j.action}</td>
                    <td><span className={`badge ${j.status === "completed" ? "badge-ok" : j.status === "failed" ? "badge-danger" : "badge-warn"}`}>{j.status}</span></td>
                    <td className="text-xs">{j.attempt_count}</td>
                    <td className="text-xs opacity-70">{j.last_error || "—"}</td>
                  </tr>
                ))}
                {jobs.length === 0 && <tr><td colSpan={5} className="opacity-55 text-sm">No sync jobs queued yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
