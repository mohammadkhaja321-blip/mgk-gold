"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  X,
} from "lucide-react";
import { api, formatINR } from "@/lib/api";
import {
  type CustomerOrderSummary,
  type WhatsAppConversation,
  type WhatsAppMessage,
  type WhatsAppTemplate,
  extractTemplateVars,
  formatPhone,
  formatShortTime,
  renderTemplateBody,
} from "./types";

interface Props {
  messagingReady: boolean;
  templates: WhatsAppTemplate[];
  onRefreshStatus: () => void;
}

type ComposerMode = "text" | "template" | "media" | "interactive";

function StatusTick({ status }: { status: WhatsAppMessage["status"] }) {
  if (status === "pending") return <Clock size={12} className="opacity-60" />;
  if (status === "failed") return <AlertCircle size={12} className="text-[#b42318]" />;
  if (status === "sent") return <Check size={13} className="opacity-70" />;
  if (status === "delivered") return <CheckCheck size={13} className="opacity-70" />;
  if (status === "read") return <CheckCheck size={13} className="text-[#2563eb]" />;
  return null;
}

export default function WhatsAppInboxTab({ messagingReady, templates, onRefreshStatus }: Props) {
  const [conversations, setConversations] = useState<WhatsAppConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<WhatsAppConversation | null>(null);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [orders, setOrders] = useState<CustomerOrderSummary[]>([]);
  const [filter, setFilter] = useState<"all" | "open" | "unread" | "closed">("all");
  const [search, setSearch] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Composer state
  const [composerMode, setComposerMode] = useState<ComposerMode>("text");
  const [textDraft, setTextDraft] = useState("");
  const [selectedTplId, setSelectedTplId] = useState<string>("");
  const [tplVars, setTplVars] = useState<string[]>([]);
  const [tplHeaderUrl, setTplHeaderUrl] = useState("");
  const [mediaType, setMediaType] = useState<"image" | "video" | "document" | "audio">("image");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaCaption, setMediaCaption] = useState("");
  const [interactiveBody, setInteractiveBody] = useState("");
  const [interactiveButtons, setInteractiveButtons] = useState<string[]>(["Yes", "Need Help"]);

  // New chat modal
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newPhone, setNewPhone] = useState("");
  const [newName, setNewName] = useState("");
  const [customerMatches, setCustomerMatches] = useState<
    Array<{ id: string; full_name: string | null; phone: string | null; email: string | null }>
  >([]);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const approvedTemplates = templates.filter((t) => t.status === "APPROVED");
  const selectedTemplate = approvedTemplates.find((t) => t.id === selectedTplId) || approvedTemplates[0] || null;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const loadConversations = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ status: filter });
      if (search.trim()) qs.set("search", search.trim());
      const res = await api<{ conversations: WhatsAppConversation[] }>(
        `/api/whatsapp/conversations?${qs.toString()}`
      );
      setConversations(res.conversations || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversations");
    } finally {
      setLoadingList(false);
    }
  }, [filter, search]);

  const loadThread = useCallback(async (id: string, markRead = false) => {
    setLoadingThread(true);
    try {
      const res = await api<{
        conversation: WhatsAppConversation;
        messages: WhatsAppMessage[];
        customerOrders: CustomerOrderSummary[];
      }>(`/api/whatsapp/conversations/${id}/messages`);
      setActiveConv(res.conversation);
      setMessages(res.messages || []);
      setOrders(res.customerOrders || []);
      if (markRead && res.conversation.unread_count > 0) {
        await api(`/api/whatsapp/conversations/${id}/read`, { method: "POST" }).catch(() => undefined);
        setConversations((prev) =>
          prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c))
        );
        onRefreshStatus();
      }
      if (!res.conversation.session_window?.isOpen) {
        setComposerMode("template");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load thread");
    } finally {
      setLoadingThread(false);
    }
  }, [onRefreshStatus]);

  useEffect(() => {
    loadConversations();
    const timer = setInterval(loadConversations, 15_000);
    return () => clearInterval(timer);
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) return;
    loadThread(selectedId, true);
  }, [selectedId, loadThread]);

  useEffect(() => {
    if (selectedTemplate) {
      const vars = extractTemplateVars(selectedTemplate.body_text);
      setTplVars((prev) => vars.map((_, idx) => prev[idx] || ""));
    }
  }, [selectedTemplate?.id, selectedTemplate?.body_text]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const searchCustomers = async (q: string) => {
    setNewName(q);
    try {
      const res = await api<{
        customers: Array<{ id: string; full_name: string | null; phone: string | null; email: string | null }>;
      }>(`/api/whatsapp/customers/search?q=${encodeURIComponent(q)}`);
      setCustomerMatches(res.customers || []);
    } catch {
      setCustomerMatches([]);
    }
  };

  const handleStartChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhone.trim()) return;
    try {
      const res = await api<{ conversation: WhatsAppConversation }>(
        "/api/whatsapp/conversations/start",
        {
          method: "POST",
          body: JSON.stringify({ phone: newPhone.trim(), customerName: newName.trim() || undefined }),
        }
      );
      setNewChatOpen(false);
      setNewPhone("");
      setNewName("");
      await loadConversations();
      setSelectedId(res.conversation.id);
      setComposerMode(res.conversation.session_window?.isOpen ? "text" : "template");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start chat");
    }
  };

  const handleToggleStatus = async () => {
    if (!activeConv) return;
    const nextStatus = activeConv.status === "open" ? "closed" : "open";
    try {
      const res = await api<{ conversation: WhatsAppConversation }>(
        `/api/whatsapp/conversations/${activeConv.id}`,
        { method: "PATCH", body: JSON.stringify({ status: nextStatus }) }
      );
      setActiveConv(res.conversation);
      setConversations((prev) => prev.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
      showToast(nextStatus === "closed" ? "Conversation closed" : "Conversation reopened");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed");
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || sending) return;
    setError(null);
    setSending(true);
    try {
      if (composerMode === "text") {
        if (!textDraft.trim()) return;
        await api("/api/whatsapp/send/text", {
          method: "POST",
          body: JSON.stringify({ conversationId: activeConv.id, text: textDraft.trim() }),
        });
        setTextDraft("");
      } else if (composerMode === "template") {
        if (!selectedTemplate) {
          setError("Sync or create an APPROVED template first.");
          return;
        }
        await api("/api/whatsapp/send/template", {
          method: "POST",
          body: JSON.stringify({
            conversationId: activeConv.id,
            templateName: selectedTemplate.name,
            language: selectedTemplate.language,
            bodyParams: tplVars,
            headerImageUrl: tplHeaderUrl.trim() || undefined,
          }),
        });
        setTplVars((prev) => prev.map(() => ""));
        setTplHeaderUrl("");
      } else if (composerMode === "media") {
        if (!mediaUrl.trim()) {
          setError("Enter a public HTTPS media URL.");
          return;
        }
        await api("/api/whatsapp/send/media", {
          method: "POST",
          body: JSON.stringify({
            conversationId: activeConv.id,
            mediaType,
            mediaUrl: mediaUrl.trim(),
            caption: mediaType === "audio" ? undefined : mediaCaption.trim() || undefined,
          }),
        });
        setMediaUrl("");
        setMediaCaption("");
      } else if (composerMode === "interactive") {
        const cleanBtns = interactiveButtons
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 3)
          .map((title, i) => ({ id: `btn_${i + 1}`, title: title.slice(0, 20) }));
        if (!interactiveBody.trim() || cleanBtns.length === 0) {
          setError("Enter message body and at least one button.");
          return;
        }
        await api("/api/whatsapp/send/interactive", {
          method: "POST",
          body: JSON.stringify({
            type: "button",
            conversationId: activeConv.id,
            bodyText: interactiveBody.trim(),
            buttons: cleanBtns,
          }),
        });
        setInteractiveBody("");
      }
      showToast("Message sent");
      await Promise.all([loadThread(activeConv.id, false), loadConversations()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
      await loadThread(activeConv.id, false).catch(() => undefined);
    } finally {
      setSending(false);
    }
  };

  const sessionOpen = Boolean(activeConv?.session_window?.isOpen);

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3.5 py-2.5 text-sm text-[#b42318] flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-[#abefc6] bg-[#ecfdf3] px-3.5 py-2 text-sm text-[#067647]">
          {toast}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4 min-h-[600px]">
        {/* Conversation list */}
        <section className={`card p-0 overflow-hidden flex flex-col max-h-[72vh] ${selectedId ? "hidden lg:flex" : "flex"}`}>
          <div className="p-3 border-b border-[#ece7dc] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-sm">Chats</div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={loadConversations}
                  className="btn btn-ghost px-2 py-1.5 text-xs"
                  title="Refresh chats"
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewChatOpen(true);
                    searchCustomers("");
                  }}
                  className="btn btn-primary px-2.5 py-1.5 text-xs"
                >
                  <MessageSquarePlus size={14} /> New
                </button>
              </div>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-45" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or phone…"
                className="field pl-8 py-2 text-sm"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto">
              {(["all", "open", "unread", "closed"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold capitalize transition ${
                    filter === tab
                      ? "bg-[#1c222c] text-[#f5f2ea]"
                      : "bg-[#f3f1ec] text-[#516075] hover:bg-[#e7e3d8]"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#f1ede3]">
            {loadingList ? (
              <div className="p-6 text-center text-sm opacity-55">Loading conversations…</div>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <div className="text-sm font-medium opacity-75">No conversations yet</div>
                <p className="text-xs opacity-55">
                  Incoming customer messages arrive here automatically via webhook, or click New to send a template.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === selectedId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full text-left px-3.5 py-3 transition hover:bg-[#faf8f3] ${
                      isActive ? "bg-[#f5efe0]" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">
                          {conv.customer_name || formatPhone(conv.customer_phone)}
                        </div>
                        <div className="text-[11px] opacity-55 truncate">
                          {formatPhone(conv.customer_phone)}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[11px] opacity-50">
                          {formatShortTime(conv.last_message_at)}
                        </span>
                        {conv.unread_count > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold bg-[#16a34a] text-white">
                            {conv.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs opacity-65 truncate">
                        {conv.last_message_preview || "No messages yet"}
                      </span>
                      {conv.session_window?.isOpen && (
                        <span className="badge badge-ok text-[10px] shrink-0">24h</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Thread view */}
        <section className={`card p-0 overflow-hidden flex flex-col max-h-[72vh] ${!selectedId ? "hidden lg:flex" : "flex"}`}>
          {!selectedId || !activeConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[#f5efe0] flex items-center justify-center mb-3 text-[#7f5b1f]">
                <MessageSquarePlus size={22} />
              </div>
              <div className="font-semibold">Select a WhatsApp conversation</div>
              <p className="text-sm opacity-60 mt-1 max-w-sm">
                Reply to customers within the 24-hour window, send approved templates anytime, and view linked MGK orders.
              </p>
            </div>
          ) : (
            <>
              {/* Thread header */}
              <div className="px-4 py-3 border-b border-[#ece7dc] flex items-center justify-between gap-3 bg-[#fcfbf8]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden btn btn-ghost p-2"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate">
                      {activeConv.customer_name || formatPhone(activeConv.customer_phone)}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs opacity-65">
                      <span>{formatPhone(activeConv.customer_phone)}</span>
                      <span
                        className={`badge ${sessionOpen ? "badge-ok" : "badge-warn"}`}
                      >
                        {sessionOpen
                          ? `Window open · ${activeConv.session_window?.remainingLabel}`
                          : "24h window closed · Template only"}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => loadThread(activeConv.id, false)}
                    className="btn btn-ghost px-2 py-1.5 text-xs"
                    title="Refresh thread"
                  >
                    <RefreshCw size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleStatus}
                    className="btn btn-ghost px-2.5 py-1.5 text-xs"
                  >
                    {activeConv.status === "open" ? "Close chat" : "Reopen"}
                  </button>
                </div>
              </div>

              {/* Linked customer orders bar */}
              {orders.length > 0 && (
                <div className="px-4 py-2 border-b border-[#ece7dc] bg-[#faf7ef] flex items-center gap-2 overflow-x-auto text-xs">
                  <ShoppingBag size={13} className="text-[#7f5b1f] shrink-0" />
                  <span className="font-semibold text-[#7f5b1f] shrink-0">Orders:</span>
                  {orders.slice(0, 3).map((ord) => (
                    <span key={ord.id} className="badge badge-muted shrink-0">
                      {ord.order_number || ord.id.slice(0, 8)} · {formatINR(ord.total)} · {ord.status}
                    </span>
                  ))}
                </div>
              )}

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#efeae2]">
                {loadingThread ? (
                  <div className="text-center text-sm opacity-60 py-10">Loading messages…</div>
                ) : messages.length === 0 ? (
                  <div className="text-center text-xs bg-white/80 rounded-xl px-4 py-3 max-w-sm mx-auto text-[#516075]">
                    No messages yet. Send an approved template below to initiate this conversation.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isOutgoing = msg.direction !== "incoming";
                    const content = msg.content || {};
                    const mediaLink = typeof content.url === "string" ? content.url : null;
                    const text =
                      msg.body_text ||
                      (typeof content.text === "string" ? content.text : "") ||
                      (typeof content.caption === "string" ? content.caption : "");
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isOutgoing ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[82%] rounded-2xl px-3.5 py-2 shadow-sm text-sm ${
                            isOutgoing
                              ? "bg-[#d9fdd3] text-[#111b21] rounded-tr-sm"
                              : "bg-white text-[#111b21] rounded-tl-sm"
                          }`}
                        >
                          {msg.msg_type === "template" && (
                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#067647] mb-1">
                              Template · {msg.template_name || String(content.template_name || "")}
                            </div>
                          )}
                          {msg.direction === "echo" && (
                            <div className="text-[10px] font-semibold uppercase tracking-wider opacity-55 mb-0.5">
                              Sent from WA Business App
                            </div>
                          )}
                          {msg.msg_type === "image" && mediaLink && (
                            <img
                              src={mediaLink}
                              alt="WhatsApp image"
                              className="rounded-lg max-h-52 object-cover mb-1.5"
                            />
                          )}
                          {msg.msg_type === "document" && mediaLink && (
                            <a
                              href={mediaLink}
                              target="_blank"
                              rel="noreferrer"
                              className="underline text-[#0b57d0] text-xs block mb-1"
                            >
                              {String(content.filename || "Open document")}
                            </a>
                          )}
                          {text ? (
                            <div className="whitespace-pre-wrap break-words">{text}</div>
                          ) : (
                            <div className="italic opacity-70 text-xs">
                              [{msg.msg_type}]
                            </div>
                          )}
                          {msg.status === "failed" && msg.error_message && (
                            <div className="mt-1.5 rounded-lg bg-[#fef3f2] px-2 py-1 text-[11px] text-[#b42318]">
                              {msg.error_message}
                            </div>
                          )}
                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-55">
                            <span>{formatShortTime(msg.created_at)}</span>
                            {isOutgoing && <StatusTick status={msg.status} />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Composer */}
              <form onSubmit={handleSend} className="border-t border-[#ece7dc] bg-white p-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: "text", label: "Text", icon: Send },
                      { key: "template", label: "Template", icon: FileText },
                      { key: "media", label: "Media", icon: ImageIcon },
                      { key: "interactive", label: "Buttons", icon: Sparkles },
                    ] as const
                  ).map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setComposerMode(key)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        composerMode === key
                          ? "bg-[#1c222c] text-[#f5f2ea]"
                          : "bg-[#f3f1ec] text-[#516075] hover:bg-[#e8e3d7]"
                      }`}
                    >
                      <Icon size={12} /> {label}
                    </button>
                  ))}
                  {!messagingReady && (
                    <span className="ml-auto badge badge-warn text-[11px]">
                      Add Meta API env vars to send
                    </span>
                  )}
                </div>

                {composerMode === "text" && (
                  <div className="space-y-1.5">
                    {!sessionOpen && (
                      <div className="text-xs text-[#b54708] bg-[#fffaeb] rounded-lg px-2.5 py-1.5">
                        The 24h customer reply window is closed. Switch to <strong>Template</strong> to re-open the conversation.
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        value={textDraft}
                        onChange={(e) => setTextDraft(e.target.value)}
                        placeholder={sessionOpen ? "Type a WhatsApp reply…" : "24h window closed — use Template"}
                        className="field text-sm py-2"
                        disabled={!sessionOpen || sending}
                      />
                      <button
                        type="submit"
                        disabled={!sessionOpen || !textDraft.trim() || sending || !messagingReady}
                        className="btn btn-primary px-4 disabled:opacity-50"
                      >
                        <Send size={15} /> {sending ? "…" : "Send"}
                      </button>
                    </div>
                  </div>
                )}

                {composerMode === "template" && (
                  <div className="space-y-2">
                    {approvedTemplates.length === 0 ? (
                      <div className="text-xs text-[#b54708] bg-[#fffaeb] rounded-lg px-3 py-2">
                        No approved templates found. Go to the <strong>Templates</strong> tab to sync from Meta or create and submit one.
                      </div>
                    ) : (
                      <>
                        <select
                          value={selectedTemplate?.id || ""}
                          onChange={(e) => setSelectedTplId(e.target.value)}
                          className="field text-sm py-2"
                        >
                          {approvedTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.language}) — {t.category}
                            </option>
                          ))}
                        </select>
                        {selectedTemplate && extractTemplateVars(selectedTemplate.body_text).length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {extractTemplateVars(selectedTemplate.body_text).map((v, i) => (
                              <input
                                key={v}
                                value={tplVars[i] || ""}
                                onChange={(e) => {
                                  const next = [...tplVars];
                                  next[i] = e.target.value;
                                  setTplVars(next);
                                }}
                                placeholder={`Variable {{${v}}}`}
                                className="field text-xs py-1.5"
                              />
                            ))}
                          </div>
                        )}
                        {selectedTemplate?.components?.some(
                          (c) => c.type === "HEADER" && c.format === "IMAGE"
                        ) && (
                          <input
                            value={tplHeaderUrl}
                            onChange={(e) => setTplHeaderUrl(e.target.value)}
                            placeholder="Header image HTTPS URL"
                            className="field text-xs py-1.5"
                          />
                        )}
                        {selectedTemplate?.body_text && (
                          <div className="rounded-lg bg-[#f8f6f1] border border-[#e4e0d6] px-3 py-2 text-xs text-[#3a4351] whitespace-pre-wrap">
                            {renderTemplateBody(selectedTemplate.body_text, tplVars)}
                          </div>
                        )}
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={!selectedTemplate || sending || !messagingReady}
                            className="btn btn-primary px-4 py-2 text-xs disabled:opacity-50"
                          >
                            <Send size={13} /> {sending ? "Sending…" : "Send template"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {composerMode === "media" && (
                  <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-2">
                    <select
                      value={mediaType}
                      onChange={(e) =>
                        setMediaType(e.target.value as "image" | "video" | "document" | "audio")
                      }
                      className="field text-xs py-2"
                    >
                      <option value="image">Image</option>
                      <option value="video">Video</option>
                      <option value="document">Document</option>
                      <option value="audio">Audio</option>
                    </select>
                    <input
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="Public HTTPS media URL (e.g. Cloudinary URL)"
                      className="field text-xs py-2"
                    />
                    {mediaType !== "audio" && (
                      <input
                        value={mediaCaption}
                        onChange={(e) => setMediaCaption(e.target.value)}
                        placeholder="Optional caption…"
                        className="field text-xs py-2 sm:col-span-2"
                      />
                    )}
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={!sessionOpen || !mediaUrl.trim() || sending || !messagingReady}
                        className="btn btn-primary px-4 py-2 text-xs disabled:opacity-50"
                      >
                        <Send size={13} /> {sending ? "Sending…" : "Send media"}
                      </button>
                    </div>
                  </div>
                )}

                {composerMode === "interactive" && (
                  <div className="space-y-2">
                    <textarea
                      rows={2}
                      value={interactiveBody}
                      onChange={(e) => setInteractiveBody(e.target.value)}
                      placeholder="Message body…"
                      className="field text-xs py-2"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[0, 1, 2].map((i) => (
                        <input
                          key={i}
                          value={interactiveButtons[i] || ""}
                          onChange={(e) => {
                            const next = [...interactiveButtons];
                            next[i] = e.target.value;
                            setInteractiveButtons(next);
                          }}
                          placeholder={`Button ${i + 1} (max 20 chars)`}
                          maxLength={20}
                          className="field text-xs py-1.5"
                        />
                      ))}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={!sessionOpen || !interactiveBody.trim() || sending || !messagingReady}
                        className="btn btn-primary px-4 py-2 text-xs disabled:opacity-50"
                      >
                        <Send size={13} /> {sending ? "Sending…" : "Send buttons"}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            </>
          )}
        </section>
      </div>

      {/* New Chat Modal */}
      {newChatOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="card w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Start WhatsApp Chat</h3>
              <button type="button" onClick={() => setNewChatOpen(false)} className="opacity-60 hover:opacity-100">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleStartChat} className="space-y-3">
              <div>
                <label className="text-xs font-semibold opacity-70 block mb-1">
                  Search MGK customer (optional)
                </label>
                <input
                  value={newName}
                  onChange={(e) => searchCustomers(e.target.value)}
                  placeholder="Type name, phone, or email…"
                  className="field text-sm py-2"
                />
                {customerMatches.length > 0 && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto border border-[#e4e0d6] rounded-lg divide-y divide-[#f1ede3]">
                    {customerMatches.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setNewPhone(c.phone || "");
                          setNewName(c.full_name || "");
                          setCustomerMatches([]);
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-[#faf8f3]"
                      >
                        <div className="font-semibold">{c.full_name || "Customer"}</div>
                        <div className="opacity-60">{c.phone || c.email}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="text-xs font-semibold opacity-70 block mb-1">
                  WhatsApp number *
                </label>
                <input
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="e.g. 9876543210 or 919876543210"
                  required
                  className="field text-sm py-2"
                />
                <p className="text-[11px] opacity-55 mt-1">
                  10-digit Indian numbers automatically get country code 91.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setNewChatOpen(false)} className="btn btn-ghost text-sm">
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary text-sm">
                  Open chat
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
