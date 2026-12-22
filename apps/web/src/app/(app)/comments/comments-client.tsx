"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FlaskConical,
  Loader2,
  Mail,
  MessageSquareText,
  MessagesSquare,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import type { CommentView } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { SimulatedBadge } from "@/components/simulated-badge";
import { PlatformIcon } from "@/components/platform-icon";
import { errorText } from "@/components/content/post-shared";
import { agoLabel, CustomerAvatar, displayName, IntentBadge } from "@/components/inbox/inbox-shared";
import { SimulateDialog, type SimAccount } from "@/components/inbox/simulate-dialog";
import { ScoreBadge } from "@/components/crm/crm-shared";
import type { CommentItem, commentSummary } from "@/lib/services/comments";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type Summary = Awaited<ReturnType<typeof commentSummary>>;
interface ListState {
  comments: CommentItem[];
  total: number;
  page: number;
  pages: number;
  summary: Summary;
}

const VIEWS: { key: CommentView; label: string; icon: typeof MessagesSquare }[] = [
  { key: "all", label: "All", icon: MessagesSquare },
  { key: "needs_reply", label: "Needs attention", icon: MessageSquareText },
  { key: "buyers", label: "Buyers", icon: ShoppingBag },
  { key: "questions", label: "Questions", icon: Sparkles },
  { key: "complaints", label: "Complaints", icon: ShieldAlert },
  { key: "spam", label: "Spam to review", icon: ShieldCheck },
  { key: "hidden", label: "Hidden", icon: EyeOff },
];

