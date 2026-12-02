"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Bot,
  User,
  Send,
  PauseCircle,
  PlayCircle,
  UserCheck,
  Tag,
  Package,
  RefreshCw,
} from "lucide-react";

interface ConversationSummaryItem {
  id: string;
  status: string;
  activeAgentKey?: string | null;
  lastMessagePreview?: string | null;
  unreadCount: number;
  updatedAt: string;
  customer: {
    id: string;
    firstName?: string | null;
    psid: string;
    isOptedOut: boolean;
    preferences: Array<{ key: string; value: string }>;
  };
  page?: { name: string };
  tags: Array<{ tag: string }>;
}

interface ConversationDetail {
  id: string;
  status: string;
  activeAgentKey?: string | null;
  internalNotes?: string | null;
  customer: {
    id: string;
    firstName?: string | null;
    psid: string;
    isOptedOut: boolean;
    preferences: Array<{ key: string; value: string }>;
  };
  messages: Array<{
    id: string;
    direction: string;
    senderType: string;
    text?: string | null;
    agentKey?: string | null;
    createdAt: string;
    payloadJson?: {
      productCards?: Array<{
        title: string;
        subtitle: string;
        imageUrl?: string;
        buttons?: Array<{ title: string; url?: string }>;
      }>;
    } | null;
  }>;
  tags: Array<{ tag: string }>;
  recommendations: Array<{
    id: string;
    product: { id: string; name: string; price: string | number; brand: string };
  }>;
}

