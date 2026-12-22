"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCompact } from "@aimh/shared";
import { cn } from "@/lib/utils";

const SERIES = "#257de0";
const GRID = "#e8ebf0";
const AXIS = "#8b93a1";
const shortDate = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en", { month: "short", day: "numeric" });

export interface AdTrendRow {
  date: string;
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  conversions: number;
  cpl: number | null;
}

type Metric = "spend" | "clicks" | "leads" | "cpl";
const LABEL: Record<Metric, string> = { spend: "Spend", clicks: "Clicks", leads: "Leads", cpl: "Cost per lead" };

export function money(n: number | null | undefined, currency: string, digits = 0) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${currency} ${n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;
}

/** Ad performance over time: one metric at a time, one axis. */
export function AdTrendChart({ data, currency }: { data: AdTrendRow[]; currency: string }) {
  const [metric, setMetric] = useState<Metric>("spend");
  const fmt = (n: number) => (metric === "spend" || metric === "cpl" ? money(n, currency, metric === "cpl" ? 0 : 0) : n.toLocaleString("en-US"));
  const headline = useMemo(() => {
    if (metric === "cpl") {
      const spend = data.reduce((a, r) => a + r.spend, 0);
      const leads = data.reduce((a, r) => a + r.leads, 0);
      return leads ? money(spend / leads, currency) : "—";
    }
    const total = data.reduce((a, r) => a + r[metric], 0);
    return metric === "spend" ? money(total, currency) : total.toLocaleString("en-US");
  }, [data, metric, currency]);
  const empty = data.every((r) => r.spend === 0 && r.impressions === 0);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[26px] font-semibold tabular-nums tracking-tight">{headline}</div>
          <div className="text-xs text-muted-foreground">{metric === "cpl" ? "Average cost per lead in period" : `Total ${LABEL[metric].toLowerCase()} in period`}</div>
        </div>
        <div className="inline-flex rounded-lg bg-secondary p-0.5" role="tablist" aria-label="Chart metric">
          {(Object.keys(LABEL) as Metric[]).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={metric === k}
              onClick={() => setMetric(k)}
              className={cn("rounded-md px-2.5 py-1 text-xs font-medium transition", metric === k ? "bg-white text-slate-900 shadow-sm" : "text-muted-foreground hover:text-slate-700")}
            >
              {LABEL[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="relative h-[240px]">
        {empty && <div className="absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground">No ad delivery in this period</div>}
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -4 }}>
            <defs>
              <linearGradient id="adFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES} stopOpacity={0.22} />
                <stop offset="100%" stopColor={SERIES} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} minTickGap={28} />
            <YAxis tickFormatter={(v) => formatCompact(v)} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={48} />
            <Tooltip
              cursor={{ stroke: "#94a3b8", strokeWidth: 1, strokeDasharray: "3 3" }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="rounded-lg border border-border bg-white px-3 py-2 text-xs shadow-card-hover">
                    <div className="mb-1 font-medium text-slate-900">{shortDate(String(label))}</div>
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="h-2 w-2 rounded-full" style={{ background: SERIES }} />
                      {LABEL[metric]}
                      <span className="ml-3 font-semibold tabular-nums text-slate-900">{payload[0]!.value === null ? "—" : fmt(Number(payload[0]!.value))}</span>
                    </div>
                  </div>
                ) : null
              }
            />
            <Area type="monotone" dataKey={metric} stroke={SERIES} strokeWidth={2} fill="url(#adFill)" connectNulls dot={false} activeDot={{ r: 4 }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
