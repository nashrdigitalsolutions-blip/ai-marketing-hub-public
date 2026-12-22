"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertOctagon,
  ArrowLeft,
  Bot,
  Check,
  CheckCheck,
  Clock,
  Hand,
  Info,
  Loader2,
  MessageSquareWarning,
  PanelRight,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ClientApiError } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import {
  ChannelLabel,
  ConfidenceChip,
  ConversationStatusBadge,
  CustomerAvatar,
  displayName,
  durationLeft,
  FlagList,
  formatTime,
  IntentBadge,
  REPLY_LIMITS,
  type ConversationDetail,
  type DetailMessage,
} from "./inbox-shared";

export interface TeamMember {
  id: string;
  name: string;
}

interface SendResponse {
  ok: boolean;
  status: string;
  error?: string;
  conversation: ConversationDetail;
}

interface Suggestion {
  reply: string;
  intent: string;
  confidence: number;
  flags: string[];
  reasoning: string;
  escalationReason: string | null;
  simulated: boolean;
}

function errorText(err: unknown) {
  return err instanceof ClientApiError || err instanceof Error ? err.message : "Something went wrong";
}

export function ConversationThread({
  conversation: c,
  timeZone,
  team,
  canReply,
  onChange,
  onBack,
  onShowProfile,
}: {
  conversation: ConversationDetail;
  timeZone: string;
  team: TeamMember[];
  canReply: boolean;
  onChange: (c: ConversationDetail) => void;
  onBack: () => void;
  onShowProfile: () => void;
}) {
  const [text, setText] = useState("");
  const [fromDraftId, setFromDraftId] = useState<string | undefined>();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const name = displayName(c.customer);
  const limit = REPLY_LIMITS[c.channel] ?? 2000;
  const humanWindow = c.window.human;
  const aiWindow = c.window.ai;
  const isComment = c.channel.endsWith("COMMENT");

  // Reset the composer when switching conversations.
  useEffect(() => {
    setText("");
    setFromDraftId(undefined);
    setSuggestion(null);
    lastCount.current = 0;
  }, [c.id]);

  // Keep the newest message in view when messages arrive.
  useEffect(() => {
    if (c.messages.length !== lastCount.current) {
      lastCount.current = c.messages.length;
      scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    }
  }, [c.messages.length]);

  async function run<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(key);
    try {
      return await fn();
    } catch (err) {
      toast.error(errorText(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  const patch = (body: Record<string, unknown>, done?: string) =>
    run("patch", async () => {
      const r = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/inbox/conversations/${c.id}`, { method: "PATCH", body });
      onChange(r.conversation);
      if (done) toast.success(done);
    });

  const handleSend = (r: SendResponse | undefined, ok: string) => {
    if (!r) return;
    onChange(r.conversation);
    if (r.ok) toast.success(ok);
    else toast.error(r.error ?? "The reply could not be sent");
    return r.ok;
  };

  async function send() {
    const body = { text: text.trim(), ...(fromDraftId ? { fromDraftId } : {}) };
    const r = await run("send", () => apiFetch<SendResponse>(`/api/v1/inbox/conversations/${c.id}/reply`, { method: "POST", body }));
    if (handleSend(r, isComment ? "Reply posted" : "Reply sent")) {
      setText("");
      setFromDraftId(undefined);
      setSuggestion(null);
    }
  }

  async function suggest() {
    const r = await run("suggest", () => apiFetch<{ suggestion: Suggestion }>(`/api/v1/inbox/conversations/${c.id}/suggest`, { method: "POST" }));
    if (!r) return;
    setSuggestion(r.suggestion);
    setText(r.suggestion.reply);
    setFromDraftId(undefined);
  }

  const windowNote = (() => {
    if (isComment) return { tone: "info" as const, text: "Public comment — your reply is visible to everyone. Never ask for personal details here." };
    if (!humanWindow.open) return { tone: "danger" as const, text: "Meta's messaging window has closed. You can reply once the customer writes again." };
    if (humanWindow.kind === "human_agent")
      return { tone: "warning" as const, text: `24-hour window closed: the AI can't reply. A team member can still answer (Human Agent tag, ${humanWindow.closesAt ? durationLeft(humanWindow.closesAt) : ""}).` };
    if (aiWindow.closesAt) return { tone: "info" as const, text: `24-hour messaging window: ${durationLeft(aiWindow.closesAt)}.` };
    return null;
  })();

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-3 sm:px-4">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft />
        </Button>
        <CustomerAvatar name={name} size="sm" />
        <div className="min-w-0 flex-1 basis-[12rem]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-slate-900">{name}</h2>
            {c.customer.username && c.customer.name ? <span className="truncate text-xs text-muted-foreground">@{c.customer.username}</span> : null}
          </div>
          <div className="flex min-w-0 items-center gap-x-2 truncate text-xs text-muted-foreground">
            <ChannelLabel channel={c.channel} />
            <span aria-hidden>·</span>
            <span className="truncate">{c.account.name}</span>
            {c.isMock ? <SimulatedBadge label="Simulated" className="shrink-0" /> : null}
            {c.subject ? (
              <>
                <span aria-hidden>·</span>
                <span className="truncate">{c.subject}</span>
              </>
            ) : null}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ConversationStatusBadge status={c.status} />
          {canReply ? (
            <div role="group" aria-label="Who answers this conversation" className="inline-flex rounded-lg border bg-slate-50 p-0.5 text-xs font-medium">
              {(["AI", "HUMAN"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={c.mode === m}
                  disabled={busy !== null}
                  onClick={() => c.mode !== m && patch({ mode: m }, m === "AI" ? "The AI agent will answer new messages" : "Switched to Human mode — the AI will stay quiet")}
                  className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors", c.mode === m ? "bg-white text-slate-900 shadow-sm" : "text-muted-foreground hover:text-slate-900")}
                >
                  {m === "AI" ? <Bot className="h-3.5 w-3.5" /> : <Hand className="h-3.5 w-3.5" />}
                  {m === "AI" ? "AI" : "Human"}
                </button>
              ))}
            </div>
          ) : null}
          <Button variant="outline" size="icon" className="2xl:hidden" onClick={onShowProfile} aria-label="Customer profile">
            <PanelRight />
          </Button>
        </div>
      </div>

      {/* Toolbar */}
      {canReply ? (
        <div className="flex flex-wrap items-center gap-2 border-b bg-slate-50/60 px-3 py-2 sm:px-4">
          <NativeSelect
            aria-label="Assign to"
            value={c.assignedTo?.id ?? ""}
            onChange={(e) => patch({ assignedToId: e.target.value || null }, "Assignment updated")}
            className="h-8 w-44 text-xs"
            disabled={busy !== null}
          >
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
          <div className="ml-auto flex flex-wrap gap-2">
            {c.status !== "ESCALATED" && c.status !== "RESOLVED" ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => patch({ status: "ESCALATED" }, "Escalated to the team")}>
                <ShieldAlert /> Escalate
              </Button>
            ) : null}
            {c.status === "RESOLVED" ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => patch({ status: "OPEN" }, "Conversation reopened")}>
                <RotateCcw /> Reopen
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => patch({ status: "RESOLVED" }, "Marked as resolved")}>
                <CheckCheck /> Resolve
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {c.escalationReason && c.status === "ESCALATED" ? (
        <div className="flex items-start gap-2 border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-800">
          <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>Needs a human:</strong> {c.escalationReason}. The AI will not reply until you switch back to AI mode.
          </span>
        </div>
      ) : null}

      {/* Messages */}
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/40 px-3 py-4 sm:px-5" aria-live="polite">
        {c.messages.map((m) => (
          <MessageItem
            key={m.id}
            m={m}
            timeZone={timeZone}
            canReply={canReply}
            busy={busy}
            run={run}
            onChange={onChange}
            onUse={(draft) => {
              setText(draft.content);
              setFromDraftId(draft.id);
              setSuggestion(null);
            }}
          />
        ))}
      </div>

      {/* Composer */}
      {canReply ? (
        <div className="border-t bg-white px-3 py-3 sm:px-4">
          {windowNote ? (
            <p
              className={cn(
                "mb-2 flex items-start gap-1.5 text-xs",
                windowNote.tone === "danger" ? "text-red-700" : windowNote.tone === "warning" ? "text-amber-700" : "text-muted-foreground",
              )}
            >
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {windowNote.text}
            </p>
          ) : null}
          {suggestion ? (
            <div className="mb-2 rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2 text-xs text-violet-900">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-3.5 w-3.5" /> <strong>AI suggestion</strong>
                <IntentBadge intent={suggestion.intent} />
                <ConfidenceChip value={suggestion.confidence} />
                {suggestion.simulated ? <SimulatedBadge label="Simulated AI" /> : null}
              </div>
              {suggestion.escalationReason ? <p className="mt-1 text-red-700">This needs a human: {suggestion.escalationReason}. Review carefully before sending.</p> : null}
              {suggestion.reasoning ? <p className="mt-1 text-violet-800/80">{suggestion.reasoning}</p> : null}
              <FlagList flags={suggestion.flags} />
            </div>
          ) : null}
          {fromDraftId ? (
            <p className="mb-2 flex items-center gap-1.5 text-xs text-violet-800">
              <Bot className="h-3.5 w-3.5" /> Editing the AI&apos;s draft — sending it replaces the draft.
              <button type="button" className="underline" onClick={() => (setFromDraftId(undefined), setText(""))}>
                Clear
              </button>
            </p>
          ) : null}
          <label htmlFor="reply" className="sr-only">
            Reply
          </label>
          <Textarea
            id="reply"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && text.trim() && humanWindow.open) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={humanWindow.open ? (isComment ? "Write a public reply…" : `Reply to ${name}…`) : "Replies are closed for this conversation"}
            disabled={!humanWindow.open || busy === "send"}
            rows={3}
            className="resize-none"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={suggest} disabled={busy !== null || !humanWindow.open}>
              {busy === "suggest" ? <Loader2 className="animate-spin" /> : <Sparkles />} Suggest reply
            </Button>
            <span className={cn("text-xs tabular-nums", text.length > limit ? "text-red-600" : "text-muted-foreground")}>
              {text.length} / {limit}
            </span>
            {c.mode === "AI" ? <span className="hidden text-xs text-muted-foreground md:inline">AI mode stays on after you reply.</span> : null}
            <Button size="sm" className="ml-auto" onClick={send} disabled={!text.trim() || text.length > limit || busy !== null || !humanWindow.open}>
              {busy === "send" ? <Loader2 className="animate-spin" /> : <Send />} {isComment ? "Post reply" : "Send"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="border-t bg-white px-4 py-3 text-xs text-muted-foreground">You have read-only access to the inbox.</p>
      )}
    </div>
  );
}

function MessageItem({
  m,
  timeZone,
  canReply,
  busy,
  run,
  onChange,
  onUse,
}: {
  m: DetailMessage;
  timeZone: string;
  canReply: boolean;
  busy: string | null;
  run: <T>(key: string, fn: () => Promise<T>) => Promise<T | undefined>;
  onChange: (c: ConversationDetail) => void;
  onUse: (m: DetailMessage) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const inbound = m.direction === "INBOUND";
  const isAi = m.senderType === "AI";

  async function approve() {
    const body = editing && draft.trim() !== m.content ? { text: draft.trim() } : {};
    const r = await run(`approve:${m.id}`, () => apiFetch<SendResponse>(`/api/v1/inbox/messages/${m.id}/approve`, { method: "POST", body }));
    if (!r) return;
    onChange(r.conversation);
    if (r.ok) {
      toast.success("Approved and sent");
      setEditing(false);
    } else toast.error(r.error ?? "The reply could not be sent");
  }

  async function reject() {
    const r = await run(`reject:${m.id}`, () => apiFetch<{ conversation: ConversationDetail }>(`/api/v1/inbox/messages/${m.id}/reject`, { method: "POST", body: {} }));
    if (r) {
      onChange(r.conversation);
      toast.success(m.status === "DRAFT" ? "Suggestion discarded" : "Draft rejected — nothing was sent");
    }
  }

  async function retry() {
    const r = await run(`retry:${m.id}`, () => apiFetch<SendResponse>(`/api/v1/inbox/messages/${m.id}/retry`, { method: "POST" }));
    if (!r) return;
    onChange(r.conversation);
    if (r.ok) toast.success("Sent");
    else toast.error(r.error ?? "Still failing");
  }

  if (inbound) {
    return (
      <div className="flex max-w-[85%] flex-col items-start gap-1 sm:max-w-[75%]">
        <div className="whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border bg-white px-3.5 py-2 text-sm text-slate-800 shadow-sm">{m.content}</div>
        <div className="flex flex-wrap items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
          <span>{formatTime(m.createdAt, timeZone)}</span>
          <IntentBadge intent={m.intent} />
          {m.sentiment === "negative" ? <Badge variant="danger">Negative</Badge> : null}
          {m.aiReasoning ? (
            <span title={m.aiReasoning} className="inline-flex cursor-help items-center gap-0.5">
              <Info className="h-3 w-3" /> <span className="sr-only">AI notes: </span>
              <span className="hidden max-w-[22rem] truncate sm:inline">{m.aiReasoning}</span>
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // AI drafts waiting for a person.
  if (m.status === "PENDING_APPROVAL" || m.status === "DRAFT") {
    const pending = m.status === "PENDING_APPROVAL";
    return (
      <div className="ml-auto w-full max-w-[92%] sm:max-w-[78%]">
        <div className={cn("rounded-xl border px-3.5 py-3 shadow-sm", pending ? "border-amber-300 bg-amber-50/70" : "border-dashed border-violet-300 bg-violet-50/50")}>
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs font-medium">
            {pending ? <MessageSquareWarning className="h-3.5 w-3.5 text-amber-700" /> : <Bot className="h-3.5 w-3.5 text-violet-700" />}
            <span className={pending ? "text-amber-900" : "text-violet-900"}>{pending ? "AI reply waiting for approval" : "AI suggestion (not sent)"}</span>
            <IntentBadge intent={m.intent} />
            <ConfidenceChip value={m.aiConfidence} />
            {m.aiSimulated ? <SimulatedBadge label="Simulated AI" /> : null}
            {m.approval?.riskLevel === "HIGH" ? <Badge variant="danger">High risk</Badge> : null}
          </div>
          {editing ? (
            <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} aria-label="Edit the AI reply" className="bg-white" />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{m.content}</p>
          )}
          {m.aiReasoning ? (
            <p className="mt-2 text-xs text-slate-600">
              <span className="font-medium">Why: </span>
              {m.aiReasoning}
            </p>
          ) : null}
          <FlagList flags={m.aiFlags} />
          {canReply ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {pending ? (
                <>
                  <Button size="sm" onClick={approve} disabled={busy !== null || (editing && !draft.trim())}>
                    {busy === `approve:${m.id}` ? <Loader2 className="animate-spin" /> : <Check />} {editing ? "Save & send" : "Approve & send"}
                  </Button>
                  {!editing ? (
                    <Button size="sm" variant="outline" onClick={() => (setDraft(m.content), setEditing(true))} disabled={busy !== null}>
                      <Pencil /> Edit
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy !== null}>
                      Cancel
                    </Button>
                  )}
                </>
              ) : (
                <Button size="sm" variant="outline" onClick={() => onUse(m)} disabled={busy !== null}>
                  <Pencil /> Use in reply
                </Button>
              )}
              <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50 hover:text-red-800" onClick={reject} disabled={busy !== null}>
                <X /> {pending ? "Reject" : "Discard"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const failed = m.status === "FAILED";
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1 sm:max-w-[75%]">
      <div
        className={cn(
          "whitespace-pre-wrap break-words rounded-2xl rounded-tr-md px-3.5 py-2 text-sm shadow-sm",
          failed ? "border border-red-200 bg-red-50 text-red-900" : isAi ? "bg-violet-600 text-white" : "bg-primary text-primary-foreground",
        )}
      >
        {m.content}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5 pr-1 text-[11px] text-muted-foreground">
        {isAi ? (
          <span className="inline-flex items-center gap-0.5 font-medium text-violet-700">
            <Bot className="h-3 w-3" /> AI{m.sentBy ? ` · approved by ${m.sentBy}` : ""}
          </span>
        ) : (
          <span>{m.sentBy ?? "Team"}</span>
        )}
        {isAi ? <ConfidenceChip value={m.aiConfidence} /> : null}
        {m.aiSimulated ? <SimulatedBadge label="Simulated AI" /> : null}
        <span>{formatTime(m.sentAt ?? m.createdAt, timeZone)}</span>
        {m.status === "SENT" ? <CheckCheck className="h-3.5 w-3.5 text-emerald-600" aria-label="Sent" /> : null}
      </div>
      {failed ? (
        <div className="flex max-w-full flex-wrap items-center justify-end gap-2 text-xs text-red-700">
          <span className="break-words">{m.sendError ?? "Not sent"}</span>
          {canReply ? (
            <Button size="sm" variant="outline" onClick={retry} disabled={busy !== null}>
              {busy === `retry:${m.id}` ? <Loader2 className="animate-spin" /> : <RefreshCw />} Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
