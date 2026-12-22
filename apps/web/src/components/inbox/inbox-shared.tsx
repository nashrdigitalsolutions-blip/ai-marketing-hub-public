"use client";

import { AlertTriangle, Bot, CheckCheck, Clock, Hand, MessageCircle, MessagesSquare, ShieldAlert, UserRound } from "lucide-react";
import { INBOX_CHANNEL_LABELS, type InboxChannelValue } from "@aimh/shared";
import type { ConversationDetail, ConversationListItem } from "@/lib/services/inbox";
import { PlatformIcon } from "@/components/platform-icon";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type { ConversationDetail, ConversationListItem };
export type DetailMessage = ConversationDetail["messages"][number];

export const INTENT_LABELS: Record<string, string> = {
  greeting: "Greeting",
  price_inquiry: "Price",
  availability: "Availability",
  shipping_inquiry: "Delivery",
  product_question: "Product question",
  buying_intent: "Buying intent",
  buying: "Buying intent",
  faq: "FAQ",
  order_status: "Order status",
  complaint: "Complaint",
  refund_request: "Refund",
  discount_request: "Discount request",
  private_reply: "Private reply",
  spam: "Spam",
  other: "Other",
};

const INTENT_TONE: Record<string, "danger" | "warning" | "success" | "info" | "secondary"> = {
  complaint: "danger",
  refund_request: "danger",
  order_status: "warning",
  buying_intent: "success",
  price_inquiry: "success",
  availability: "success",
  discount_request: "warning",
  spam: "secondary",
};

export function IntentBadge({ intent, className }: { intent: string | null | undefined; className?: string }) {
  if (!intent) return null;
  return (
    <Badge variant={INTENT_TONE[intent] ?? "info"} className={className}>
      {INTENT_LABELS[intent] ?? intent.replace(/_/g, " ")}
    </Badge>
  );
}

export const STATUS_META: Record<string, { label: string; variant: "info" | "warning" | "danger" | "success"; icon: typeof Clock }> = {
  OPEN: { label: "Open", variant: "info", icon: MessageCircle },
  PENDING: { label: "Awaiting approval", variant: "warning", icon: Clock },
  ESCALATED: { label: "Escalated", variant: "danger", icon: ShieldAlert },
  RESOLVED: { label: "Resolved", variant: "success", icon: CheckCheck },
};

export function ConversationStatusBadge({ status }: { status: string }) {
  const m = STATUS_META[status] ?? STATUS_META.OPEN!;
  const Icon = m.icon;
  return (
    <Badge variant={m.variant}>
      <Icon /> {m.label}
    </Badge>
  );
}

export function ModeBadge({ mode }: { mode: string }) {
  return mode === "AI" ? (
    <Badge variant="default" title="The AI support agent answers this conversation">
      <Bot /> AI mode
    </Badge>
  ) : (
    <Badge variant="secondary" title="A team member handles this conversation; the AI does not reply">
      <Hand /> Human mode
    </Badge>
  );
}

export function ChannelLabel({ channel, className }: { channel: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs text-muted-foreground", className)}>
      <PlatformIcon platform={channel} className="h-3.5 w-3.5" />
      {INBOX_CHANNEL_LABELS[channel as InboxChannelValue] ?? channel}
      {channel.endsWith("COMMENT") ? <MessagesSquare className="h-3 w-3" aria-hidden /> : null}
    </span>
  );
}

export function displayName(c: { name: string | null; username: string | null }) {
  return c.name || (c.username ? `@${c.username}` : "Customer");
}

export function initials(name: string) {
  const parts = name.replace(/^@/, "").split(/[\s._]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

const AVATAR_COLORS = ["bg-indigo-100 text-indigo-700", "bg-pink-100 text-pink-700", "bg-emerald-100 text-emerald-700", "bg-amber-100 text-amber-800", "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700"];

export function CustomerAvatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        AVATAR_COLORS[h % AVATAR_COLORS.length],
        size === "sm" ? "h-8 w-8 text-xs" : size === "lg" ? "h-14 w-14 text-lg" : "h-10 w-10 text-sm",
      )}
    >
      {name === "Customer" ? <UserRound className="h-4 w-4" /> : initials(name)}
    </span>
  );
}

/** "now", "5m", "3h", "2d", or a short date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "5m ago", "3d ago", "just now" — or a plain date ("30 Nov") once it is over a week old. */
export function agoLabel(iso: string, now = Date.now()): string {
  const t = timeAgo(iso, now);
  if (t === "now") return "just now";
  return /^\d+[mhd]$/.test(t) ? `${t} ago` : t;
}

export function formatTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function durationLeft(iso: string, now = Date.now()): string {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "closed";
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

export function ConfidenceChip({ value }: { value: number | null | undefined }) {
  if (value == null) return null;
  const pct = Math.round(value * 100);
  return (
    <span
      title="How sure the AI is that this reply is correct, using only brand knowledge"
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-px text-[10.5px] font-semibold tabular-nums",
        pct >= 85 ? "bg-emerald-50 text-emerald-700" : pct >= 60 ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700",
      )}
    >
      {pct}% confident
    </span>
  );
}

export function FlagList({ flags }: { flags: string[] }) {
  if (!flags.length) return null;
  return (
    <ul className="mt-2 space-y-1">
      {flags.map((f) => (
        <li key={f} className="flex items-start gap-1.5 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {f}
        </li>
      ))}
    </ul>
  );
}

export const REPLY_LIMITS: Record<string, number> = { MESSENGER: 2000, INSTAGRAM_DM: 1000, FACEBOOK_COMMENT: 2000, INSTAGRAM_COMMENT: 2000 };
