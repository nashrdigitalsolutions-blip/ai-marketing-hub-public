"use client";

import { ArrowDownRight, ArrowUpRight, CheckCircle2, CircleAlert, CircleDot, Info, OctagonAlert } from "lucide-react";
import { AD_OBJECTIVE_LABELS } from "@aimh/shared";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const CAMPAIGN_STATUS: Record<string, { label: string; variant: BadgeProps["variant"] }> = {
  ACTIVE: { label: "Active", variant: "success" },
  PAUSED: { label: "Paused", variant: "secondary" },
  DRAFT: { label: "Draft", variant: "outline" },
  PENDING_APPROVAL: { label: "Awaiting approval", variant: "warning" },
  COMPLETED: { label: "Completed", variant: "info" },
  ARCHIVED: { label: "Archived", variant: "secondary" },
};

export function CampaignStatusBadge({ status }: { status: string }) {
  const s = CAMPAIGN_STATUS[status] ?? { label: status, variant: "secondary" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

export const objectiveLabel = (o: string) => AD_OBJECTIVE_LABELS[o] ?? o.replace(/^OUTCOME_/, "").toLowerCase();

export function HealthBadge({ score, className }: { score: number | null; className?: string }) {
  if (score === null) return <span className={cn("text-xs text-muted-foreground", className)}>—</span>;
  const tone = score >= 75 ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : score >= 50 ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-red-50 text-red-700 ring-red-200";
  return (
    <span className={cn("inline-flex h-6 min-w-9 items-center justify-center rounded-full px-2 text-xs font-semibold tabular-nums ring-1 ring-inset", tone, className)} title="Health score (0-100) from the rules-based analysis">
      {score}
    </span>
  );
}

/** Period-over-period change. `invert` for costs, where down is good. */
export function ChangeHint({ pct, invert, days }: { pct: number | null; invert?: boolean; days: number }) {
  if (pct === null) return <span>No data for the previous {days} days</span>;
  const up = pct > 0;
  const good = pct === 0 ? null : invert ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("inline-flex items-center font-medium", good === null ? "text-slate-500" : good ? "text-emerald-600" : "text-red-600")}>
        {pct !== 0 && <Icon className="h-3.5 w-3.5" />}
        {Math.abs(pct)}%
      </span>
      vs prior {days}d
    </span>
  );
}

const SEVERITY = {
  good: { icon: CheckCircle2, cls: "text-emerald-600" },
  info: { icon: Info, cls: "text-sky-600" },
  warning: { icon: CircleAlert, cls: "text-amber-600" },
  critical: { icon: OctagonAlert, cls: "text-red-600" },
} as const;

export function FindingRow({ severity, title, detail }: { severity: string; title: string; detail: string }) {
  const s = SEVERITY[severity as keyof typeof SEVERITY] ?? { icon: CircleDot, cls: "text-slate-500" };
  const Icon = s.icon;
  return (
    <li className="flex gap-2.5 py-2">
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", s.cls)} />
      <div>
        <p className="text-sm font-medium text-slate-800">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}

export const fmtPct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n.toFixed(2)}%`);
export const fmtInt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-US"));
