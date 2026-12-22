"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  PenSquare,
  Plus,
  RefreshCw,
  Repeat,
  Rocket,
  Undo2,
} from "lucide-react";
import { composeCaption, dayKey, timeKey, toLocalInputValue, zonedTimeToUtc } from "@aimh/shared";
import {
  errorText,
  formatInZone,
  PostStatusBadge,
  PublicationList,
  ScheduleDialog,
  STATUS_META,
  type AccountLite,
  type PostDto,
} from "@/components/content/post-shared";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

export type CalendarView = "month" | "week" | "day" | "list";

interface Props {
  view: CalendarView;
  anchor: string;
  today: string;
  keys: string[];
  prevDate: string;
  nextDate: string;
  posts: PostDto[];
  unscheduled: PostDto[];
  failed: PostDto[];
  accounts: AccountLite[];
  timeZone: string;
  can: { write: boolean; publish: boolean; approve: boolean };
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DRAGGABLE = new Set<PostDto["status"]>(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "SCHEDULED", "FAILED"]);

const keyLabel = (key: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));

export function CalendarClient(props: Props) {
  const router = useRouter();
  const { timeZone, can, view } = props;
  const [posts, setPosts] = useState(props.posts);
  useEffect(() => setPosts(props.posts), [props.posts]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [open, setOpen] = useState<PostDto | null>(null);
  const [scheduling, setScheduling] = useState<{ post: PostDto; local?: string; mode: "schedule" | "publish" } | null>(null);

  const byDay = useMemo(() => {
    const map = new Map<string, PostDto[]>();
    for (const p of posts) {
      if (!p.scheduledAt) continue;
      const k = dayKey(new Date(p.scheduledAt), timeZone);
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
    return map;
  }, [posts, timeZone]);

  const href = (v: CalendarView, date: string) => `/calendar?view=${v}&date=${date}`;
  const nowLocal = toLocalInputValue(new Date(), timeZone);

  const title =
    view === "month"
      ? keyLabel(props.anchor, { month: "long", year: "numeric" })
      : view === "week"
        ? `${keyLabel(props.keys[0]!, { day: "numeric", month: "short" })} – ${keyLabel(props.keys[6]!, { day: "numeric", month: "short", year: "numeric" })}`
        : view === "day"
          ? keyLabel(props.anchor, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
          : `Next 30 days from ${keyLabel(props.anchor, { day: "numeric", month: "short" })}`;

  function findPost(id: string) {
    return posts.find((p) => p.id === id) ?? props.unscheduled.find((p) => p.id === id) ?? props.failed.find((p) => p.id === id) ?? null;
  }

  async function move(post: PostDto, local: string) {
    // Approved content dropped on a day: choose accounts and schedule it.
    if (post.status === "APPROVED" && can.publish) {
      setScheduling({ post, local, mode: "schedule" });
      return;
    }
    if ((post.status === "SCHEDULED" || post.status === "FAILED") && local < nowLocal.slice(0, 16)) {
      toast.error("Scheduled posts can only move to a future time");
      return;
    }
    const iso = zonedTimeToUtc(local, timeZone).toISOString();
    const before = posts;
    setPosts((list) => (list.some((p) => p.id === post.id) ? list.map((p) => (p.id === post.id ? { ...p, scheduledAt: iso } : p)) : [...list, { ...post, scheduledAt: iso }]));
    try {
      const r = await apiFetch<{ post: PostDto }>(`/api/v1/posts/${post.id}/reschedule`, { method: "POST", body: { scheduledAt: iso } });
      setPosts((list) => list.map((p) => (p.id === post.id ? r.post : p)));
      toast.success(`${post.status === "SCHEDULED" || post.status === "FAILED" ? "Rescheduled" : "Planned"} for ${formatInZone(r.post.scheduledAt, timeZone)}`);
      router.refresh();
    } catch (err) {
      setPosts(before);
      toast.error(errorText(err));
    }
  }

  function onDrop(e: React.DragEvent, day: string, hour?: number) {
    e.preventDefault();
    setDropTarget(null);
    const id = e.dataTransfer.getData("text/plain");
    setDragging(null);
    const post = id ? findPost(id) : null;
    if (!post) return;
    const time = hour !== undefined ? `${String(hour).padStart(2, "0")}:${post.scheduledAt ? timeKey(new Date(post.scheduledAt), timeZone).slice(3) : "00"}` : post.scheduledAt ? timeKey(new Date(post.scheduledAt), timeZone) : "19:00";
    const local = `${day}T${time}`;
    if (post.scheduledAt && toLocalInputValue(new Date(post.scheduledAt), timeZone) === local) return;
    void move(post, local);
  }

  const dropProps = (id: string, day: string, hour?: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropTarget !== id) setDropTarget(id);
    },
    onDragLeave: () => dropTarget === id && setDropTarget(null),
    onDrop: (e: React.DragEvent) => onDrop(e, day, hour),
  });

  const canDrag = (p: PostDto) => can.write && DRAGGABLE.has(p.status) && (can.publish || !["SCHEDULED", "FAILED"].includes(p.status));

  const chip = (p: PostDto, compact = false, showAccounts = true) => (
    <PostChip
      key={p.id}
      post={p}
      timeZone={timeZone}
      compact={compact}
      showAccounts={showAccounts}
      draggable={canDrag(p)}
      dragging={dragging === p.id}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", p.id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(p.id);
      }}
      onDragEnd={() => {
        setDragging(null);
        setDropTarget(null);
      }}
      onClick={() => setOpen(p)}
    />
  );

  const failedCount = props.failed.length;

  return (
    <div>
      <PageHeader
        title="Content Calendar"
        description={`Plan, schedule and track publishing across accounts. Times shown in ${timeZone}. Drag posts to move them.`}
        actions={
          can.write && (
            <Button asChild>
              <Link href="/content">
                <Plus className="h-4 w-4" /> Create post
              </Link>
            </Button>
          )
        }
      />

      {failedCount > 0 && (
        <FailedBanner posts={props.failed} timeZone={timeZone} canRetry={can.publish} onOpen={setOpen} onRetried={() => router.refresh()} />
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="min-w-0 p-3 sm:p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" asChild aria-label="Previous">
                <Link href={href(view, props.prevDate)}>
                  <ChevronLeft className="h-4 w-4" />
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href={href(view, props.today)}>Today</Link>
              </Button>
              <Button variant="outline" size="icon" asChild aria-label="Next">
                <Link href={href(view, props.nextDate)}>
                  <ChevronRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
            <h2 className="mr-auto text-base font-semibold sm:text-lg">{title}</h2>
            <nav className="inline-flex rounded-lg bg-slate-100 p-1" aria-label="Calendar view">
              {(["month", "week", "day", "list"] as const).map((v) => (
                <Link
                  key={v}
                  href={href(v, props.anchor)}
                  aria-current={view === v ? "page" : undefined}
                  className={cn("rounded-md px-3 py-1 text-sm capitalize", view === v ? "bg-white font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {v}
                </Link>
              ))}
            </nav>
          </div>

          {view === "month" && (
            <div className="overflow-x-auto">
              <div className="grid min-w-[720px] grid-cols-7 overflow-hidden rounded-xl border">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="border-b bg-slate-50 px-2 py-1.5 text-xs font-medium text-muted-foreground">
                    {d}
                  </div>
                ))}
                {props.keys.map((k) => {
                  const list = byDay.get(k) ?? [];
                  const inMonth = k.slice(0, 7) === props.anchor.slice(0, 7);
                  return (
                    <div
                      key={k}
                      {...dropProps(k, k)}
                      className={cn(
                        "min-h-[112px] border-b border-r p-1.5 [&:nth-child(7n)]:border-r-0",
                        !inMonth && "bg-slate-50/60",
                        k < props.today && "bg-slate-50/40",
                        dropTarget === k && "bg-primary/10 ring-2 ring-inset ring-primary/40",
                      )}
                    >
                      <Link
                        href={href("day", k)}
                        className={cn(
                          "mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs",
                          k === props.today ? "bg-primary font-semibold text-white" : inMonth ? "text-slate-700 hover:bg-slate-100" : "text-slate-400",
                        )}
                      >
                        {Number(k.slice(8))}
                      </Link>
                      <div className="space-y-1">
                        {list.slice(0, 3).map((p) => chip(p, true))}
                        {list.length > 3 && (
                          <Link href={href("day", k)} className="block px-1 text-xs font-medium text-primary hover:underline">
                            +{list.length - 3} more
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {view === "week" && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-7">
              {props.keys.map((k, i) => {
                const list = byDay.get(k) ?? [];
                return (
                  <div
                    key={k}
                    {...dropProps(k, k)}
                    className={cn("min-h-[120px] rounded-xl border p-2 md:min-h-[420px]", k === props.today && "border-primary/50", dropTarget === k && "bg-primary/10 ring-2 ring-primary/40")}
                  >
                    <Link href={href("day", k)} className="mb-2 flex items-baseline gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                      <span className="font-medium uppercase">{WEEKDAYS[i]}</span>
                      <span className={cn("text-base font-semibold", k === props.today ? "text-primary" : "text-slate-800")}>{Number(k.slice(8))}</span>
                    </Link>
                    <div className="space-y-1.5">{list.map((p) => chip(p, false, false))}</div>
                  </div>
                );
              })}
            </div>
          )}

          {view === "day" && (
            <DayView
              day={props.anchor}
              posts={byDay.get(props.anchor) ?? []}
              timeZone={timeZone}
              dropTarget={dropTarget}
              dropProps={dropProps}
              renderChip={(p) => chip(p)}
            />
          )}

          {view === "list" && (
            <div className="space-y-4">
              {props.keys.filter((k) => byDay.has(k)).length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Nothing planned in the next 30 days.</p>}
              {props.keys
                .filter((k) => byDay.has(k))
                .map((k) => (
                  <section key={k}>
                    <h3 className="mb-1.5 text-sm font-semibold">
                      {keyLabel(k, { weekday: "long", day: "numeric", month: "long" })}
                      {k === props.today && <Badge className="ml-2">Today</Badge>}
                    </h3>
                    <ul className="divide-y rounded-xl border">
                      {byDay.get(k)!.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => setOpen(p)} className="flex w-full flex-col gap-1 p-3 text-left hover:bg-slate-50 sm:flex-row sm:items-center sm:gap-3">
                            <span className="w-14 shrink-0 text-sm font-medium tabular-nums">{timeKey(new Date(p.scheduledAt!), timeZone)}</span>
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: p.brandColor }} aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium" dir="auto">
                                {p.title}
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">{p.brandName}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                              <AccountIcons post={p} />
                              <PostStatusBadge status={p.status} />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
            </div>
          )}

          <Legend />
        </Card>

        <div className="space-y-5">
          <Card className="p-4">
            <h2 className="mb-1 text-sm font-semibold">Ready to schedule</h2>
            <p className="mb-3 text-xs text-muted-foreground">Approved posts without a date. {can.publish ? "Drag one onto the calendar or click to schedule." : "A manager can schedule these."}</p>
            {props.unscheduled.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing waiting. Approve drafts in the Content Studio.</p>
            ) : (
              <div className="space-y-1.5">
                {props.unscheduled.map((p) => (
                  <PostChip
                    key={p.id}
                    post={p}
                    timeZone={timeZone}
                    draggable={can.publish}
                    dragging={dragging === p.id}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", p.id);
                      setDragging(p.id);
                    }}
                    onDragEnd={() => setDragging(null)}
                    onClick={() => (can.publish ? setScheduling({ post: p, mode: "schedule" }) : setOpen(p))}
                  />
                ))}
              </div>
            )}
          </Card>
          <SummaryCard posts={posts} />
        </div>
      </div>

      {open && (
        <PostDialog
          post={open}
          timeZone={timeZone}
          can={can}
          onClose={() => setOpen(null)}
          onChanged={(p) => {
            setOpen(p);
            setPosts((list) => (list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : list));
            router.refresh();
          }}
          onSchedule={(mode) => {
            setScheduling({ post: open, mode });
            setOpen(null);
          }}
        />
      )}

      <ScheduleDialog
        open={scheduling !== null}
        onOpenChange={(v) => !v && setScheduling(null)}
        post={scheduling?.post ?? null}
        accounts={props.accounts}
        timeZone={timeZone}
        mode={scheduling?.mode ?? "schedule"}
        defaultLocal={scheduling?.local}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

// ───────────────────────────── Pieces ─────────────────────────────

function AccountIcons({ post }: { post: PostDto }) {
  const platforms = [...new Set(post.publications.filter((x) => x.status !== "CANCELLED").map((x) => x.platform))];
  if (platforms.length === 0) return null;
  return (
    <span className="flex gap-0.5">
      {platforms.map((pl) => (
        <PlatformIcon key={pl} platform={pl} className="h-3.5 w-3.5" />
      ))}
    </span>
  );
}

function PostChip({
  post,
  timeZone,
  compact = false,
  showAccounts = true,
  draggable,
  dragging,
  onDragStart,
  onDragEnd,
  onClick,
}: {
  post: PostDto;
  timeZone: string;
  compact?: boolean;
  showAccounts?: boolean;
  draggable: boolean;
  dragging: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onClick: () => void;
}) {
  const meta = STATUS_META[post.status];
  const Icon = meta.icon;
  const time = post.scheduledAt ? timeKey(new Date(post.scheduledAt), timeZone) : null;
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onClick}
      title={`${post.title} — ${meta.label}`}
      className={cn(
        "group w-full min-w-0 overflow-hidden rounded-md border border-l-4 px-1.5 py-1 text-left text-xs transition hover:shadow-sm",
        compact ? "flex items-center gap-1" : "flex flex-col gap-0.5",
        meta.chip,
        post.status === "DRAFT" && "border-dashed",
        draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        dragging && "opacity-40",
      )}
    >
      {compact ? (
        <>
          {time && <span className="shrink-0 font-medium tabular-nums">{time}</span>}
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: post.brandColor }} aria-hidden />
          <span className="min-w-0 flex-1 truncate" dir="auto">
            {post.title}
          </span>
          <span className="sr-only">{meta.label}</span>
        </>
      ) : (
        <>
          <span className="flex min-w-0 items-center gap-1">
            <Icon className={cn("h-3 w-3 shrink-0", post.status === "PUBLISHING" && "animate-spin")} aria-label={meta.label} />
            {time && <span className="font-medium tabular-nums">{time}</span>}
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: post.brandColor }} aria-hidden />
            <span className="ml-auto flex shrink-0 items-center gap-0.5">
              {showAccounts && <AccountIcons post={post} />}
              {post.recurrenceGroupId && <Repeat className="h-3 w-3 opacity-60" aria-label="Recurring" />}
            </span>
          </span>
          <span className="block min-w-0 truncate" dir="auto">
            {post.title}
          </span>
        </>
      )}
    </button>
  );
}

function DayView({
  day,
  posts,
  timeZone,
  dropTarget,
  dropProps,
  renderChip,
}: {
  day: string;
  posts: PostDto[];
  timeZone: string;
  dropTarget: string | null;
  dropProps: (id: string, day: string, hour?: number) => Record<string, unknown>;
  renderChip: (p: PostDto) => React.ReactNode;
}) {
  const byHour = new Map<number, PostDto[]>();
  for (const p of posts) {
    const h = Number(timeKey(new Date(p.scheduledAt!), timeZone).slice(0, 2));
    byHour.set(h, [...(byHour.get(h) ?? []), p]);
  }
  const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => h >= 6 || byHour.has(h));
  return (
    <div className="overflow-hidden rounded-xl border">
      {hours.map((h) => {
        const id = `${day}-${h}`;
        return (
          <div key={h} {...dropProps(id, day, h)} className={cn("flex min-h-[48px] border-b last:border-b-0", dropTarget === id && "bg-primary/10")}>
            <div className="w-16 shrink-0 border-r px-2 py-1.5 text-right text-xs tabular-nums text-muted-foreground">{String(h).padStart(2, "0")}:00</div>
            <div className="min-w-0 flex-1 space-y-1 p-1.5">{(byHour.get(h) ?? []).map(renderChip)}</div>
          </div>
        );
      })}
    </div>
  );
}

