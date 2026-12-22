"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Bot, FlaskConical, Inbox as InboxIcon, Loader2, MessageSquareWarning, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { INBOX_CHANNEL_LABELS, INBOX_CHANNELS, type InboxView } from "@aimh/shared";
import { ConversationThread, type TeamMember } from "@/components/inbox/conversation-thread";
import { CustomerPanel } from "@/components/inbox/customer-panel";
import {
  ChannelLabel,
  CustomerAvatar,
  displayName,
  IntentBadge,
  timeAgo,
  type ConversationDetail,
  type ConversationListItem,
} from "@/components/inbox/inbox-shared";
import { SimulateDialog, type SimAccount } from "@/components/inbox/simulate-dialog";
import { PageHeader } from "@/components/page-header";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/sheet";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type Counts = Record<InboxView, number>;

const VIEWS: { id: InboxView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs_reply", label: "Needs reply" },
  { id: "pending", label: "Approvals" },
  { id: "escalated", label: "Escalated" },
  { id: "mine", label: "Mine" },
  { id: "resolved", label: "Resolved" },
];

const POLL_MS = 10_000;

interface Props {
  initial: { conversations: ConversationListItem[]; nextCursor: string | null; counts: Counts };
  initialView: InboxView;
  initialSelected: ConversationDetail | null;
  brandId: string | null;
  accountId: string | null;
  timeZone: string;
  team: TeamMember[];
  simAccounts: SimAccount[];
  metaMode: "mock" | "live";
  can: { reply: boolean; configure: boolean };
}

