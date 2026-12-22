"use client";

import {
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  Flame,
  Handshake,
  ListTodo,
  type LucideIcon,
  MessageSquareText,
  Plus,
  Snowflake,
  Sparkles,
  StickyNote,
  Sun,
  TrendingUp,
  UserCheck,
} from "lucide-react";
import { LEAD_SOURCE_LABELS, LEAD_STATUS_LABELS, STAGE_LABELS, type LeadSourceName, type LeadStatusName, type StageName } from "@aimh/shared";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { LeadDetail, LeadListItem, OpportunityDto, TaskDto } from "@/lib/services/crm";

export type { LeadDetail, LeadListItem, OpportunityDto, TaskDto };

export interface TeamMember {
  id: string;
  name: string;
}
export interface BrandLite {
  id: string;
  name: string;
  primaryColor: string | null;
}
export interface ProductLite {
  id: string;
  name: string;
  brandId: string;
  price: number;
  currency: string;
}

export const CATEGORY_META: Record<string, { label: string; icon: LucideIcon; className: string; dot: string }> = {
  HOT: { label: "Hot", icon: Flame, className: "bg-red-50 text-red-700 border-red-100", dot: "bg-red-500" },
  WARM: { label: "Warm", icon: Sun, className: "bg-amber-50 text-amber-700 border-amber-100", dot: "bg-amber-500" },
  COLD: { label: "Cold", icon: Snowflake, className: "bg-sky-50 text-sky-700 border-sky-100", dot: "bg-sky-500" },
};

export function CategoryBadge({ category, className }: { category: string; className?: string }) {
  const m = CATEGORY_META[category] ?? CATEGORY_META.COLD!;
  const Icon = m.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4", m.className, className)}>
      <Icon className="h-3 w-3" />
      {m.label}
    </span>
  );
}

/** Score pill: the number with a ring coloured by category. */
export function ScoreBadge({ score, category, size = "md" }: { score: number; category: string; size?: "md" | "lg" }) {
  const color = category === "HOT" ? "#ef4444" : category === "WARM" ? "#f59e0b" : "#0ea5e9";
  const dim = size === "lg" ? 56 : 36;
  const r = dim / 2 - 3;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: dim, height: dim }} title={`Lead score ${score}/100`}>
      <svg width={dim} height={dim} className="-rotate-90" aria-hidden>
        <circle cx={dim / 2} cy={dim / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={3} />
        <circle cx={dim / 2} cy={dim / 2} r={r} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <span className={cn("absolute font-semibold tabular-nums text-slate-800", size === "lg" ? "text-base" : "text-xs")}>{score}</span>
      <span className="sr-only">Lead score {score} out of 100</span>
    </span>
  );
}

const STATUS_VARIANT: Record<LeadStatusName, BadgeProps["variant"]> = {
  NEW: "info",
  CONTACTED: "secondary",
  QUALIFIED: "default",
  PROPOSAL: "warning",
  WON: "success",
  LOST: "danger",
};

export function LeadStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant={STATUS_VARIANT[status as LeadStatusName] ?? "secondary"} className={className}>
      {LEAD_STATUS_LABELS[status as LeadStatusName] ?? status}
    </Badge>
  );
}

export function sourceLabel(source: string) {
  return LEAD_SOURCE_LABELS[source as LeadSourceName] ?? source;
}

export function stageLabel(stage: string) {
  return STAGE_LABELS[stage as StageName] ?? stage;
}

export const STAGE_STYLE: Record<string, { bar: string; soft: string }> = {
  DISCOVERY: { bar: "bg-sky-500", soft: "bg-sky-50" },
  PROPOSAL: { bar: "bg-indigo-500", soft: "bg-indigo-50" },
  NEGOTIATION: { bar: "bg-amber-500", soft: "bg-amber-50" },
  WON: { bar: "bg-emerald-500", soft: "bg-emerald-50" },
  LOST: { bar: "bg-slate-400", soft: "bg-slate-50" },
};