function Legend() {
  const shown = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHED", "FAILED"] as const;
  return (
    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {shown.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn("h-3 w-3 rounded border border-l-4", STATUS_META[s].chip, s === "DRAFT" && "border-dashed")} />
          {STATUS_META[s].label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <Repeat className="h-3 w-3" /> Recurring
      </span>
    </div>
  );
}

function SummaryCard({ posts }: { posts: PostDto[] }) {
  const pubs = posts.flatMap((p) => p.publications);
  const rows = [
    { label: "Posts in view", value: posts.length },
    { label: "Queued publications", value: pubs.filter((p) => p.status === "PENDING").length },
    { label: "Published", value: pubs.filter((p) => p.status === "PUBLISHED").length },
    { label: "Failed", value: pubs.filter((p) => p.status === "FAILED").length },
  ];
  return (
    <Card className="p-4">
      <h2 className="mb-3 text-sm font-semibold">This view</h2>
      <dl className="grid grid-cols-2 gap-3">
        {rows.map((r) => (
          <div key={r.label} className="rounded-lg bg-slate-50 p-2.5">
            <dt className="text-[11px] text-muted-foreground">{r.label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{r.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function FailedBanner({
  posts,
  timeZone,
  canRetry,
  onOpen,
  onRetried,
}: {
  posts: PostDto[];
  timeZone: string;
  canRetry: boolean;
  onOpen: (p: PostDto) => void;
  onRetried: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  async function retry(p: PostDto) {
    setBusy(p.id);
    try {
      const r = await apiFetch<{ post: PostDto; outcomes: string[] }>(`/api/v1/posts/${p.id}/retry`, { method: "POST", body: {} });
      const ok = r.outcomes.filter((o) => o === "published").length;
      if (ok === r.outcomes.length) toast.success(`Published "${p.title}"`);
      else toast.warning(`${ok} of ${r.outcomes.length} published. Open the post for details.`);
      onRetried();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-3 sm:p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-900">
        <AlertTriangle className="h-4 w-4" /> {posts.length} post{posts.length === 1 ? "" : "s"} failed to publish
      </div>
      <ul className="space-y-1.5">
        {posts.slice(0, 5).map((p) => {
          const err = p.publications.find((x) => x.status === "FAILED")?.lastError;
          return (
            <li key={p.id} className="flex flex-col gap-1.5 rounded-lg bg-white/70 p-2 text-sm sm:flex-row sm:items-center">
              <button type="button" onClick={() => onOpen(p)} className="min-w-0 flex-1 text-left">
                <span className="block truncate font-medium text-red-950" dir="auto">
                  {p.title}
                </span>
                <span className="block truncate text-xs text-red-800">
                  {formatInZone(p.scheduledAt, timeZone)} · {err ?? "See details"}
                </span>
              </button>
              {canRetry && (
                <Button size="sm" variant="outline" className="shrink-0 bg-white" onClick={() => retry(p)} disabled={busy !== null}>
                  {busy === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Retry
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PostDialog({
  post,
  timeZone,
  can,
  onClose,
  onChanged,
  onSchedule,
}: {
  post: PostDto;
  timeZone: string;
  can: Props["can"];
  onClose: () => void;
  onChanged: (p: PostDto) => void;
  onSchedule: (mode: "schedule" | "publish") => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [local, setLocal] = useState(post.scheduledAt ? toLocalInputValue(new Date(post.scheduledAt), timeZone) : "");
  const isScheduled = post.status === "SCHEDULED" || post.status === "FAILED";
  const canMove = can.write && DRAGGABLE.has(post.status) && post.status !== "APPROVED" && (can.publish || !isScheduled);
  const hasFailed = post.publications.some((p) => p.status === "FAILED");

  async function run(name: string, path: string, body: unknown, msg: string) {
    setBusy(name);
    try {
      const r = await apiFetch<{ post: PostDto }>(`/api/v1/posts/${post.id}/${path}`, { method: "POST", body });
      toast.success(msg);
      onChanged(r.post);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <PostStatusBadge status={post.status} />
          <Badge variant="outline">{post.brandName}</Badge>
          {post.aiSimulated && <SimulatedBadge label="Simulated AI" />}
          {post.recurrenceRule && (
            <Badge variant="outline" className="gap-1">
              <Repeat className="h-3 w-3" /> {post.recurrenceRule.toLowerCase()}
            </Badge>
          )}
        </div>
        <DialogTitle className="mt-2" dir="auto">
          {post.title}
        </DialogTitle>
        <DialogDescription>{post.scheduledAt ? `${isScheduled || post.status === "PUBLISHED" ? "Scheduled" : "Planned"} for ${formatInZone(post.scheduledAt, timeZone, { dateStyle: "full", timeStyle: "short" })}` : "No date yet"}</DialogDescription>

        {post.aiWarnings.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="mb-1 font-medium">Check before publishing</div>
            <ul className="list-disc pl-4">
              {post.aiWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-4 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm" dir="auto">
          {composeCaption(post, "INSTAGRAM") || <span className="text-muted-foreground">No caption</span>}
        </p>

        <div className="mt-4 space-y-2">
          <h3 className="text-sm font-medium">Publishing</h3>
          <PublicationList post={post} timeZone={timeZone} />
        </div>

        {canMove && (
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="move-at">{isScheduled ? "Reschedule" : "Planned date"} ({timeZone})</Label>
              <Input id="move-at" type="datetime-local" value={local} onChange={(e) => setLocal(e.target.value)} />
            </div>
            <Button
              variant="outline"
              disabled={!local || busy !== null}
              onClick={() => run("move", "reschedule", { scheduledAt: zonedTimeToUtc(local, timeZone).toISOString() }, "Date updated")}
            >
              {busy === "move" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save date
            </Button>
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2 border-t pt-4">
          {can.approve && (post.status === "PENDING_APPROVAL" || post.status === "DRAFT") && (
            <Button variant="outline" disabled={busy !== null} onClick={() => run("approve", "approve", {}, "Approved")}>
              <Check className="h-4 w-4" /> Approve
            </Button>
          )}
          {can.publish && post.status === "APPROVED" && (
            <>
              <Button onClick={() => onSchedule("schedule")}>
                <CalendarPlus className="h-4 w-4" /> Schedule
              </Button>
              <Button variant="outline" onClick={() => onSchedule("publish")}>
                <Rocket className="h-4 w-4" /> Publish now
              </Button>
            </>
          )}
          {can.publish && hasFailed && (
            <Button disabled={busy !== null} onClick={() => run("retry", "retry", {}, "Retried — see the publishing status")}>
              {busy === "retry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Retry failed
            </Button>
          )}
          {can.publish && isScheduled && (
            <Button variant="outline" disabled={busy !== null} onClick={() => run("unschedule", "unschedule", {}, "Unscheduled — the post is approved and unscheduled")}>
              <Undo2 className="h-4 w-4" /> Unschedule
            </Button>
          )}
          <Button variant="ghost" className="ml-auto" asChild>
            <Link href={`/content?post=${post.id}`}>
              <PenSquare className="h-4 w-4" /> Open in Content Studio
            </Link>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
