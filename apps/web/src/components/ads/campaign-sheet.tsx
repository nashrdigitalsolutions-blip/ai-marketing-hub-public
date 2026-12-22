"use client";

import * as React from "react";
import { toast } from "sonner";
import { Bot, Loader2, Pause, Play, RefreshCw, Rocket, Save, ShieldCheck, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import type { CampaignChangeResult, CampaignDetail } from "@/lib/services/ads";
import { apiFetch } from "@/lib/client-api";
import { AdCopyPanel, type ChosenCopy } from "./ad-copy-panel";
import { AdApprovalCard } from "./approval-card";
import { AdTrendChart, money } from "./ads-chart";
import { CampaignStatusBadge, FindingRow, fmtInt, fmtPct, HealthBadge, objectiveLabel } from "./ads-shared";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-white px-3 py-2.5">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

function resultToast(r: CampaignChangeResult) {
  if (r.outcome === "approval_requested") {
    toast.success(`${r.applied.length ? `${r.applied.join(", ")}. ` : ""}Sent for approval: an owner or admin has to approve more spend.`);
  } else {
    toast.success(`${r.changes.join(", ")}${r.simulated ? " (simulated)" : " — confirmed by Meta"}.`);
  }
}

export function CampaignSheet({
  campaignId,
  onClose,
  onChanged,
  can,
}: {
  campaignId: string | null;
  onClose: () => void;
  onChanged: () => void;
  can: { manage: boolean; decide: boolean };
}) {
  const [data, setData] = React.useState<CampaignDetail | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [budget, setBudget] = React.useState("");
  const [limit, setLimit] = React.useState("");

  const load = React.useCallback(async () => {
    if (!campaignId) return;
    setLoading(true);
    try {
      const d = await apiFetch<CampaignDetail>(`/api/v1/ads/campaigns/${campaignId}`);
      setData(d);
      setBudget(d.campaign.dailyBudget?.toString() ?? "");
      setLimit(d.campaign.budgetLimit?.toString() ?? "");
    } catch (err) {
      toast.error(errorText(err));
      onClose();
    } finally {
      setLoading(false);
    }
  }, [campaignId, onClose]);

  React.useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
      await load();
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const patch = (body: Record<string, unknown>) =>
    run(Object.keys(body).join(","), async () => resultToast(await apiFetch<CampaignChangeResult>(`/api/v1/ads/campaigns/${campaignId}`, { method: "PATCH", body })));
  const act = (type: string, proposedDailyBudget?: number) =>
    run(type, async () => resultToast(await apiFetch<CampaignChangeResult>(`/api/v1/ads/campaigns/${campaignId}/actions`, { method: "POST", body: { type, proposedDailyBudget } })));

  const c = data?.campaign;
  const pending = data?.approvals.find((a) => a.status === "PENDING");
  const live = c && (c.status === "ACTIVE" || c.status === "PAUSED");
  const budgetNum = Number(budget);
  const budgetChanged = c && budget !== "" && budgetNum > 0 && budgetNum !== c.dailyBudget;
  const budgetUp = budgetChanged && c.dailyBudget !== null && budgetNum > c.dailyBudget;
  const limitNum = limit === "" ? null : Number(limit);
  const limitChanged = c && limitNum !== c.budgetLimit && (limitNum === null || limitNum > 0);

  return (
    <Sheet open={!!campaignId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-slate-50 sm:max-w-2xl" closeClassName="text-slate-500 hover:text-slate-900 focus-visible:ring-primary/30" aria-describedby={undefined}>
        <SheetTitle className="sr-only">{c?.name ?? "Campaign"}</SheetTitle>
        {loading && !data ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : c && data ? (
          <div className="p-5 sm:p-6">
            <div className="pr-8">
              <div className="flex flex-wrap items-center gap-2">
                <CampaignStatusBadge status={c.status} />
                <HealthBadge score={c.healthScore} />
                {c.isMock && <SimulatedBadge />}
              </div>
              <h2 className="mt-2 text-lg font-semibold text-slate-900">{c.name}</h2>
              <p className="text-xs text-muted-foreground">
                {objectiveLabel(c.objective)} · {c.adAccount?.name ?? "No ad account"} · {c.brand?.name}
                {c.lastSyncedAt ? ` · synced ${new Date(c.lastSyncedAt).toLocaleString()}` : ""}
              </p>
            </div>

            {pending && (
              <div className="mt-4">
                <AdApprovalCard approval={pending} canDecide={can.decide} onDecided={() => void load().then(onChanged)} />
              </div>
            )}

            <Tabs defaultValue="performance" className="mt-5">
              <TabsList>
                <TabsTrigger value="performance">Performance</TabsTrigger>
                <TabsTrigger value="budget">Budget</TabsTrigger>
                <TabsTrigger value="copy">Ad copy</TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
              </TabsList>

              <TabsContent value="performance" className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Stat label="Spend (14 days)" value={money(c.metrics?.spend, c.currency)} />
                  <Stat label="Impressions" value={fmtInt(c.metrics?.impressions)} />
                  <Stat label="Clicks" value={fmtInt(c.metrics?.clicks)} />
                  <Stat label="CTR" value={fmtPct(c.metrics?.ctr)} />
                  <Stat label="CPC" value={money(c.metrics?.cpc, c.currency, 2)} />
                  <Stat label="CPM" value={money(c.metrics?.cpm, c.currency, 2)} />
                  <Stat label="Leads" value={fmtInt(c.metrics?.leads)} />
                  <Stat label="Cost per lead" value={money(c.metrics?.cpl, c.currency)} />
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <AdTrendChart data={data.daily.map((d) => ({ ...d }))} currency={c.currency} />
                </div>

                <div className="rounded-xl border bg-white p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Bot className="h-4 w-4 text-primary" /> Ads agent analysis
                    </h3>
                    {can.manage && live && (
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => run("analyze", async () => void (await apiFetch(`/api/v1/ads/campaigns/${c.id}/analyze`, { method: "POST" })))}>
                        {busy === "analyze" ? <Loader2 className="animate-spin" /> : <RefreshCw />} Re-run
                      </Button>
                    )}
                  </div>
                  {data.analysis ? (
                    <>
                      <p className="mt-2 text-sm text-slate-700">{data.analysis.summary}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">Rules-based, from the stored metrics{data.analysis.simulated ? " (simulated data)" : ""}. The agent only recommends; spend increases need approval.</p>
                      <ul className="mt-2 divide-y">{data.analysis.findings.map((f) => <FindingRow key={f.code} {...f} />)}</ul>
                      <div className="mt-3 space-y-2">
                        {data.analysis.recommendations.map((r, i) => (
                          <div key={i} className="flex flex-col gap-2 rounded-lg bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                              <p className="text-sm font-medium text-slate-900">{r.title}</p>
                              <p className="text-xs text-muted-foreground">{r.reason}</p>
                            </div>
                            {can.manage && r.type !== "KEEP" && r.type !== "REFRESH_CREATIVE" && live && !pending && (
                              <Button size="sm" variant={r.needsApproval ? "outline" : "default"} disabled={busy !== null} onClick={() => act(r.type, r.proposedDailyBudget)} className="shrink-0">
                                {busy === r.type && <Loader2 className="animate-spin" />}
                                {r.needsApproval ? "Request approval" : "Apply"}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">{c.status === "DRAFT" ? "Drafts are analysed once they run." : "No analysis yet — sync the ad account."}</p>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="budget" className="mt-4 space-y-4">
                <div className="rounded-xl border bg-white p-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="cs-budget">Daily budget ({c.currency})</Label>
                      <Input id="cs-budget" type="number" min={1} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} disabled={!can.manage || !!pending || c.status === "PENDING_APPROVAL"} className="mt-1.5" />
                      <p className="mt-1 text-xs text-muted-foreground">
                        {data.maxDailyBudget !== null ? `Most allowed now: ${money(data.maxDailyBudget, c.currency)}` : "No limit set"}
                        {budgetUp && " · raising it needs approval"}
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="cs-limit">Budget limit per day ({c.currency})</Label>
                      <Input id="cs-limit" type="number" min={1} step="any" value={limit} onChange={(e) => setLimit(e.target.value)} disabled={!can.decide} placeholder="No limit" className="mt-1.5" />
                      <p className="mt-1 text-xs text-muted-foreground">{can.decide ? "Hard cap for every change and recommendation." : "Only owners and admins can change it."}</p>
                    </div>
                  </div>
                  {can.manage && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" disabled={busy !== null || (!budgetChanged && !limitChanged)} onClick={() => patch({ ...(budgetChanged ? { dailyBudget: budgetNum } : {}), ...(limitChanged ? { budgetLimit: limitNum } : {}) })}>
                        {busy?.includes("dailyBudget") || busy?.includes("budgetLimit") ? <Loader2 className="animate-spin" /> : <Save />} {budgetUp ? "Request increase" : "Save"}
                      </Button>
                      {c.status === "ACTIVE" && (
                        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => patch({ status: "PAUSED" })}>
                          {busy === "status" ? <Loader2 className="animate-spin" /> : <Pause />} Pause now
                        </Button>
                      )}
                      {c.status === "PAUSED" && (
                        <Button size="sm" variant="outline" disabled={busy !== null || !!pending} onClick={() => patch({ status: "ACTIVE" })}>
                          {busy === "status" ? <Loader2 className="animate-spin" /> : <Play />} Request resume
                        </Button>
                      )}
                      {c.status === "DRAFT" && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act("LAUNCH")}>
                            {busy === "LAUNCH" ? <Loader2 className="animate-spin" /> : <Rocket />} Send for launch approval
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-600 hover:bg-red-50 hover:text-red-700"
                            disabled={busy !== null}
                            onClick={() =>
                              run("delete", async () => {
                                await apiFetch(`/api/v1/ads/campaigns/${c.id}`, { method: "DELETE" });
                                toast.success("Draft deleted");
                                onClose();
                              })
                            }
                          >
                            <Trash2 /> Delete draft
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <p className="flex gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
                  Lowering a budget and pausing apply at once. Raising a budget, resuming or launching needs an owner or admin, and the limits are checked again before anything is sent to Meta.
                  {c.isMock ? " This campaign is simulated: no money is spent." : " Real campaigns are created paused; add ad sets and ads in Ads Manager."}
                </p>
              </TabsContent>

              <TabsContent value="copy" className="mt-4 space-y-4">
                {data.adCopy?.selected && (
                  <div className="rounded-xl border bg-white p-4">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Chosen copy</p>
                    <p className="whitespace-pre-wrap text-sm text-slate-800">{data.adCopy.selected.primaryText}</p>
                    <p className="mt-2 text-sm font-semibold">{data.adCopy.selected.headline}</p>
                    {data.adCopy.selected.description && <p className="text-xs text-muted-foreground">{data.adCopy.selected.description}</p>}
                  </div>
                )}
                {can.manage && c.brand ? (
                  <div className="rounded-xl border bg-white p-4">
                    <AdCopyPanel
                      brandId={c.brand.id}
                      objective={c.objective}
                      campaignId={c.id}
                      initial={data.adCopy?.suggestions ? { copy: data.adCopy.suggestions, simulated: !!data.adCopy.simulated } : null}
                      selected={(data.adCopy?.selected as ChosenCopy | undefined) ?? null}
                      onSelect={(sel) =>
                        run("copy", async () => {
                          await apiFetch(`/api/v1/ads/campaigns/${c.id}/copy`, { method: "PUT", body: sel });
                          toast.success("Saved as this campaign's copy. Use it when you build the ad in Ads Manager.");
                        })
                      }
                    />
                  </div>
                ) : (
                  !data.adCopy?.selected && <p className="text-sm text-muted-foreground">No ad copy saved.</p>
                )}
              </TabsContent>

              <TabsContent value="history" className="mt-4 space-y-3">
                {data.approvals.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No approval requests for this campaign yet.</p>
                ) : (
                  data.approvals.map((a) => <AdApprovalCard key={a.id} approval={a} canDecide={can.decide} onDecided={() => void load().then(onChanged)} compact />)
                )}
                {c.externalId && (
                  <p className="text-xs text-muted-foreground">
                    Meta campaign ID: <Badge variant="outline" className="font-mono">{c.externalId}</Badge>
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
