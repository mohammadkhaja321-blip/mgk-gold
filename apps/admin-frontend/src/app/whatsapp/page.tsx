"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, FileText, MessageCircle, Settings2 } from "lucide-react";
import AdminShell from "@/components/AdminShell";
import { api } from "@/lib/api";
import WhatsAppInboxTab from "@/components/whatsapp/WhatsAppInboxTab";
import WhatsAppTemplatesTab from "@/components/whatsapp/WhatsAppTemplatesTab";
import WhatsAppSetupTab from "@/components/whatsapp/WhatsAppSetupTab";
import type {
  WhatsAppStatusResponse,
  WhatsAppTemplate,
  WhatsAppWebhookLog,
} from "@/components/whatsapp/types";

type TabKey = "inbox" | "templates" | "setup";

export default function WhatsAppPage() {
  const [tab, setTab] = useState<TabKey>("inbox");
  const [status, setStatus] = useState<WhatsAppStatusResponse | null>(null);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [logs, setLogs] = useState<WhatsAppWebhookLog[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    try {
      const [statusRes, tplRes, logsRes] = await Promise.all([
        api<WhatsAppStatusResponse>("/api/whatsapp/status"),
        api<{ templates: WhatsAppTemplate[] }>("/api/whatsapp/templates"),
        api<{ logs: WhatsAppWebhookLog[] }>("/api/whatsapp/webhooks/logs?limit=30"),
      ]);
      setStatus(statusRes);
      setTemplates(tplRes.templates || []);
      setLogs(logsRes.logs || []);
    } catch {
      // Errors are surfaced inside individual tabs / banner
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const unread = status?.stats?.unreadMessages || 0;

  return (
    <AdminShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1
              className="text-2xl sm:text-3xl font-bold tracking-tight"
              style={{ fontFamily: "var(--font-display)" }}
            >
              WhatsApp Cloud API
            </h1>
            <p className="text-sm opacity-65 mt-0.5">
              Customer chats, templates, interactive messaging, and Meta webhook monitoring.
            </p>
          </div>
          {status && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className={`badge ${status.messagingReady ? "badge-ok" : "badge-warn"}`}>
                Messaging: {status.messagingReady ? "Ready" : "Needs env"}
              </span>
              <span className={`badge ${status.templatesReady ? "badge-ok" : "badge-warn"}`}>
                Templates: {status.stats.approvedTemplates} approved
              </span>
              <span className={`badge ${status.webhookSignatureReady ? "badge-ok" : "badge-warn"}`}>
                Webhook: {status.webhookVerifyReady ? "Ready" : "Needs verify token"}
              </span>
            </div>
          )}
        </div>

        {status?.migrationRequired && (
          <div className="rounded-xl border border-[#fedf89] bg-[#fffaeb] px-4 py-3 text-sm text-[#b54708] flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              <strong>Database migration required:</strong> Run{" "}
              <code>database/migrations/whatsapp_cloud_api.sql</code> in Supabase SQL Editor to enable WhatsApp conversations, messages, templates, and webhook logs.
            </div>
          </div>
        )}

        {/* Navigation tabs */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(
            [
              { key: "inbox", label: `Chats${unread > 0 ? ` (${unread})` : ""}`, icon: MessageCircle },
              { key: "templates", label: `Templates (${templates.length})`, icon: FileText },
              { key: "setup", label: "Setup & Webhooks", icon: Settings2 },
            ] as const
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition whitespace-nowrap ${
                tab === key
                  ? "bg-[#1c222c] text-[#f5f2ea]"
                  : "bg-white border border-[#e4e0d6] text-[#434e60] hover:bg-[#faf8f3]"
              }`}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>

        {loading && !status ? (
          <div className="card py-12 text-center text-sm opacity-60">Loading WhatsApp workspace…</div>
        ) : (
          <>
            {tab === "inbox" && (
              <WhatsAppInboxTab
                messagingReady={Boolean(status?.messagingReady)}
                templates={templates}
                onRefreshStatus={loadAll}
              />
            )}
            {tab === "templates" && (
              <WhatsAppTemplatesTab
                templates={templates}
                templatesReady={Boolean(status?.templatesReady)}
                onReload={loadAll}
              />
            )}
            {tab === "setup" && status && (
              <WhatsAppSetupTab status={status} logs={logs} onRefresh={loadAll} />
            )}
          </>
        )}
      </div>
    </AdminShell>
  );
}
