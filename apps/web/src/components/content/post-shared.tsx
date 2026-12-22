"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  Clock,
  ExternalLink,
  FileText,
  Heart,
  Loader2,
  MessageCircle,
  Repeat,
  Send,
  Share2,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { composeCaption, toLocalInputValue, zonedTimeToUtc, type PlatformValue } from "@aimh/shared";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { apiFetch, ClientApiError } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import type { PostDto } from "@/lib/services/posts";
import type { SocialAccountDto } from "@/lib/services/social-accounts";

export type { PostDto };
export type PostStatus = PostDto["status"];
export type AccountLite = Pick<
  SocialAccountDto,
  "id" | "brandId" | "platform" | "name" | "status" | "tokenStatus" | "isMock" | "publishEnabled" | "needsReconnect"
>;

export const STATUS_META: Record<PostStatus, { label: string; variant: BadgeProps["variant"]; icon: typeof Clock; chip: string }> = {
  DRAFT: { label: "Draft", variant: "secondary", icon: FileText, chip: "border-slate-300 bg-slate-50 text-slate-700" },
  PENDING_APPROVAL: { label: "Awaiting approval", variant: "warning", icon: Clock, chip: "border-amber-300 bg-amber-50 text-amber-900" },
  APPROVED: { label: "Approved", variant: "info", icon: CheckCircle2, chip: "border-violet-300 bg-violet-50 text-violet-900" },
  SCHEDULED: { label: "Scheduled", variant: "default", icon: CalendarClock, chip: "border-blue-300 bg-blue-50 text-blue-900" },
  PUBLISHING: { label: "Publishing", variant: "default", icon: Loader2, chip: "border-blue-400 bg-blue-100 text-blue-900" },
  PUBLISHED: { label: "Published", variant: "success", icon: CheckCircle2, chip: "border-emerald-300 bg-emerald-50 text-emerald-900" },
  FAILED: { label: "Failed", variant: "danger", icon: XCircle, chip: "border-red-300 bg-red-50 text-red-900" },
  REJECTED: { label: "Rejected", variant: "outline", icon: XCircle, chip: "border-slate-300 bg-white text-slate-500 line-through" },
};

export function PostStatusBadge({ status, className }: { status: PostStatus; className?: string }) {
  const m = STATUS_META[status];
  const Icon = m.icon;
  return (
    <Badge variant={m.variant} className={cn("gap-1", className)}>
      <Icon className={cn("h-3 w-3", status === "PUBLISHING" && "animate-spin")} />
      {m.label}
    </Badge>
  );
}

export function formatInZone(iso: string | null, timeZone: string, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone }).format(new Date(iso));
}

export function errorText(err: unknown) {
  return err instanceof ClientApiError ? err.message : "Something went wrong. Please try again.";
}

/** Accounts a post can go to by default: enabled for publishing and usable. */
export function usableAccount(a: AccountLite) {
  return a.status !== "DISCONNECTED" && a.status !== "EXPIRED" && a.tokenStatus !== "EXPIRED" && a.tokenStatus !== "MISSING";
}

// ───────────────────────────── Publications ─────────────────────────────

const PUB_META: Record<PostDto["publications"][number]["status"], { label: string; variant: BadgeProps["variant"] }> = {
  PENDING: { label: "Queued", variant: "default" },
  PUBLISHING: { label: "Publishing", variant: "default" },
  PUBLISHED: { label: "Published", variant: "success" },
  FAILED: { label: "Failed", variant: "danger" },
  CANCELLED: { label: "Cancelled", variant: "outline" },
};

