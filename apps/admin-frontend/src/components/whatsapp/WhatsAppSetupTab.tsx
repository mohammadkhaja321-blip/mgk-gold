"use client";

import { useState } from "react";
import { CheckCircle2, Copy, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import {
  type WhatsAppStatusResponse,
  type WhatsAppWebhookLog,
  formatShortTime,
} from "./types";

interface Props {
  status: WhatsAppStatusResponse;
  logs: WhatsAppWebhookLog[];
  onRefresh: () => Promise<void>;
}

function StatusRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[#f1ede3] last:border-b-0">
      <div className="flex items-center gap-2.5 min-w-0">
        {ok ? (
          <CheckCircle2 size={17} className="text-[#067647] shrink-0" />
        ) : (
          <XCircle size={17} className="text-[#b54708] shrink-0" />
        )}
        <div className="min-w-0">
          <div className="text-sm font-semibold">{label}</div>
          <div className="text-xs opacity-60 truncate">{detail}</div>
        </div>
      </div>
      <span className={`badge ${ok ? "badge-ok" : "badge-warn"}`}>
        {ok ? "Configured" : "Missing"}
      </span>
    </div>
  );
}

export default function WhatsAppSetupTab({ status, logs, onRefresh }: Props) {
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const callbackUrl =
    status.webhookCallbackUrl ||
    "https://<your-admin-backend-domain>/api/webhooks/whatsapp";

  const copyCallback = async () => {
    await navigator.clipboard.writeText(callbackUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const syncAccount = async () => {
    setSyncing(true);
    setMsg(null);
    try {
      await api("/api/whatsapp/account/sync", { method: "POST" });
      await onRefresh();
      setMsg("Account metadata synced from Meta.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Account sync failed");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <ShieldCheck size={18} className="text-[#7f5b1f]" /> Connection Status
              </h2>
              <p className="text-xs opacity-60">
                All credentials live strictly in backend env variables — never exposed to the browser.
              </p>
            </div>
            <button
              type="button"
              onClick={syncAccount}
              disabled={syncing || !status.messagingReady}
              className="btn btn-ghost px-3 py-1.5 text-xs disabled:opacity-50"
            >
              <RefreshCw size={13} className={syncing ? "animate-spin" : ""} /> Sync
            </button>
          </div>

          {msg && (
            <div className="rounded-lg bg-[#f8f6f1] border border-[#e4e0d6] px-3 py-2 text-xs">
              {msg}
            </div>
          )}

          <div>
            <StatusRow
              ok={status.phoneNumberIdSet}
              label="WHATSAPP_PHONE_NUMBER_ID"
              detail={status.phoneNumberIdMasked || "From Meta App Dashboard → WhatsApp → API Setup"}
            />
            <StatusRow
              ok={status.wabaIdSet}
              label="WHATSAPP_WABA_ID"
              detail={status.wabaIdMasked || "WhatsApp Business Account ID (for templates)"}
            />
            <StatusRow
              ok={status.accessTokenSet}
              label="WHATSAPP_ACCESS_TOKEN"
              detail="Use a permanent System User token for production"
            />
            <StatusRow
              ok={status.verifyTokenSet}
              label="WHATSAPP_VERIFY_TOKEN"
              detail="Custom secret string matched during Meta webhook verification"
            />
            <StatusRow
              ok={status.appSecretSet}
              label="WHATSAPP_APP_SECRET"
              detail="Verifies X-Hub-Signature-256 on every incoming webhook"
            />
          </div>

          {status.account && (
            <div className="rounded-xl bg-[#faf7ef] border border-[#e4e0d6] p-3 text-xs space-y-1">
              <div className="font-semibold text-[#7f5b1f]">Synced Business Number</div>
              <div>Number: {status.account.display_phone_number || "Not synced yet"}</div>
              <div>Verified name: {status.account.verified_name || "—"}</div>
              <div>
                Quality rating: <strong>{status.account.quality_rating || "Unknown"}</strong> · Tier:{" "}
                <strong>{status.account.messaging_limit_tier || "—"}</strong>
              </div>
              <div>Graph API version: {status.apiVersion}</div>
            </div>
          )}
        </section>

        <section className="card space-y-3">
          <h2 className="font-bold text-base">Meta Webhook Configuration</h2>
          <p className="text-xs opacity-65">
            In <strong>Meta App Dashboard → WhatsApp → Configuration</strong>, configure this callback URL and subscribe to{" "}
            <code>messages</code>, <code>message_template_status_update</code>,{" "}
            <code>message_template_quality_update</code>, and <code>account_update</code>.
          </p>

          <div className="rounded-xl border border-[#d9d3c6] bg-[#f8f6f1] p-3 flex items-center justify-between gap-2">
            <code className="text-xs break-all">{callbackUrl}</code>
            <button type="button" onClick={copyCallback} className="btn btn-ghost px-2.5 py-1.5 text-xs shrink-0">
              <Copy size={13} /> {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <ol className="text-xs space-y-1.5 list-decimal list-inside opacity-80">
            <li>Run <code>database/migrations/whatsapp_cloud_api.sql</code> in Supabase SQL Editor.</li>
            <li>Add the 5 environment variables above to <code>apps/admin-backend/.env</code> (and Render in prod).</li>
            <li>Expose your local backend via Dev Tunnel / ngrok when testing live Meta webhooks locally.</li>
            <li>Paste the callback URL + your <code>WHATSAPP_VERIFY_TOKEN</code> into Meta Webhook settings and click Verify &amp; Save.</li>
            <li>Sync or create approved templates under the <strong>Templates</strong> tab before sending outbound messages.</li>
          </ol>
        </section>
      </div>

      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-base">Recent Webhook Events</h2>
          <button type="button" onClick={onRefresh} className="btn btn-ghost px-2.5 py-1.5 text-xs">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        {logs.length === 0 ? (
          <p className="text-xs opacity-60">No webhook events received yet.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Signature</th>
                  <th>WAMID</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="text-xs whitespace-nowrap">{formatShortTime(log.received_at)}</td>
                    <td className="text-xs font-mono">{log.event_type}</td>
                    <td>
                      <span
                        className={`badge ${
                          log.processing_status === "processed"
                            ? "badge-ok"
                            : log.processing_status === "failed"
                              ? "badge-danger"
                              : "badge-muted"
                        }`}
                      >
                        {log.processing_status}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${log.signature_valid ? "badge-ok" : "badge-warn"}`}>
                        {log.signature_valid ? "Valid" : "Unverified"}
                      </span>
                    </td>
                    <td className="text-xs font-mono opacity-70">
                      {log.wamid ? `${log.wamid.slice(0, 14)}…` : "—"}
                    </td>
                    <td className="text-xs text-[#b42318]">{log.error_message || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