export function InboxClient(props: Props) {
  const { brandId, accountId, timeZone, team, can } = props;
  const [view, setView] = useState<InboxView>(props.initialView);
  const [channel, setChannel] = useState("");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [items, setItems] = useState(props.initial.conversations);
  const [counts, setCounts] = useState<Counts>(props.initial.counts);
  const [nextCursor, setNextCursor] = useState(props.initial.nextCursor);
  const [selected, setSelected] = useState<ConversationDetail | null>(props.initialSelected);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const selectedId = selected?.id ?? null;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const firstLoad = useRef(true);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const listUrl = useCallback(
    (cursor?: string) => {
      const sp = new URLSearchParams({ view });
      if (channel) sp.set("channel", channel);
      if (debounced) sp.set("q", debounced);
      if (brandId) sp.set("brandId", brandId);
      if (accountId) sp.set("accountId", accountId);
      if (cursor) sp.set("cursor", cursor);
      return `/api/v1/inbox/conversations?${sp}`;
    },
    [view, channel, debounced, brandId, accountId],
  );

  const loadList = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      if (!opts.quiet) setLoadingList(true);
      try {
        const r = await apiFetch<{ conversations: ConversationListItem[]; nextCursor: string | null; counts: Counts }>(listUrl());
        setItems(r.conversations);
        setNextCursor(r.nextCursor);
        setCounts(r.counts);
      } catch (err) {
        if (!opts.quiet) toast.error(err instanceof Error ? err.message : "Could not load conversations");
      } finally {
        if (!opts.quiet) setLoadingList(false);
      }
    },
    [listUrl],
  );

  // Reload when filters change (the server already rendered the first page).
  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false;
      return;
    }
    void loadList();
  }, [loadList]);

  const refreshDetail = useCallback(async (id: string) => {
    const r = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/inbox/conversations/${id}`);
    if (selectedRef.current === id) setSelected(r.conversation);
    return r.conversation;
  }, []);

  // Near real-time: poll while the tab is visible.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void loadList({ quiet: true });
      if (selectedRef.current) void refreshDetail(selectedRef.current).catch(() => {});
    };
    const t = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [loadList, refreshDetail]);

  async function open(id: string) {
    setLoadingDetail(true);
    try {
      const c = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/inbox/conversations/${id}`);
      setSelected(c.conversation);
      window.history.replaceState(null, "", `/inbox?c=${id}${view !== "all" ? `&view=${view}` : ""}`);
      if (c.conversation.unreadCount > 0) {
        setItems((list) => list.map((i) => (i.id === id ? { ...i, unreadCount: 0 } : i)));
        void apiFetch(`/api/v1/inbox/conversations/${id}/read`, { method: "POST" }).catch(() => {});
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open the conversation");
    } finally {
      setLoadingDetail(false);
    }
  }

  // Mark the server-selected conversation as read once.
  useEffect(() => {
    if (props.initialSelected && props.initialSelected.unreadCount > 0) {
      void apiFetch(`/api/v1/inbox/conversations/${props.initialSelected.id}/read`, { method: "POST" }).catch(() => {});
    }
  }, [props.initialSelected]);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingList(true);
    try {
      const r = await apiFetch<{ conversations: ConversationListItem[]; nextCursor: string | null }>(listUrl(nextCursor));
      setItems((list) => [...list, ...r.conversations.filter((c) => !list.some((x) => x.id === c.id))]);
      setNextCursor(r.nextCursor);
    } finally {
      setLoadingList(false);
    }
  }

  function onChange(c: ConversationDetail) {
    setSelected(c);
    void loadList({ quiet: true });
  }

  return (
    <>
      <PageHeader
        title="Unified Inbox"
        description="Instagram DMs, Messenger and comments in one queue. The AI answers routine questions from brand knowledge and hands everything else to your team."
        className="mb-4"
        eyebrow={props.metaMode === "mock" ? <SimulatedBadge label="Mock Social API — simulated conversations" /> : undefined}
        actions={
          <>
            {can.configure ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/agents">
                  <Bot /> Agent settings
                </Link>
              </Button>
            ) : null}
            {can.reply ? (
              <Button size="sm" onClick={() => setSimOpen(true)}>
                <FlaskConical /> Simulate message
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex h-[calc(100dvh-13.5rem)] min-h-[540px] overflow-hidden rounded-xl border bg-white shadow-sm">
        {/* Conversation list */}
        <section aria-label="Conversations" className={cn("flex w-full min-w-0 flex-col border-r lg:w-[330px] lg:shrink-0", selected ? "hidden lg:flex" : "flex")}>
          <div className="space-y-2 border-b p-3">
            <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5" role="tablist" aria-label="Inbox views">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  role="tab"
                  type="button"
                  aria-selected={view === v.id}
                  onClick={() => setView(v.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    view === v.id ? "bg-primary text-primary-foreground" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                  )}
                >
                  {v.label}
                  <span className={cn("tabular-nums", view === v.id ? "text-primary-foreground/80" : "text-slate-400")}>{counts[v.id]}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or message" aria-label="Search conversations" className="h-9 pl-8" />
              </div>
              <NativeSelect aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value)} className="h-9 w-[7.5rem] text-xs" wrapperClassName="shrink-0">
                <option value="">All channels</option>
                {INBOX_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {INBOX_CHANNEL_LABELS[c]}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loadingList && items.length === 0 ? (
              <div className="flex justify-center p-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
                <InboxIcon className="h-8 w-8 text-slate-300" />
                {debounced || channel || view !== "all" ? "No conversations match these filters." : "No conversations yet. Messages arrive here from Meta webhooks."}
              </div>
            ) : (
              <ul>
                {items.map((c) => (
                  <li key={c.id}>
                    <ConversationRow c={c} active={c.id === selectedId} onOpen={() => open(c.id)} />
                  </li>
                ))}
              </ul>
            )}
            {nextCursor ? (
              <div className="p-3">
                <Button variant="outline" size="sm" className="w-full" onClick={loadMore} disabled={loadingList}>
                  {loadingList ? <Loader2 className="animate-spin" /> : null} Load more
                </Button>
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            <span>Updates every {POLL_MS / 1000}s</span>
            <button type="button" onClick={() => loadList()} className="inline-flex items-center gap-1 hover:text-foreground" aria-label="Refresh conversations">
              <RefreshCw className={cn("h-3 w-3", loadingList && "animate-spin")} /> Refresh
            </button>
          </div>
        </section>

        {/* Thread */}
        <section aria-label="Conversation" className={cn("min-w-0 flex-1 flex-col", selected ? "flex" : "hidden lg:flex")}>
          {selected ? (
            <div className={cn("h-full", loadingDetail && "opacity-60")}>
              <ConversationThread
                conversation={selected}
                timeZone={timeZone}
                team={team}
                canReply={can.reply}
                onChange={onChange}
                onBack={() => {
                  setSelected(null);
                  window.history.replaceState(null, "", "/inbox");
                }}
                onShowProfile={() => setProfileOpen(true)}
              />
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="rounded-2xl bg-primary/10 p-4 text-primary">
                <InboxIcon className="h-8 w-8" />
              </div>
              <p className="font-medium text-slate-900">Select a conversation</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Routine questions are answered by the AI when it is confident. Drafts that need a check show up under <strong>Approvals</strong>; complaints and refunds
                under <strong>Escalated</strong>.
              </p>
            </div>
          )}
        </section>

        {/* Customer profile */}
        {selected ? (
          <aside aria-label="Customer profile" className="hidden w-[300px] shrink-0 overflow-y-auto border-l 2xl:block">
            <CustomerPanel conversation={selected} timeZone={timeZone} canEdit={can.reply} onSaved={() => void refreshDetail(selected.id)} />
          </aside>
        ) : null}
      </div>

      {selected ? (
        <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
          <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto p-0">
            <DialogTitle className="sr-only">Customer profile</DialogTitle>
            <CustomerPanel conversation={selected} timeZone={timeZone} canEdit={can.reply} onSaved={() => void refreshDetail(selected.id)} />
          </DialogContent>
        </Dialog>
      ) : null}

      {can.reply ? (
        <SimulateDialog
          open={simOpen}
          onOpenChange={setSimOpen}
          accounts={props.simAccounts}
          onCreated={(id) => {
            setView("all");
            void loadList({ quiet: true });
            void open(id);
          }}
        />
      ) : null}
    </>
  );
}

function ConversationRow({ c, active, onOpen }: { c: ConversationListItem; active: boolean; onOpen: () => void }) {
  const name = displayName(c.customer);
  const last = c.lastMessage;
  const prefix = !last ? "" : last.direction === "INBOUND" ? "" : last.status === "PENDING_APPROVAL" ? "AI draft: " : last.status === "DRAFT" ? "AI suggestion: " : last.senderType === "AI" ? "AI: " : "You: ";
  const unread = c.unreadCount > 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? "true" : undefined}
      className={cn(
        "flex w-full gap-3 border-b px-3 py-3 text-left transition-colors",
        active ? "bg-primary/5 ring-1 ring-inset ring-primary/20" : "hover:bg-slate-50",
        c.status === "ESCALATED" && !active && "border-l-2 border-l-red-400",
      )}
    >
      <CustomerAvatar name={name} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-sm", unread ? "font-semibold text-slate-900" : "font-medium text-slate-700")}>{name}</span>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.lastMessageAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <ChannelLabel channel={c.channel} className="text-[11px]" />
          <span className="truncate text-[11px] text-muted-foreground">· {c.brand.name}</span>
        </span>
        <span className={cn("mt-1 line-clamp-1 text-xs", unread ? "text-slate-800" : "text-muted-foreground")} dir="auto">
          {prefix}
          {last?.text ?? ""}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1">
          {c.status === "ESCALATED" ? (
            <Badge variant="danger">
              <ShieldAlert /> Escalated
            </Badge>
          ) : null}
          {c.pendingApprovals > 0 ? (
            <Badge variant="warning">
              <MessageSquareWarning /> Needs approval
            </Badge>
          ) : null}
          {c.mode === "HUMAN" && c.status !== "ESCALATED" ? <Badge variant="secondary">Human</Badge> : null}
          <IntentBadge intent={c.lastIntent} />
          {c.isMock ? <SimulatedBadge label="Sim" /> : null}
          {unread ? (
            <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10.5px] font-semibold text-white">{c.unreadCount}</span>
          ) : null}
        </span>
      </span>
    </button>
  );
}