export function money(value: number, currency = "PKR", compact = false) {
  if (compact && value >= 100_000) {
    return `${currency} ${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
  }
  return `${currency} ${Math.round(value).toLocaleString("en-US")}`;
}

/** "Overdue · 2d", "Today 15:00", "Tomorrow 10:00" or a date, in the workspace timezone. */
export function dueLabel(iso: string | null, timeZone: string, now = new Date()): { text: string; tone: "overdue" | "today" | "soon" | "later" | "none" } {
  if (!iso) return { text: "No follow-up", tone: "none" };
  const d = new Date(iso);
  const key = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  const today = key(now);
  const target = key(d);
  const dayMs = 86_400_000;
  const diffDays = Math.round((Date.parse(target) - Date.parse(today)) / dayMs);
  if (d.getTime() < now.getTime() && diffDays < 0) return { text: `Overdue · ${-diffDays}d`, tone: "overdue" };
  if (diffDays === 0) return { text: d.getTime() < now.getTime() ? `Due ${time}` : `Today ${time}`, tone: d.getTime() < now.getTime() ? "overdue" : "today" };
  if (diffDays === 1) return { text: `Tomorrow ${time}`, tone: "soon" };
  return { text: new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(d), tone: diffDays <= 7 ? "soon" : "later" };
}

export const DUE_TONE: Record<string, string> = {
  overdue: "text-red-600",
  today: "text-amber-700",
  soon: "text-slate-700",
  later: "text-muted-foreground",
  none: "text-muted-foreground",
};

export const ACTIVITY_META: Record<string, { icon: LucideIcon; className: string }> = {
  CREATED: { icon: Plus, className: "bg-indigo-50 text-indigo-600" },
  NOTE: { icon: StickyNote, className: "bg-yellow-50 text-yellow-700" },
  STATUS_CHANGE: { icon: ArrowRightLeft, className: "bg-violet-50 text-violet-600" },
  SCORE_CHANGE: { icon: TrendingUp, className: "bg-rose-50 text-rose-600" },
  ASSIGNMENT: { icon: UserCheck, className: "bg-sky-50 text-sky-600" },
  AI_UPDATE: { icon: Sparkles, className: "bg-fuchsia-50 text-fuchsia-600" },
  MESSAGE: { icon: MessageSquareText, className: "bg-emerald-50 text-emerald-600" },
  TASK: { icon: ListTodo, className: "bg-amber-50 text-amber-700" },
  OPPORTUNITY: { icon: Handshake, className: "bg-teal-50 text-teal-700" },
};

export function ActorChip({ actorType, actorName }: { actorType: string; actorName: string | null }) {
  if (actorType === "AI") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fuchsia-700">
        <Bot className="h-3 w-3" /> Lead agent
      </span>
    );
  }
  if (actorType === "SYSTEM") return <span className="text-[11px] font-medium text-slate-500">Automation</span>;
  return <span className="text-[11px] font-medium text-slate-600">{actorName ?? "Team"}</span>;
}

export function TaskSourceBadge({ source }: { source: string }) {
  if (source === "AI")
    return (
      <Badge variant="secondary" className="bg-fuchsia-50 text-fuchsia-700">
        <Sparkles /> AI
      </Badge>
    );
  if (source === "AUTOMATION") return <Badge variant="secondary">Automation</Badge>;
  return null;
}

export function PriorityDot({ priority }: { priority: number }) {
  const cls = priority >= 3 ? "bg-red-500" : priority === 2 ? "bg-amber-500" : "bg-slate-300";
  return <span className={cn("inline-block h-2 w-2 shrink-0 rounded-full", cls)} title={["Low", "Low", "Medium", "High"][priority] + " priority"} />;
}

export function DoneIcon() {
  return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
}

/** Converts an ISO time to the value of a <input type="datetime-local"> in the workspace zone. */
export function toLocalInput(iso: string | null, timeZone: string) {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
}
