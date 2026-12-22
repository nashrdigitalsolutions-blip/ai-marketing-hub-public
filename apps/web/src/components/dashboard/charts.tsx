"use client";

import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompact, formatCurrency } from "@aimh/shared";
import { cn } from "@/lib/utils";

// Validated reference palette (dataviz skill): categorical slot 1 (blue) and 2 (orange).
const SERIES_1 = "#257de0";
const SERIES_2 = "#f47230";
const GRID = "#e8ebf0";
const AXIS = "#8b93a1";

const shortDate = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en", { month: "short", day: "numeric" });

function ChartTooltip({
  active,
  payload,
  label,
  format,
  name,
}: {
  active?: boolean;
  payload?: { value: number; color?: string; payload?: Record<string, unknown> }[];
  label?: string;
  format: (n: number) => string;
  name: string;
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0]!;
  return (
    <div className="rounded-lg border border-border bg-white px-3 py-2 text-xs shadow-card-hover">
      <div className="mb-1 font-medium text-slate-900">{label && /^\d{4}-/.test(label) ? shortDate(label) : label}</div>
      <div className="flex items-center gap-2 text-slate-600">
        <span className="h-2 w-2 rounded-full" style={{ background: p.color ?? SERIES_1 }} />
        {name}
        <span className="ml-3 font-semibold tabular-nums text-slate-900">{format(Number(p.value))}</span>
      </div>
    </div>
  );
}

function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-secondary p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition",
            value === o.value ? "bg-white text-slate-900 shadow-sm" : "text-muted-foreground hover:text-slate-700",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface SeriesRow {
  date: string;
  reach: number;
  impressions: number;
  engagement: number;
  leads: number;
  spend: number;
  adLeads: number;
}

type PerfMetric = "reach" | "engagement" | "impressions";
const PERF_LABEL: Record<PerfMetric, string> = { reach: "Reach", engagement: "Engagements", impressions: "Impressions" };

/** Organic performance over time — one metric at a time, one axis. */
export function PerformanceChart({ data }: { data: SeriesRow[] }) {
  const [metric, setMetric] = useState<PerfMetric>("reach");
  const total = useMemo(() => data.reduce((a, r) => a + r[metric], 0), [data, metric]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[26px] font-semibold tabular-nums tracking-tight">{formatCompact(total)}</div>
          <div className="text-xs text-muted-foreground">Total {PERF_LABEL[metric].toLowerCase()} in period</div>
        </div>
        <Segmented
          value={metric}
          onChange={setMetric}
          options={(Object.keys(PERF_LABEL) as PerfMetric[]).map((k) => ({ value: k, label: PERF_LABEL[k] }))}
        />
      </div>
      <div className="h-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -8 }}>
            <defs>
              <linearGradient id="perfFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES_1} stopOpacity={0.22} />
                <stop offset="100%" stopColor={SERIES_1} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} strokeDasharray="0" vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} minTickGap={28} />
            <YAxis tickFormatter={(v) => formatCompact(v)} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={48} />
            <Tooltip
              cursor={{ stroke: "#94a3b8", strokeWidth: 1, strokeDasharray: "3 3" }}
              content={<ChartTooltip name={PERF_LABEL[metric]} format={(n) => n.toLocaleString()} />}
            />
            <Area
              type="monotone"
              dataKey={metric}
              stroke={SERIES_1}
              strokeWidth={2}
              fill="url(#perfFill)"
              activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
              animationDuration={500}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Daily bars for a single measure (leads or ad spend). */
export function DailyBars({ data, metric, color = SERIES_1, currency }: { data: SeriesRow[]; metric: "leads" | "spend"; color?: string; currency?: string }) {
  const fmt = metric === "spend" ? (n: number) => formatCurrency(n, currency) : (n: number) => n.toLocaleString();
  return (
    <div className="h-[180px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: -8 }} barCategoryGap={2}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} minTickGap={36} />
          <YAxis
            tickFormatter={(v) => (metric === "spend" ? formatCompact(v) : String(v))}
            tick={{ fontSize: 11, fill: AXIS }}
            tickLine={false}
            axisLine={false}
            width={44}
            allowDecimals={false}
          />
          <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<ChartTooltip name={metric === "spend" ? "Ad spend" : "New leads"} format={fmt} />} />
          <Bar dataKey={metric} fill={color} radius={[4, 4, 0, 0]} maxBarSize={14} animationDuration={500} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const FUNNEL_LABEL: Record<string, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  PROPOSAL: "Proposal",
  WON: "Won",
  LOST: "Lost",
};

/** Lead pipeline by status — single hue, direct-labelled counts. */
export function LeadFunnel({ data }: { data: { status: string; count: number }[] }) {
  const rows = data.map((d) => ({ ...d, label: FUNNEL_LABEL[d.status] ?? d.status }));
  return (
    <div className="h-[220px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 36, bottom: 0, left: 0 }} barCategoryGap={6}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="label" tick={{ fontSize: 12, fill: "#475569" }} tickLine={false} axisLine={false} width={78} />
          <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<ChartTooltip name="Leads" format={(n) => n.toLocaleString()} />} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={22} animationDuration={500}>
            {rows.map((r) => (
              <Cell key={r.status} fill={r.status === "LOST" ? "#c5ccd6" : SERIES_1} />
            ))}
            <LabelList dataKey="count" position="right" style={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type BrandMetric = "reach" | "engagement" | "leads" | "spend";
const BRAND_LABEL: Record<BrandMetric, string> = { reach: "Reach", engagement: "Engagement", leads: "Leads", spend: "Ad spend" };

/** Brand comparison — one measure at a time, brands named on the axis. */
export function BrandComparison({
  data,
  currency,
}: {
  data: { brandId: string; name: string; reach: number; engagement: number; leads: number; spend: number }[];
  currency: string;
}) {
  const [metric, setMetric] = useState<BrandMetric>("reach");
  const fmt = metric === "spend" ? (n: number) => formatCurrency(n, currency) : (n: number) => formatCompact(n);
  const rows = [...data].sort((a, b) => b[metric] - a[metric]);
  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Segmented value={metric} onChange={setMetric} options={(Object.keys(BRAND_LABEL) as BrandMetric[]).map((k) => ({ value: k, label: BRAND_LABEL[k] }))} />
      </div>
      <div style={{ height: Math.max(180, rows.length * 64) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap={8}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 12, fill: "#475569" }} tickLine={false} axisLine={false} width={112} />
            <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<ChartTooltip name={BRAND_LABEL[metric]} format={fmt} />} />
            <Bar dataKey={metric} fill={metric === "spend" ? SERIES_2 : SERIES_1} radius={[0, 4, 4, 0]} maxBarSize={22} animationDuration={500}>
              <LabelList dataKey={metric} position="right" formatter={(v: unknown) => fmt(Number(v))} style={{ fontSize: 12, fill: "#0f172a", fontWeight: 600 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export const CHART_COLORS = { SERIES_1, SERIES_2 };
