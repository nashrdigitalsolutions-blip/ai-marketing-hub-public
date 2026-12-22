"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Bot, CheckCircle2, ListChecks, Loader2, RefreshCw, ScrollText, Sparkles, TrendingUp } from "lucide-react";
import { formatCompact } from "@aimh/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import type { ReportDto } from "@/lib/services/analytics";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type Period = "DAILY" | "WEEKLY" | "MONTHLY";
const PERIODS: { key: Period; label: string }[] = [
  { key: "DAILY", label: "Daily" },
  { key: "WEEKLY", label: "Weekly" },
  { key: "MONTHLY", label: "Monthly" },
];

const money = (n: number, c: string) => `${c} ${Math.round(n).toLocaleString("en-US")}`;

/** AI marketing reports: pick a period, read the summary, regenerate. */
export function ReportsPanel({ initial, brandId, brandName, canGenerate, openId }: { initial: ReportDto[]; brandId: string | null; brandName: string | null; canGenerate: boolean; openId: string | null }) {
  const [reports, setReports] = React.useState(initial);
  const initialReport = initial.find((r) => r.id === openId) ?? initial.find((r) => r.period === "DAILY") ?? initial[0] ?? null;
  const [period, setPeriod] = React.useState<Period>((initialReport?.period as Period) ?? "DAILY");
  const [selectedId, setSelectedId] = React.useState<string | null>(initialReport?.id ?? null);
  const [busy, setBusy] = React.useState(false);

  const ofPeriod = reports.filter((r) => r.period === period);
  const report = ofPeriod.find((r) => r.id === selectedId) ?? ofPeriod[0] ?? null;

  async function generate() {
    setBusy(true);
    try {
      const r = await apiFetch<{ report: ReportDto }>("/api/v1/reports", { method: "POST", body: { period, brandId, useAi: true } });
      setReports((prev) => [r.report, ...prev.filter((x) => x.id !== r.report.id)].sort((a, b) => b.periodStart.localeCompare(a.periodStart)));
      setSelectedId(r.report.id);
      if (r.report.aiNotice) toast.info(r.report.aiNotice);
      else toast.success(r.report.generatedBy === "ai" ? "Report written with the local AI model." : "Report ready.");
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b bg-gradient-to-r from-indigo-50/70 to-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-semibold text-slate-900">AI marketing report</h2>
            <p className="text-xs text-muted-foreground">Written by the Analytics agent from your own numbers{brandName ? ` · ${brandName}` : " · all brands"}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-slate-100 p-1">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                onClick={() => {
                  setPeriod(p.key);
                  setSelectedId(null);
                }}
                className={cn("rounded-md px-3 py-1 text-sm font-medium transition", period === p.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
              >
                {p.label}
              </button>
            ))}
          </div>
          {ofPeriod.length > 1 && (
            <select value={report?.id ?? ""} onChange={(e) => setSelectedId(e.target.value)} className="h-9 rounded-md border bg-white px-2 text-sm" aria-label="Report date">
              {ofPeriod.map((r) => (
                <option key={r.id} value={r.id}>
                  {new Date(r.periodStart).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                </option>
              ))}
            </select>
          )}
          {canGenerate && (
            <Button size="sm" onClick={() => void generate()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} {report ? "Regenerate" : "Generate"}
            </Button>
          )}
        </div>
      </div>

      {!report ? (
        <div className="grid place-items-center px-6 py-12 text-center">
          <ScrollText className="h-8 w-8 text-slate-300" />
          <p className="mt-3 font-medium text-slate-900">No {period.toLowerCase()} report yet</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            The Daily Marketing Report workflow writes one every morning. {canGenerate ? "You can also generate one now." : "Ask a manager to generate one."}
          </p>
        </div>
      ) : (
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-slate-900">{report.title}</h3>
            {report.simulated && <SimulatedBadge label="Includes simulated data" />}
            <Badge variant={report.generatedBy === "ai" ? "default" : "secondary"}>
              <Bot /> {report.generatedBy === "ai" ? `AI summary (${report.aiModel ?? "Ollama"})` : "Rules-based summary"}
            </Badge>
            <span className="text-xs text-muted-foreground">updated {new Date(report.updatedAt).toLocaleString()}</span>
          </div>

          <p className="rounded-xl bg-slate-50 px-4 py-3 text-[15px] font-medium text-slate-900">{report.headline}</p>
          {report.narrative && <p className="text-sm leading-relaxed text-slate-700">{report.narrative}</p>}
          {report.aiNotice && <p className="text-xs text-muted-foreground">{report.aiNotice}</p>}

          <div className="grid gap-3 lg:grid-cols-3">
            <FindingList title="Highlights" icon={TrendingUp} tone="emerald" items={report.highlights} empty="No standout improvements." />
            <FindingList title="Concerns" icon={AlertTriangle} tone="rose" items={report.concerns} empty="Nothing worrying." />
            <FindingList title="Recommended actions" icon={ListChecks} tone="indigo" items={report.actions} empty="No action needed." />
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 lg:grid-cols-6">
            <Mini label="Posts" value={String(report.metrics.publishing.published)} />
            <Mini label="Reach" value={formatCompact(report.metrics.social.reach)} />
            <Mini label="New leads" value={String(report.metrics.leads.newLeads)} />
            <Mini label="Deals won" value={String(report.metrics.leads.wonDeals)} />
            <Mini label="Ad spend" value={money(report.metrics.ads.spend, report.metrics.currency)} />
            <Mini label="Pending approvals" value={String(report.metrics.approvals.pending)} />
          </div>

          {(report.sections.topPosts.length > 0 || report.sections.campaigns.length > 0) && (
            <div className="grid gap-3 lg:grid-cols-2">
              {report.sections.topPosts.length > 0 && (
                <div className="rounded-xl border p-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Top posts</p>
                  <ul className="space-y-1.5 text-sm">
                    {report.sections.topPosts.map((p, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="truncate text-slate-800">
                          {p.title} <span className="text-xs text-muted-foreground">· {p.account}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-slate-600">{formatCompact(p.reach)} reach</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {report.sections.campaigns.length > 0 && (
                <div className="rounded-xl border p-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Campaigns</p>
                  <ul className="space-y-1.5 text-sm">
                    {report.sections.campaigns.map((c, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="truncate text-slate-800">{c.name}</span>
                        <span className="shrink-0 tabular-nums text-slate-600">
                          {money(c.spend, report.metrics.currency)} · {c.leads} leads
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

const TONE = { emerald: "text-emerald-600", rose: "text-rose-600", indigo: "text-indigo-600" } as const;

function FindingList({ title, icon: Icon, tone, items, empty }: { title: string; icon: typeof CheckCircle2; tone: keyof typeof TONE; items: string[]; empty: string }) {
  return (
    <div className="rounded-xl border p-3">
      <p className={cn("mb-2 flex items-center gap-1.5 text-sm font-semibold", TONE[tone])}>
        <Icon className="h-4 w-4" /> {title}
      </p>
      {items.length ? (
        <ul className="space-y-1.5 text-sm text-slate-700">
          {items.map((t) => (
            <li key={t} className="flex gap-2">
              <span className={cn("mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-current", TONE[tone])} />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}
