"use client";

import { useState } from "react";
import { AlertCircle, Plus, RefreshCw, Send, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import {
  type WhatsAppTemplate,
  type WhatsAppTemplateComponent,
  extractTemplateVars,
} from "./types";

interface Props {
  templates: WhatsAppTemplate[];
  templatesReady: boolean;
  onReload: () => Promise<void>;
}

const STATUS_BADGE: Record<string, string> = {
  APPROVED: "badge-ok",
  PENDING: "badge-warn",
  IN_APPEAL: "badge-warn",
  DRAFT: "badge-muted",
  REJECTED: "badge-danger",
  PAUSED: "badge-warn",
  DISABLED: "badge-danger",
};

export default function WhatsAppTemplatesTab({ templates, templatesReady, onReload }: Props) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Create form
  const [name, setName] = useState("");
  const [category, setCategory] = useState<"UTILITY" | "MARKETING" | "AUTHENTICATION">("UTILITY");
  const [language, setLanguage] = useState("en_US");
  const [headerText, setHeaderText] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [footerText, setFooterText] = useState("MGK Gold Covering");
  const [quickReplies, setQuickReplies] = useState("");
  const [submitNow, setSubmitNow] = useState(false);
  const [saving, setSaving] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const filtered = templates.filter((t) =>
    statusFilter === "ALL" ? true : t.status === statusFilter
  );

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await api<{ synced: number; created: number; updated: number }>(
        "/api/whatsapp/templates/sync",
        { method: "POST" }
      );
      showToast(`Synced ${res.synced} templates from Meta (${res.created} new, ${res.updated} updated).`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const components: WhatsAppTemplateComponent[] = [];
      if (headerText.trim() && category !== "AUTHENTICATION") {
        components.push({ type: "HEADER", format: "TEXT", text: headerText.trim() });
      }
      components.push({ type: "BODY", text: bodyText.trim() });
      if (footerText.trim() && category !== "AUTHENTICATION") {
        components.push({ type: "FOOTER", text: footerText.trim() });
      }
      const replyList = quickReplies
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3);
      if (replyList.length > 0 && category !== "AUTHENTICATION") {
        components.push({
          type: "BUTTONS",
          buttons: replyList.map((text) => ({ type: "QUICK_REPLY", text })),
        });
      }

      const res = await api<{ submitted: boolean; submitError?: string }>(
        "/api/whatsapp/templates",
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            language,
            category,
            components,
            submitNow,
          }),
        }
      );

      setCreateOpen(false);
      setName("");
      setHeaderText("");
      setBodyText("");
      setQuickReplies("");
      if (res.submitError) {
        showToast("Draft saved locally.");
        setError(`Saved as draft, but Meta submission failed: ${res.submitError}`);
      } else {
        showToast(res.submitted ? "Template submitted to Meta for approval!" : "Draft template saved.");
      }
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create template");
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitDraft = async (tpl: WhatsAppTemplate) => {
    setError(null);
    try {
      await api(`/api/whatsapp/templates/${tpl.id}/submit`, { method: "POST" });
      showToast(`Submitted '${tpl.name}' to Meta for approval.`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    }
  };

  const handleDelete = async (tpl: WhatsAppTemplate) => {
    if (!confirm(`Delete template '${tpl.name}' (${tpl.language})?`)) return;
    setError(null);
    try {
      const res = await api<{ metaWarning?: string }>(`/api/whatsapp/templates/${tpl.id}`, {
        method: "DELETE",
      });
      if (res.metaWarning) setError(res.metaWarning);
      else showToast(`Deleted '${tpl.name}'.`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const varsPreview = extractTemplateVars(bodyText);

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3.5 py-2.5 text-sm text-[#b42318] flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)}><X size={15} /></button>
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-[#abefc6] bg-[#ecfdf3] px-3.5 py-2 text-sm text-[#067647]">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {["ALL", "APPROVED", "PENDING", "DRAFT", "REJECTED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                statusFilter === st
                  ? "bg-[#1c222c] text-[#f5f2ea]"
                  : "bg-white border border-[#e4e0d6] text-[#516075]"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing || !templatesReady}
            className="btn btn-ghost text-sm disabled:opacity-50"
          >
            <RefreshCw size={15} className={syncing ? "animate-spin" : ""} />
            {syncing ? "Syncing…" : "Sync from Meta"}
          </button>
          <button type="button" onClick={() => setCreateOpen(true)} className="btn btn-primary text-sm">
            <Plus size={15} /> Create Template
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card text-center py-10 space-y-2">
          <div className="font-semibold">No templates found</div>
          <p className="text-sm opacity-60 max-w-md mx-auto">
            Create a draft template here or click <strong>Sync from Meta</strong> to pull your approved WhatsApp Business templates.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tpl) => (
            <article key={tpl.id} className="card flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm truncate" title={tpl.name}>
                      {tpl.name}
                    </h3>
                    <div className="text-[11px] opacity-60 mt-0.5">
                      {tpl.category} · {tpl.language}
                      {tpl.variable_count > 0 ? ` · ${tpl.variable_count} var(s)` : ""}
                    </div>
                  </div>
                  <span className={`badge ${STATUS_BADGE[tpl.status] || "badge-muted"}`}>
                    {tpl.status}
                  </span>
                </div>

                <div className="rounded-xl bg-[#efeae2] p-3 text-xs text-[#111b21] space-y-1">
                  {tpl.header_text && <div className="font-bold">{tpl.header_text}</div>}
                  <div className="whitespace-pre-wrap break-words">
                    {tpl.body_text || "(No body text)"}
                  </div>
                  {tpl.footer_text && <div className="text-[11px] opacity-60 pt-1">{tpl.footer_text}</div>}
                </div>

                {tpl.rejection_reason && (
                  <div className="rounded-lg bg-[#fef3f2] px-2.5 py-1.5 text-[11px] text-[#b42318]">
                    Rejected: {tpl.rejection_reason}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#f1ede3]">
                {tpl.status === "DRAFT" ? (
                  <button
                    type="button"
                    onClick={() => handleSubmitDraft(tpl)}
                    disabled={!templatesReady}
                    className="btn btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    <Send size={13} /> Submit to Meta
                  </button>
                ) : (
                  <span className="text-[11px] opacity-55">
                    {tpl.meta_template_id ? `ID: ${tpl.meta_template_id.slice(-8)}` : "Local"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(tpl)}
                  className="btn btn-danger px-2.5 py-1.5 text-xs"
                  title="Delete template"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Create Template Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 overflow-y-auto">
          <div className="card w-full max-w-2xl space-y-4 my-8">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg">Create Message Template</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="opacity-60 hover:opacity-100">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-[1.2fr_0.8fr] gap-4">
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold opacity-70 block mb-1">Template name *</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))}
                    placeholder="e.g. order_shipped_update"
                    required
                    className="field text-sm py-2"
                  />
                  <p className="text-[11px] opacity-55 mt-0.5">Lowercase letters, numbers & underscores only.</p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold opacity-70 block mb-1">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as "UTILITY" | "MARKETING" | "AUTHENTICATION")}
                      className="field text-sm py-2"
                    >
                      <option value="UTILITY">UTILITY</option>
                      <option value="MARKETING">MARKETING</option>
                      <option value="AUTHENTICATION">AUTHENTICATION</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold opacity-70 block mb-1">Language</label>
                    <select value={language} onChange={(e) => setLanguage(e.target.value)} className="field text-sm py-2">
                      <option value="en_US">English (US)</option>
                      <option value="en">English</option>
                      <option value="te">Telugu</option>
                      <option value="hi">Hindi</option>
                    </select>
                  </div>
                </div>

                {category !== "AUTHENTICATION" && (
                  <div>
                    <label className="text-xs font-semibold opacity-70 block mb-1">Header text (optional)</label>
                    <input
                      value={headerText}
                      onChange={(e) => setHeaderText(e.target.value)}
                      maxLength={60}
                      placeholder="Order Update"
                      className="field text-sm py-2"
                    />
                  </div>
                )}

                <div>
                  <label className="text-xs font-semibold opacity-70 block mb-1">Body text *</label>
                  <textarea
                    rows={4}
                    required
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                    placeholder="Hello {{1}}, your MGK Gold order {{2}} has been shipped!"
                    className="field text-sm py-2"
                  />
                  {varsPreview.length > 0 && (
                    <p className="text-[11px] text-[#067647] mt-0.5">
                      Detected variables: {varsPreview.map((v) => `{{${v}}}`).join(", ")}
                    </p>
                  )}
                </div>

                {category !== "AUTHENTICATION" && (
                  <>
                    <div>
                      <label className="text-xs font-semibold opacity-70 block mb-1">Footer (optional)</label>
                      <input
                        value={footerText}
                        onChange={(e) => setFooterText(e.target.value)}
                        maxLength={60}
                        className="field text-sm py-2"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold opacity-70 block mb-1">
                        Quick-reply buttons (optional, comma-separated, max 3)
                      </label>
                      <input
                        value={quickReplies}
                        onChange={(e) => setQuickReplies(e.target.value)}
                        placeholder="Track Order, Contact Support"
                        className="field text-sm py-2"
                      />
                    </div>
                  </>
                )}

                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={submitNow}
                    onChange={(e) => setSubmitNow(e.target.checked)}
                    disabled={!templatesReady}
                  />
                  <span>Submit immediately to Meta for review after saving</span>
                </label>
              </div>

              {/* Live WhatsApp preview */}
              <div className="rounded-2xl bg-[#efeae2] p-4 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
                    WhatsApp Preview
                  </div>
                  <div className="bg-white rounded-xl p-3 shadow-sm text-sm space-y-1.5">
                    {headerText && <div className="font-bold">{headerText}</div>}
                    <div className="whitespace-pre-wrap break-words text-[13px]">
                      {bodyText || "Your message body will appear here…"}
                    </div>
                    {footerText && category !== "AUTHENTICATION" && (
                      <div className="text-[11px] opacity-55">{footerText}</div>
                    )}
                    {quickReplies.trim() && (
                      <div className="pt-2 border-t border-[#eee] flex flex-col gap-1">
                        {quickReplies
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .slice(0, 3)
                          .map((label, idx) => (
                            <div
                              key={idx}
                              className="text-center text-xs font-semibold text-[#0b57d0] py-1 rounded bg-[#f5f8ff]"
                            >
                              {label}
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-4">
                  <button type="button" onClick={() => setCreateOpen(false)} className="btn btn-ghost text-sm">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="btn btn-primary text-sm disabled:opacity-50">
                    {saving ? "Saving…" : submitNow ? "Create & Submit" : "Save Draft"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