export function CommentsClient(props: {
  initial: ListState;
  initialView: CommentView;
  scope: { brandId?: string; accountId?: string };
  can: { reply: boolean; agents: boolean };
  simAccounts: SimAccount[];
  agents: { brand: string; isEnabled: boolean; autoExecute: boolean; threshold: number }[];
}) {
  const router = useRouter();
  const [data, setData] = React.useState(props.initial);
  const [view, setView] = React.useState<CommentView>(props.initialView);
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [simOpen, setSimOpen] = React.useState(false);
  const [replyFor, setReplyFor] = React.useState<CommentItem | null>(null);
  const first = React.useRef(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ view, page: String(page) });
      if (q.trim()) p.set("q", q.trim());
      if (props.scope.brandId) p.set("brandId", props.scope.brandId);
      if (props.scope.accountId) p.set("accountId", props.scope.accountId);
      setData(await apiFetch<ListState>(`/api/v1/comments?${p}`));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [view, page, q, props.scope.brandId, props.scope.accountId]);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (view === "all") url.searchParams.delete("view");
    else url.searchParams.set("view", view);
    window.history.replaceState(null, "", url);
  }, [view]);

  async function toggleHidden(c: CommentItem) {
    try {
      await apiFetch(`/api/v1/comments/${c.id}/hide`, { method: "POST", body: { hidden: !c.isHidden } });
      toast.success(c.isHidden ? "Comment is visible again" : "Comment hidden from the public");
      void load();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const s = data.summary;
  const anyMock = data.comments.some((c) => c.isMock) || props.simAccounts.some((a) => a.isMock);
  const autoOn = props.agents.filter((a) => a.isEnabled && a.autoExecute).length;

  return (
    <div>
      <PageHeader
        eyebrow={anyMock ? <SimulatedBadge label="Includes simulated comments" /> : undefined}
        title="Comments"
        description="Facebook and Instagram comments, classified by the Comment agent: questions answered publicly from brand knowledge, buyers saved as leads, complaints sent to a person and spam hidden."
        actions={
          props.can.reply && props.simAccounts.length > 0 ? (
            <Button variant="outline" onClick={() => setSimOpen(true)}>
              <FlaskConical /> Simulate comment
            </Button>
          ) : undefined
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5 lg:gap-4">
        <KpiCard label="Comments (30 days)" value={String(s.total)} icon={MessagesSquare} tone="indigo" />
        <KpiCard label="Answered" value={s.answeredRate === null ? "—" : `${s.answeredRate}%`} icon={Bot} tone="violet" hint={s.aiAnsweredRate === null ? undefined : `${s.aiAnsweredRate}% by the AI`} />
        <KpiCard label="Interested buyers" value={String(s.buyers)} icon={ShoppingBag} tone="emerald" hint="Price, stock or order questions" />
        <KpiCard label="Complaints" value={String(s.complaints)} icon={ShieldAlert} tone="rose" hint="Always sent to a person" />
        <KpiCard label="Spam hidden" value={String(s.hidden)} icon={EyeOff} tone="amber" hint={`${s.hiddenByAi} by the AI · ${s.views.spam} to review`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Comment views">
            {VIEWS.map((v) => {
              const count = v.key === "needs_reply" ? s.views.needs_reply : v.key === "spam" ? s.views.spam : null;
              const Icon = v.icon;
              return (
                <button
                  key={v.key}
                  role="tab"
                  aria-selected={view === v.key}
                  onClick={() => {
                    setView(v.key);
                    setPage(1);
                  }}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition",
                    view === v.key ? "bg-primary text-white" : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" /> {v.label}
                  {count ? <span className={cn("rounded-full px-1.5 text-[11px]", view === v.key ? "bg-white/20" : "bg-white text-slate-700")}>{count}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="relative mb-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search comments or names"
              className="pl-9"
              aria-label="Search comments"
            />
          </div>

          <div className={cn("space-y-3 transition-opacity", loading && "opacity-60")}>
            {data.comments.length === 0 ? (
              <Card className="flex flex-col items-center px-6 py-14 text-center">
                <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <MessagesSquare className="h-5 w-5" />
                </span>
                <p className="font-medium text-slate-900">No comments here</p>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  {view === "spam" ? "Nothing waiting for review — spam the agent hid is under Hidden." : "New comments arrive through Meta webhooks, or try Simulate comment in mock mode."}
                </p>
              </Card>
            ) : (
              data.comments.map((c) => <CommentCard key={c.id} c={c} canReply={props.can.reply} onToggleHidden={toggleHidden} onPrivateReply={setReplyFor} />)
            )}
          </div>

          {data.pages > 1 && (
            <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
              <span>
                {data.total} comment{data.total === 1 ? "" : "s"} · page {data.page} of {data.pages}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronLeft /> Previous
                </Button>
                <Button variant="outline" size="sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
                  Next <ChevronRight />
                </Button>
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Posts with most comments</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Last {s.days} days</p>
            {s.topPosts.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No comments yet.</p>
            ) : (
              <ul className="mt-3 divide-y">
                {s.topPosts.map((p, i) => (
                  <li key={i} className="py-2.5">
                    <p className="line-clamp-2 text-sm font-medium text-slate-800">{p.title}</p>
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>{p.comments} comments</span>
                      {p.buyers > 0 && <span className="text-emerald-700">{p.buyers} buyers</span>}
                      {p.complaints > 0 && <span className="text-red-700">{p.complaints} complaints</span>}
                      <span>{p.answered} answered</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Bot className="h-4 w-4 text-primary" /> Comment agent
            </h2>
            <ul className="mt-3 space-y-2 text-[13px] text-slate-600">
              <li>Answers product, price and delivery questions publicly, in one or two sentences, from brand knowledge only.</li>
              <li>Saves interested buyers as leads. Never shares or asks for personal details in public.</li>
              <li>Complaints and refunds go to a person; the AI draft stays a suggestion.</li>
              <li>Spam is hidden automatically only when auto mode is on; otherwise it waits under <em>Spam to review</em>.</li>
              <li>Private replies (one per comment, within 7 days) are only sent by a person — never in bulk.</li>
            </ul>
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              {props.agents.length === 0 ? "No brands yet." : `Auto mode is on for ${autoOn} of ${props.agents.length} brand${props.agents.length === 1 ? "" : "s"}.`}{" "}
              {props.can.agents && (
                <Link href="/agents" className="font-medium text-primary hover:underline">
                  Change in AI Agents
                </Link>
              )}
            </div>
          </Card>
        </aside>
      </div>

      {props.simAccounts.length > 0 && (
        <SimulateDialog
          open={simOpen}
          onOpenChange={setSimOpen}
          accounts={props.simAccounts}
          kind="comment"
          onCreated={() => {
            setView("all");
            setPage(1);
            void load();
            router.refresh();
          }}
        />
      )}
      <PrivateReplyDialog comment={replyFor} onClose={() => setReplyFor(null)} onSent={() => void load()} />
    </div>
  );
}

function ReplyLine({ c }: { c: CommentItem }) {
  if (c.isHidden) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <EyeOff className="h-3.5 w-3.5" /> Hidden {c.hiddenBy === "AI" ? "by the Comment agent as spam" : "by a team member"}
        {c.hiddenAt ? ` · ${agoLabel(c.hiddenAt)}` : ""}
      </p>
    );
  }
  if (c.intent === "spam") return <p className="text-xs text-amber-700">Looks like spam — not answered. Hide it, or leave it if it is fine.</p>;
  if (!c.processed) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for the agent</p>;
  if (c.reply?.status === "SENT")
    return (
      <div className="rounded-lg bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
        <span className="font-medium">{c.reply.senderType === "AI" ? "AI replied publicly" : "Team replied publicly"}</span>
        {c.reply.simulated && <span className="ml-1 text-emerald-700">(simulated AI)</span>}: <span className="text-emerald-800">“{c.reply.text}”</span>
      </div>
    );
  if (c.reply?.status === "PENDING_APPROVAL") return <p className="text-xs text-amber-700">An AI reply is waiting for approval in the inbox.</p>;
  if (c.reply?.status === "FAILED") return <p className="text-xs text-red-700">The reply failed to send — retry it in the inbox.</p>;
  if (c.conversation.status === "ESCALATED") return <p className="text-xs text-red-700">Sent to a person{c.reply ? " (AI draft kept as a suggestion)" : ""}.</p>;
  return <p className="text-xs text-muted-foreground">No public reply yet.</p>;
}

function CommentCard({ c, canReply, onToggleHidden, onPrivateReply }: { c: CommentItem; canReply: boolean; onToggleHidden: (c: CommentItem) => Promise<void>; onPrivateReply: (c: CommentItem) => void }) {
  const [busy, setBusy] = React.useState(false);
  const name = displayName(c.customer);
  return (
    <Card className={cn("p-4", c.isHidden && "bg-slate-50/80")}>
      <div className="flex gap-3">
        <CustomerAvatar name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-slate-900">{name}</span>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <PlatformIcon platform={c.account.platform} className="h-3.5 w-3.5" /> {c.account.name}
            </span>
            <span className="text-xs text-muted-foreground">· {agoLabel(c.createdAt)}</span>
            {c.isMock && <SimulatedBadge label="sim" className="h-5 px-1.5 text-[10px]" />}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            on <span className="text-slate-600">{c.post.title.replace(/^Comment on "?|"$/g, "")}</span>
          </p>
          <p className={cn("mt-2 whitespace-pre-wrap text-sm text-slate-800", c.isHidden && "text-slate-500 line-through decoration-slate-300")}>{c.text}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <IntentBadge intent={c.intent} />
            {c.confidence !== null && c.intent !== "spam" && <span className="text-[11px] text-muted-foreground">{Math.round(c.confidence * 100)}% confident</span>}
            {c.isHidden && (
              <Badge variant="secondary">
                <EyeOff /> Hidden
              </Badge>
            )}
            {c.privateReplyAt && (
              <Badge variant="info">
                <Mail /> Private reply sent
              </Badge>
            )}
            {c.lead && (
              <Link href={`/leads?lead=${c.lead.id}`} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200">
                <ScoreBadge score={c.lead.score} category={c.lead.category as "HOT" | "WARM" | "COLD"} /> Lead
              </Link>
            )}
          </div>
          <div className="mt-3">
            <ReplyLine c={c} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/inbox?c=${c.conversation.id}`}>
                <MessagesSquare /> Open thread
              </Link>
            </Button>
            {canReply && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await onToggleHidden(c);
                    setBusy(false);
                  }}
                >
                  {busy ? <Loader2 className="animate-spin" /> : c.isHidden ? <Eye /> : <EyeOff />} {c.isHidden ? "Unhide" : "Hide"}
                </Button>
                <Button variant="outline" size="sm" disabled={!c.canPrivateReply} title={c.privateReplyBlocked ?? "Send one private message to this commenter"} onClick={() => onPrivateReply(c)}>
                  <Mail /> Private reply
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function PrivateReplyDialog({ comment, onClose, onSent }: { comment: CommentItem | null; onClose: () => void; onSent: () => void }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const [simulatedDraft, setSimulatedDraft] = React.useState(false);

  React.useEffect(() => {
    if (!comment) return;
    setText("");
    setSimulatedDraft(false);
    let cancelled = false;
    setDrafting(true);
    apiFetch<{ reply: string; simulated: boolean }>(`/api/v1/comments/${comment.id}/private-reply/suggest`, { method: "POST" })
      .then((r) => {
        if (!cancelled) {
          setText(r.reply);
          setSimulatedDraft(r.simulated);
        }
      })
      .catch(() => {})
      .finally(() => !cancelled && setDrafting(false));
    return () => {
      cancelled = true;
    };
  }, [comment]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!comment) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ simulated: boolean }>(`/api/v1/comments/${comment.id}/private-reply`, { method: "POST", body: { text } });
      toast.success(r.simulated ? "Private reply sent (simulated)" : "Private reply sent");
      onSent();
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!comment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>Private reply to {comment ? displayName(comment.customer) : ""}</DialogTitle>
        <DialogDescription>
          Sent as a direct message, not shown on the post. Meta allows one private reply per comment, within 7 days of it — so check it before sending.
        </DialogDescription>
        {comment && <blockquote className="mt-4 rounded-lg border-l-2 border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700">{comment.text}</blockquote>}
        <form onSubmit={send} className="mt-4 space-y-3">
          <div className="relative">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={1000} aria-label="Private reply" placeholder={drafting ? "Drafting from brand knowledge…" : "Write the private reply"} disabled={drafting} />
            {drafting && <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{simulatedDraft ? "Draft by the simulated agent — edit as needed." : text ? "Drafted from brand knowledge — edit as needed." : ""}</span>
            <span>{text.length}/1000</span>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || drafting || !text.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : <Mail />} Send private reply
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