export function LiveInbox({ filter = "ALL" }: { filter?: "ALL" | "AI" | "HUMAN" }) {
  const [conversations, setConversations] = useState<ConversationSummaryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [replyText, setReplyText] = useState("");
  const [notes, setNotes] = useState("");
  const [newTag, setNewTag] = useState("");
  const [sseConnected, setSseConnected] = useState(false);

  const loadConversations = useCallback(async () => {
    const res = await fetch(`/api/admin/conversations?filter=${filter}`);
    if (res.ok) {
      const data = (await res.json()) as { conversations: ConversationSummaryItem[] };
      setConversations(data.conversations ?? []);
      if (!selectedId && data.conversations?.length > 0) {
        setSelectedId(data.conversations[0]!.id);
      }
    }
  }, [filter, selectedId]);

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/admin/conversations/${id}`);
    if (res.ok) {
      const data = (await res.json()) as { conversation: ConversationDetail };
      setDetail(data.conversation);
      setNotes(data.conversation.internalNotes ?? "");
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // Real-Time Server-Sent Events (SSE) subscription
  useEffect(() => {
    const es = new EventSource("/api/admin/stream");
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = () => {
      void loadConversations();
      if (selectedId) void loadDetail(selectedId);
    };
    return () => es.close();
  }, [loadConversations, loadDetail, selectedId]);

  async function sendHumanReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    await fetch(`/api/admin/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SEND_HUMAN_REPLY", text: replyText }),
    });
    setReplyText("");
    await loadDetail(selectedId);
    await loadConversations();
  }

  async function setStatus(status: string) {
    if (!selectedId) return;
    await fetch(`/api/admin/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SET_STATUS", status }),
    });
    await loadDetail(selectedId);
    await loadConversations();
  }

  async function saveNotes() {
    if (!selectedId) return;
    await fetch(`/api/admin/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "UPDATE_NOTES", internalNotes: notes }),
    });
  }

  async function addTag() {
    if (!selectedId || !newTag.trim()) return;
    await fetch(`/api/admin/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ADD_TAG", tag: newTag }),
    });
    setNewTag("");
    await loadDetail(selectedId);
  }

  return (
    <div className="grid h-[680px] grid-cols-12 gap-4">
      {/* Left: Conversation List */}
      <div className="col-span-3 flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white">Live Inbox</span>
            <span
              className={`h-2 w-2 rounded-full ${sseConnected ? "bg-emerald-400" : "bg-amber-400"}`}
              title={sseConnected ? "SSE Real-Time Connected" : "Reconnecting..."}
            />
          </div>
          <button
            onClick={() => void loadConversations()}
            className="text-slate-400 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 divide-y divide-slate-800 overflow-y-auto">
          {conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              ยังไม่มีการสนทนา ลองส่งข้อความผ่านแท็บ Messenger Simulator ได้เลยครับ
            </div>
          ) : (
            conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`w-full px-4 py-3 text-left transition ${
                  selectedId === c.id ? "bg-sky-500/15" : "hover:bg-slate-800/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="truncate text-sm font-semibold text-white">
                    {c.customer.firstName || c.customer.psid}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      c.status === "AI_ACTIVE"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : c.status === "HUMAN_REQUESTED"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {c.status}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-slate-400">
                  {c.lastMessagePreview || "—"}
                </p>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Center: Chat History */}
      <div className="col-span-6 flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        {detail ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
              <div>
                <div className="text-sm font-bold text-white">
                  {detail.customer.firstName || detail.customer.psid}
                </div>
                <div className="text-[11px] text-slate-400">
                  Status: {detail.status} • Agent: {detail.activeAgentKey || "router"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {detail.status === "AI_ACTIVE" ? (
                  <button
                    onClick={() => void setStatus("AI_PAUSED")}
                    className="flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                  >
                    <PauseCircle className="h-3.5 w-3.5" /> หยุด AI
                  </button>
                ) : (
                  <button
                    onClick={() => void setStatus("AI_ACTIVE")}
                    className="flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
                  >
                    <PlayCircle className="h-3.5 w-3.5" /> เปิด AI
                  </button>
                )}
                <button
                  onClick={() => void setStatus("HUMAN_ACTIVE")}
                  className="flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                >
                  <UserCheck className="h-3.5 w-3.5" /> รับช่วงดูแล
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {detail.messages.map((m) => {
                const isCustomer = m.direction === "INBOUND";
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isCustomer ? "items-start" : "items-end"}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        isCustomer
                          ? "bg-slate-800 text-slate-100"
                          : m.senderType === "AI"
                            ? "bg-sky-600/25 text-sky-100 border border-sky-500/30"
                            : "bg-emerald-600/30 text-emerald-50 border border-emerald-500/30"
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold opacity-70">
                        {isCustomer ? (
                          <User className="h-3 w-3" />
                        ) : (
                          <Bot className="h-3 w-3" />
                        )}
                        {m.senderType} {m.agentKey ? `(${m.agentKey})` : ""}
                      </div>
                      {m.text}
                    </div>
                    {m.payloadJson?.productCards && m.payloadJson.productCards.length > 0 && (
                      <div className="mt-2 grid max-w-[82%] grid-cols-2 gap-2">
                        {m.payloadJson.productCards.map((card, i) => (
                          <div
                            key={i}
                            className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-[11px]"
                          >
                            <div className="font-semibold text-white line-clamp-2">{card.title}</div>
                            <div className="mt-0.5 text-emerald-400">{card.subtitle}</div>
                            {card.buttons?.[0]?.url && (
                              <a
                                href={card.buttons[0].url}
                                target="_blank"
                                rel="noreferrer"
                                className="mt-2 block rounded bg-sky-600 px-2 py-1 text-center font-semibold text-white"
                              >
                                {card.buttons[0].title}
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={sendHumanReply}
              className="flex items-center gap-2 border-t border-slate-800 p-3"
            >
              <input
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="พิมพ์ข้อความตอบลูกค้าในฐานะเจ้าหน้าที่ (จะหยุด AI อัตโนมัติ)..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                <Send className="h-3.5 w-3.5" /> ส่ง
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
            เลือกการสนทนาจากด้านซ้ายเพื่อดูประวัติแชท
          </div>
        )}
      </div>

      {/* Right: Customer Context, Budget, Recommended Products, Notes & Tags */}
      <div className="col-span-3 flex flex-col gap-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs">
        <h3 className="font-bold text-white">ข้อมูลลูกค้าและบริบท</h3>
        {detail ? (
          <>
            <div className="rounded-lg bg-slate-950 p-3 space-y-1">
              <div className="text-slate-400">PSID: {detail.customer.psid}</div>
              <div className="text-slate-400">
                Opt-out:{" "}
                <span className={detail.customer.isOptedOut ? "text-rose-400" : "text-emerald-400"}>
                  {detail.customer.isOptedOut ? "ยกเลิกข้อความแล้ว" : "ปกติ"}
                </span>
              </div>
              {detail.customer.preferences.map((p) => (
                <div key={p.key} className="flex justify-between text-sky-300">
                  <span>{p.key}:</span>
                  <span className="font-semibold">{p.value}</span>
                </div>
              ))}
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-1 font-semibold text-slate-300">
                <Tag className="h-3.5 w-3.5" /> Tags
              </div>
              <div className="flex flex-wrap gap-1 mb-2">
                {detail.tags.map((t) => (
                  <span
                    key={t.tag}
                    className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] text-sky-300"
                  >
                    #{t.tag}
                  </span>
                ))}
              </div>
              <div className="flex gap-1">
                <input
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  placeholder="เพิ่ม Tag..."
                  className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                />
                <button
                  onClick={() => void addTag()}
                  className="rounded bg-slate-800 px-2 py-1 text-xs hover:bg-slate-700"
                >
                  เพิ่ม
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1 font-semibold text-slate-300">Internal Notes</div>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => void saveNotes()}
                placeholder="บันทึกภายในสำหรับเจ้าหน้าที่..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-1 font-semibold text-slate-300">
                <Package className="h-3.5 w-3.5" /> สินค้าที่เคยแนะนำ
              </div>
              <div className="space-y-1.5">
                {detail.recommendations.length === 0 ? (
                  <div className="text-slate-500">ยังไม่มีรายการแนะนำ</div>
                ) : (
                  detail.recommendations.map((rec) => (
                    <div key={rec.id} className="rounded-lg bg-slate-950 p-2">
                      <div className="font-medium text-white line-clamp-1">{rec.product.name}</div>
                      <div className="text-emerald-400">
                        ฿{Number(rec.product.price).toLocaleString("th-TH")}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="text-slate-500">ยังไม่ได้เลือกการสนทนา</div>
        )}
      </div>
    </div>
  );
}