export function PublicationList({ post, timeZone }: { post: PostDto; timeZone: string }) {
  const pubs = post.publications.filter((p) => p.status !== "CANCELLED");
  if (pubs.length === 0) return <p className="text-sm text-muted-foreground">Not scheduled to any account yet.</p>;
  return (
    <ul className="divide-y rounded-xl border">
      {pubs.map((p) => (
        <li key={p.id} className="flex flex-col gap-1 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformIcon platform={p.platform} withBg />
            <span className="font-medium">{p.accountName}</span>
            <Badge variant={PUB_META[p.status].variant}>{PUB_META[p.status].label}</Badge>
            {p.isMock && <SimulatedBadge label="Simulated" />}
            {p.permalink && (
              <a href={p.permalink} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-primary hover:underline">
                View post <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {p.status === "PUBLISHED"
              ? `Published ${formatInZone(p.publishedAt, timeZone)}`
              : p.status === "PENDING" && p.nextAttemptAt
                ? `Retry ${p.attempts + 1} at ${formatInZone(p.nextAttemptAt, timeZone, { timeStyle: "short" })}`
                : `Scheduled ${formatInZone(p.scheduledAt, timeZone)}`}
            {p.attempts > 0 && p.status !== "PUBLISHED" ? ` · ${p.attempts} attempt${p.attempts === 1 ? "" : "s"}` : ""}
          </div>
          {p.lastError && (
            <p className="flex items-start gap-1.5 rounded-lg bg-red-50 px-2 py-1.5 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{p.lastError}</span>
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────────── Platform preview ─────────────────────────────

export function PlatformPreview({
  platform,
  brandName,
  post,
}: {
  platform: PlatformValue;
  brandName: string;
  post: Pick<PostDto, "caption" | "hashtags" | "platformCaptions" | "mediaUrls" | "contentType">;
}) {
  const caption = composeCaption(post, platform);
  const [expanded, setExpanded] = useState(false);
  const media = post.mediaUrls[0];
  const isVideo = media ? /\.(mp4|mov|m4v)(\?|#|$)/i.test(media) : false;
  const handle = brandName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const long = caption.length > 160;
  const shown = expanded || !long ? caption : `${caption.slice(0, 160)}…`;

  const mediaBox = (
    <div className={cn("relative w-full overflow-hidden bg-slate-100", post.contentType === "REEL" || post.contentType === "STORY" ? "aspect-[9/16] max-h-80" : "aspect-square max-h-80")}>
      {media && !isVideo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-slate-400">
          <span className="text-sm font-medium">{isVideo ? "Video" : "No media"}</span>
          <span>{post.contentType === "CAROUSEL" ? `${post.mediaUrls.length} slides` : isVideo ? "Preview not shown" : "Add an image URL to preview"}</span>
        </div>
      )}
      {post.contentType === "CAROUSEL" && post.mediaUrls.length > 1 && (
        <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white">1/{post.mediaUrls.length}</span>
      )}
    </div>
  );

  const text = (
    <p className="whitespace-pre-wrap break-words text-[13px] leading-snug" dir="auto">
      {platform === "INSTAGRAM" && <span className="mr-1 font-semibold">{handle}</span>}
      {shown}
      {long && (
        <button type="button" className="ml-1 text-slate-500" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "less" : "more"}
        </button>
      )}
    </p>
  );

  return (
    <div className="mx-auto w-full max-w-sm overflow-hidden rounded-xl border bg-white shadow-sm">
      <div className="flex items-center gap-2 p-3">
        <div className={cn("flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-white", platform === "INSTAGRAM" ? "bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600" : "bg-blue-600")}>
          {brandName.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold">{platform === "INSTAGRAM" ? handle : brandName}</div>
          <div className="text-[11px] text-muted-foreground">{platform === "INSTAGRAM" ? "Preview" : "Just now · Preview"}</div>
        </div>
        <PlatformIcon platform={platform} className="ml-auto h-4 w-4" />
      </div>
      {platform === "FACEBOOK" && <div className="px-3 pb-2">{text}</div>}
      {(platform === "INSTAGRAM" || media) && mediaBox}
      {platform === "INSTAGRAM" ? (
        <div className="space-y-1.5 p-3">
          <div className="flex gap-3 text-slate-700">
            <Heart className="h-5 w-5" />
            <MessageCircle className="h-5 w-5" />
            <Send className="h-5 w-5" />
          </div>
          {text}
        </div>
      ) : (
        <div className="flex justify-around border-t py-2 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1"><ThumbsUp className="h-3.5 w-3.5" /> Like</span>
          <span className="inline-flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5" /> Comment</span>
          <span className="inline-flex items-center gap-1"><Share2 className="h-3.5 w-3.5" /> Share</span>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── Schedule / publish dialog ─────────────────────────────

export function ScheduleDialog({
  open,
  onOpenChange,
  post,
  accounts,
  timeZone,
  mode,
  defaultLocal,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  post: PostDto | null;
  accounts: AccountLite[];
  timeZone: string;
  mode: "schedule" | "publish";
  /** "YYYY-MM-DDTHH:mm" in the organization timezone. */
  defaultLocal?: string;
  onDone: (post: PostDto) => void;
}) {
  const brandAccounts = useMemo(() => (post ? accounts.filter((a) => a.brandId === post.brandId) : []), [accounts, post]);
  const alreadyLive = new Set(post?.publications.filter((p) => p.status === "PUBLISHED").map((p) => p.socialAccountId));
  const current = post?.publications.filter((p) => p.status === "PENDING" || p.status === "FAILED").map((p) => p.socialAccountId) ?? [];

  const initialLocal = () => {
    if (defaultLocal) return defaultLocal;
    if (post?.scheduledAt && new Date(post.scheduledAt) > new Date()) return toLocalInputValue(new Date(post.scheduledAt), timeZone);
    const d = new Date(Date.now() + 3_600_000);
    d.setMinutes(0, 0, 0);
    return toLocalInputValue(d, timeZone);
  };

  const [selected, setSelected] = useState<string[]>([]);
  const [local, setLocal] = useState("");
  const [recurrence, setRecurrence] = useState<"" | "DAILY" | "WEEKLY" | "MONTHLY">("");
  const [count, setCount] = useState(4);
  const [busy, setBusy] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);

  // Reset the form whenever the dialog opens for a post.
  const key = open && post ? `${post.id}:${mode}:${defaultLocal ?? ""}` : null;
  if (key !== lastKey) {
    setLastKey(key);
    if (key) {
      setSelected(
        current.length > 0
          ? current
          : brandAccounts.filter((a) => a.publishEnabled && usableAccount(a) && !alreadyLive.has(a.id)).map((a) => a.id),
      );
      setLocal(initialLocal());
      setRecurrence("");
    }
  }

  if (!post) return null;

  async function submit() {
    if (!post) return;
    if (selected.length === 0) return toast.error("Choose at least one account");
    setBusy(true);
    try {
      if (mode === "publish") {
        const r = await apiFetch<{ post: PostDto; warnings: string[]; skipped: string[]; outcomes: string[] }>(`/api/v1/posts/${post.id}/publish`, {
          method: "POST",
          body: { accountIds: selected },
        });
        const ok = r.outcomes.filter((o) => o === "published").length;
        const retrying = r.outcomes.filter((o) => o === "retrying").length;
        const failed = r.outcomes.filter((o) => o === "failed").length;
        if (failed) toast.error(`Published to ${ok}, failed on ${failed} account${failed === 1 ? "" : "s"}. See details on the post.`);
        else if (retrying) toast.warning(`Published to ${ok}. ${retrying} will retry automatically.`);
        else toast.success(`Published to ${ok} account${ok === 1 ? "" : "s"}${r.post.publications.some((p) => p.isMock) ? " (simulated)" : ""}.`);
        r.warnings.forEach((w) => toast.warning(w));
        onDone(r.post);
      } else {
        let iso: string;
        try {
          iso = zonedTimeToUtc(local, timeZone).toISOString();
        } catch {
          setBusy(false);
          return toast.error("Choose a date and time");
        }
        const r = await apiFetch<{ post: PostDto; warnings: string[]; skipped: string[]; occurrences: number }>(`/api/v1/posts/${post.id}/schedule`, {
          method: "POST",
          body: { scheduledAt: iso, accountIds: selected, recurrence: recurrence ? { frequency: recurrence, count } : null },
        });
        toast.success(
          r.occurrences > 1
            ? `Scheduled ${r.occurrences} occurrences, first on ${formatInZone(r.post.scheduledAt, timeZone)}`
            : `Scheduled for ${formatInZone(r.post.scheduledAt, timeZone)}`,
        );
        r.skipped.forEach((s) => toast.info(s));
        r.warnings.forEach((w) => toast.warning(w));
        onDone(r.post);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogTitle>{mode === "publish" ? "Publish now" : "Schedule post"}</DialogTitle>
        <DialogDescription>
          {mode === "publish" ? "Publishes immediately to the selected accounts." : `Times are in ${timeZone}. The background scheduler publishes when it's due.`}
        </DialogDescription>

        <div className="mt-5 space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Accounts</legend>
            {brandAccounts.length === 0 && <p className="text-sm text-muted-foreground">This brand has no connected accounts. Connect one on the Social Accounts page.</p>}
            <div className="space-y-2">
              {brandAccounts.map((a) => {
                const live = alreadyLive.has(a.id);
                const usable = usableAccount(a) && !live;
                return (
                  <label
                    key={a.id}
                    className={cn("flex items-center gap-3 rounded-xl border p-3 text-sm", usable ? "cursor-pointer hover:bg-slate-50" : "cursor-not-allowed opacity-60")}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                      disabled={!usable}
                      checked={selected.includes(a.id)}
                      onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))}
                    />
                    <PlatformIcon platform={a.platform} withBg />
                    <span className="min-w-0 flex-1 truncate font-medium">{a.name}</span>
                    {a.isMock && <SimulatedBadge label="Simulated" />}
                    {live ? (
                      <Badge variant="success">Already published</Badge>
                    ) : !usableAccount(a) ? (
                      <Badge variant="danger">Reconnect needed</Badge>
                    ) : !a.publishEnabled ? (
                      <Badge variant="outline">Off by default</Badge>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {mode === "schedule" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="schedule-at">Date and time ({timeZone})</Label>
                <Input id="schedule-at" type="datetime-local" value={local} onChange={(e) => setLocal(e.target.value)} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="schedule-repeat" className="inline-flex items-center gap-1">
                    <Repeat className="h-3.5 w-3.5" /> Repeat
                  </Label>
                  <NativeSelect id="schedule-repeat" value={recurrence} onChange={(e) => setRecurrence(e.target.value as typeof recurrence)}>
                    <option value="">Does not repeat</option>
                    <option value="DAILY">Daily</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                  </NativeSelect>
                </div>
                {recurrence && (
                  <div className="space-y-1.5">
                    <Label htmlFor="schedule-count">Number of posts</Label>
                    <NativeSelect id="schedule-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>
                      {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                        <option key={n} value={n}>
                          {n} times
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                )}
              </div>
              {recurrence && (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Each repeat becomes its own scheduled post with the same approved content, so you can move or cancel one without touching the others.
                </p>
              )}
            </>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || selected.length === 0}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "publish" ? `Publish to ${selected.length}` : "Schedule"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
