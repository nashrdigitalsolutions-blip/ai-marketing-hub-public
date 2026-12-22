import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface KpiCardProps {
  label: string;
  value: string;
  icon: LucideIcon;
  tone?: "indigo" | "emerald" | "amber" | "rose" | "sky" | "violet";
  current?: number;
  previous?: number;
  /** For metrics where lower is better (e.g. cost per lead). */
  invert?: boolean;
  hint?: React.ReactNode;
}

const TONES: Record<NonNullable<KpiCardProps["tone"]>, string> = {
  indigo: "bg-indigo-50 text-indigo-600 ring-indigo-100",
  emerald: "bg-emerald-50 text-emerald-600 ring-emerald-100",
  amber: "bg-amber-50 text-amber-600 ring-amber-100",
  rose: "bg-rose-50 text-rose-600 ring-rose-100",
  sky: "bg-sky-50 text-sky-600 ring-sky-100",
  violet: "bg-violet-50 text-violet-600 ring-violet-100",
};

export function KpiCard({ label, value, icon: Icon, tone = "indigo", current, previous, invert, hint }: KpiCardProps) {
  let delta: number | null = null;
  if (current !== undefined && previous !== undefined && previous > 0) delta = (current - previous) / previous;
  const good = delta === null ? null : invert ? delta < 0 : delta > 0;

  return (
    <Card className="group p-5 transition-shadow duration-200 hover:shadow-card-hover">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[13px] font-medium text-muted-foreground">{label}</div>
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset", TONES[tone])}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      <div className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums text-slate-900">{value}</div>
      <div className="mt-1.5 flex min-h-5 items-center gap-2 text-xs">
        {delta !== null && (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium tabular-nums",
              Math.abs(delta) < 0.005 ? "bg-slate-100 text-slate-600" : good ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
            )}
          >
            {Math.abs(delta) < 0.005 ? <Minus className="h-3 w-3" /> : delta > 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {Math.abs(delta * 100).toFixed(1)}%
          </span>
        )}
        {hint && <span className="truncate text-muted-foreground">{hint}</span>}
      </div>
    </Card>
  );
}
