"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CircleDollarSign,
  Eye,
  Gauge,
  Link2,
  Loader2,
  MousePointerClick,
  Plus,
  RefreshCw,
  ShieldCheck,
  Target,
  Unplug,
  UserPlus,
  Wallet,
} from "lucide-react";
import { AD_PERIODS } from "@aimh/shared";
import { PageHeader } from "@/components/page-header";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/sheet";
import { SimulatedBadge } from "@/components/simulated-badge";
import { errorText } from "@/components/content/post-shared";
import { AdTrendChart, money } from "@/components/ads/ads-chart";
import { AdApprovalCard } from "@/components/ads/approval-card";
import { CampaignSheet } from "@/components/ads/campaign-sheet";
import { NewCampaignDialog } from "@/components/ads/new-campaign-dialog";
import { CampaignStatusBadge, ChangeHint, fmtInt, fmtPct, HealthBadge, objectiveLabel } from "@/components/ads/ads-shared";
import type { AdApprovalDto, AdsOverview } from "@/lib/services/ads";
import { apiFetch } from "@/lib/client-api";
import { cn } from "@/lib/utils";

type ApprovalRow = AdApprovalDto & { campaignName: string };

const ERRORS: Record<string, string> = {
  cancelled: "You cancelled the Meta dialog.",
  denied: "Meta did not grant access.",
  ads_not_granted: "The ads_read permission was not granted, so ad accounts cannot be read.",
  no_ad_accounts: "Meta returned no ad accounts for this login.",
  ad_accounts_skipped: "Those ad accounts are already connected to another brand.",
  forbidden: "You do not have permission to connect ad accounts.",
  exchange_failed: "Could not finish connecting with Meta. Try again.",
  not_configured: "Live Meta mode is not configured.",
};

export function AdsClient(props: {
  initial: AdsOverview;
  initialApprovals: ApprovalRow[];
  initialCampaignId: string | null;
  brandId: string | null;
  brands: { id: string; name: string }[];
  products: { id: string; name: string; brandId: string }[];
  live: boolean;
  notice: { connected: number | null; error: string | null };
  can: { manage: boolean; decide: boolean };
}) {
  const router = useRouter();
  const [data, setData] = React.useState(props.initial);
  const [approvals, setApprovals] = React.useState(props.initialApprovals);
  const [days, setDays] = React.useState<number>(props.initial.days);
  const [loading, setLoading] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(props.initialCampaignId);
  const [newOpen, setNewOpen] = React.useState(false);
  const [connectOpen, setConnectOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const closeSheet = React.useCallback(() => setOpenId(null), []);

  React.useEffect(() => {
    const { connected, error } = props.notice;
    if (error) toast.error(ERRORS[error] ?? "Could not connect ad accounts.");
    else if (connected !== null) toast.success(`Connected ${connected} ad account${connected === 1 ? "" : "s"}.`);
    if (error || connected !== null) router.replace("/ads");
  }, [props.notice, router]);

  const reload = React.useCallback(
    async (d = days) => {
      setLoading(true);
      try {
        const p = new URLSearchParams({ days: String(d) });
        if (props.brandId) p.set("brandId", props.brandId);
        const [o, a] = await Promise.all([apiFetch<AdsOverview>(`/api/v1/ads?${p}`), apiFetch<{ approvals: ApprovalRow[] }>("/api/v1/ads/approvals")]);
        setData(o);
        setApprovals(props.brandId ? a.approvals.filter((x) => o.campaigns.some((c) => c.id === x.payload.campaignId)) : a.approvals);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [days, props.brandId],
  );

  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (openId) url.searchParams.set("campaign", openId);
    else url.searchParams.delete("campaign");
    window.history.replaceState(null, "", url);
  }, [openId]);

  async function connect(brandId: string) {
    setBusy("connect");
    try {
      const r = await apiFetch<{ mode: "mock" | "live"; redirectUrl?: string }>("/api/v1/ads/accounts/connect", { method: "POST", body: { brandId } });
      if (r.mode === "live" && r.redirectUrl) {
        window.location.href = r.redirectUrl;
        return;
      }
      toast.success("Simulated ad account connected with sample campaigns.");
      setConnectOpen(false);
      await reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function accountAction(id: string, action: "sync" | "disconnect") {
    setBusy(`${action}:${id}`);
    try {
      if (action === "sync") {
        const r = await apiFetch<{ campaigns: number; rows: number; simulated: boolean }>(`/api/v1/ads/accounts/${id}/sync`, { method: "POST" });
        toast.success(`Synced ${r.campaigns} campaign${r.campaigns === 1 ? "" : "s"}${r.simulated ? " (simulated)" : ""}.`);
      } else {
        await apiFetch(`/api/v1/ads/accounts/${id}`, { method: "DELETE" });
        toast.success("Ad account disconnected. Its token was deleted; past reports are kept.");
      }
      await reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const t = data.totals;
  const cur = data.currency;
  const pending = approvals.filter((a) => a.status === "PENDING");
  const limitPct = data.budget.orgDailyLimit ? Math.min(100, Math.round((data.budget.activeDaily / data.budget.orgDailyLimit) * 100)) : null;
  const noAccounts = data.accounts.length === 0;

  return (
    <div>
      <PageHeader
        eyebrow={data.anyMock ? <SimulatedBadge label="Includes simulated ad data" /> : undefined}
        title="Ad Campaigns"
        description="Meta ad performance with the Ads agent's analysis. The agent recommends; raising budgets, resuming and launching always need an owner or admin."
        actions={
          <>
            <NativeSelect
              aria-label="Period"
              value={days}
              onChange={(e) => {
                const d = Number(e.target.value);
                setDays(d);
                void reload(d);
              }}
              wrapperClassName="w-36"
            >
              {AD_PERIODS.map((d) => (
                <option key={d} value={d}>
                  Last {d} days
                </option>
              ))}
            </NativeSelect>
            {props.can.manage && (
              <>
                <Button variant="outline" onClick={() => (props.brands.length === 1 ? connect(props.brands[0]!.id) : setConnectOpen(true))} disabled={busy === "connect" || props.brands.length === 0}>
                  {busy === "connect" ? <Loader2 className="animate-spin" /> : <Link2 />} Connect ad account
                </Button>
                <Button onClick={() => setNewOpen(true)} disabled={noAccounts}>
                  <Plus /> New campaign
                </Button>
              </>
            )}
          </>
        }
      />

      {noAccounts && (
        <Card className="mb-6 flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium text-slate-900">No ad account connected</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {props.live
                ? "Connect through Meta's official login with ads_read and ads_management. You choose which ad accounts to share."
                : "Mock mode: connecting adds a simulated ad account with sample campaigns. Nothing real is spent."}
            </p>
          </div>
        </Card>
      )}

      {pending.length > 0 && (
        <section className="mb-6" aria-labelledby="approvals-heading">
          <h2 id="approvals-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-amber-600" /> Waiting for approval
            <Badge variant="warning">{pending.length}</Badge>
          </h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {pending.map((a) => (
              <AdApprovalCard key={a.id} approval={a} campaignName={a.campaignName} canDecide={props.can.decide} onDecided={() => void reload()} onOpenCampaign={() => setOpenId(a.payload.campaignId)} />
            ))}
          </div>
        </section>
      )}

      <div className={cn("mb-6 grid grid-cols-2 gap-3 transition-opacity lg:grid-cols-4 lg:gap-4", loading && "opacity-60")}>
        <KpiCard label="Spend" value={money(t.spend, cur)} icon={Wallet} tone="indigo" hint={<ChangeHint pct={data.changes.spend} days={days} />} />
        <KpiCard label="Impressions" value={fmtInt(t.impressions)} icon={Eye} tone="sky" hint={<ChangeHint pct={data.changes.impressions} days={days} />} />
        <KpiCard label="Clicks" value={fmtInt(t.clicks)} icon={MousePointerClick} tone="violet" hint={<ChangeHint pct={data.changes.clicks} days={days} />} />
        <KpiCard label="CTR" value={fmtPct(t.ctr)} icon={Gauge} tone="emerald" hint={<ChangeHint pct={data.changes.ctr} days={days} />} />
        <KpiCard label="CPC / CPM" value={`${money(t.cpc, cur, 2)} / ${money(t.cpm, cur, 0)}`} icon={CircleDollarSign} tone="amber" hint={<ChangeHint pct={data.changes.cpc} invert days={days} />} />
        <KpiCard label="Leads" value={fmtInt(t.leads)} icon={UserPlus} tone="emerald" hint={<ChangeHint pct={data.changes.leads} days={days} />} />
        <KpiCard label="Cost per lead" value={money(t.cpl, cur)} icon={Target} tone="rose" hint={<ChangeHint pct={data.changes.cpl} invert days={days} />} />
        <KpiCard label="Conversions" value={fmtInt(t.conversions)} icon={Target} tone="indigo" hint={t.conversionRate === null ? undefined : `${t.conversionRate}% of clicks`} />
      </div>
      {data.mixedCurrencies && <p className="-mt-3 mb-5 text-xs text-amber-700">Campaigns use different currencies; totals add them as-is. Filter by brand for exact figures.</p>}

      <div className="mb-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="min-w-0 p-5">
          <AdTrendChart data={data.trend} currency={cur} />
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Spend limit</h2>
            {data.budget.orgDailyLimit ? (
              <>
                <p className="mt-1 text-xs text-muted-foreground">Active daily budgets vs the workspace limit</p>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="meter" aria-valuenow={limitPct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the daily limit in use">
                  <div className={cn("h-full rounded-full", (limitPct ?? 0) >= 90 ? "bg-red-500" : (limitPct ?? 0) >= 70 ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${limitPct}%` }} />
                </div>
                <p className="mt-2 text-sm tabular-nums text-slate-700">
                  {money(data.budget.activeDaily, cur)} of {money(data.budget.orgDailyLimit, cur)} per day
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">No workspace daily limit is set; each campaign&apos;s own limit still applies. Owners can set one in Settings.</p>
            )}
          </Card>
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Ad accounts</h2>
            {data.accounts.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">None connected.</p>
            ) : (
              <ul className="mt-2 divide-y">
                {data.accounts.map((a) => (
                  <li key={a.id} className="py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800">{a.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {a.brand.name} · {a.currency} · {a.campaigns} campaign{a.campaigns === 1 ? "" : "s"}
                          {a.lastSyncedAt ? ` · synced ${new Date(a.lastSyncedAt).toLocaleString()}` : " · not synced yet"}
                        </p>
                        {a.status !== "CONNECTED" && <Badge variant="danger" className="mt-1">Reconnect needed</Badge>}
                        {a.lastError && <p className="mt-1 text-xs text-red-600">{a.lastError}</p>}
                      </div>
                      {a.isMock && <SimulatedBadge label="sim" className="h-5 px-1.5 text-[10px]" />}
                    </div>
                    {props.can.manage && (
                      <div className="mt-2 flex gap-1.5">
                        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => accountAction(a.id, "sync")}>
                          {busy === `sync:${a.id}` ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync
                        </Button>
                        <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" disabled={busy !== null} onClick={() => accountAction(a.id, "disconnect")}>
                          <Unplug /> Disconnect
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Campaigns</h2>
          <span className="text-xs text-muted-foreground">
            {data.range.from} → {data.range.to}
          </span>
        </div>
        {data.campaigns.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">No campaigns yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-slate-50/80 text-left text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-5 py-2.5">Campaign</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-center">Health</th>
                  <th className="px-3 py-2.5 text-right">Daily budget</th>
                  <th className="px-3 py-2.5 text-right">Spend</th>
                  <th className="px-3 py-2.5 text-right">CTR</th>
                  <th className="px-3 py-2.5 text-right">CPC</th>
                  <th className="px-3 py-2.5 text-right">Leads</th>
                  <th className="px-3 py-2.5 text-right">CPL</th>
                  <th className="px-5 py-2.5">Agent suggests</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.campaigns.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-slate-50/70" onClick={() => setOpenId(c.id)}>
                    <td className="max-w-[260px] px-5 py-3">
                      <button className="block max-w-full truncate text-left font-medium text-slate-900 hover:text-primary" onClick={(e) => (e.stopPropagation(), setOpenId(c.id))}>
                        {c.name}
                      </button>
                      <span className="text-xs text-muted-foreground">
                        {objectiveLabel(c.objective)}
                        {!props.brandId && c.brand ? ` · ${c.brand.name}` : ""}
                        {c.isMock ? " · simulated" : ""}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <CampaignStatusBadge status={c.status} />
                    </td>
                    <td className="px-3 py-3 text-center">
                      <HealthBadge score={c.healthScore} />
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {money(c.dailyBudget, c.currency)}
                      {c.budgetLimit !== null && <div className="text-[11px] text-muted-foreground">limit {money(c.budgetLimit, c.currency)}</div>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(c.metrics?.spend ?? 0, c.currency)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmtPct(c.metrics?.ctr)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(c.metrics?.cpc, c.currency, 2)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmtInt(c.metrics?.leads ?? 0)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(c.metrics?.cpl, c.currency)}</td>
                    <td className="max-w-[220px] px-5 py-3 text-xs text-slate-600">{c.topRecommendation ? <span className="line-clamp-2">{c.topRecommendation.title}</span> : <span className="text-muted-foreground">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <CampaignSheet campaignId={openId} onClose={closeSheet} onChanged={() => void reload()} can={props.can} />
      {props.can.manage && (
        <NewCampaignDialog
          open={newOpen}
          onOpenChange={setNewOpen}
          brands={props.brands}
          accounts={data.accounts}
          products={props.products}
          onCreated={(id) => {
            void reload();
            setOpenId(id);
          }}
        />
      )}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="max-w-sm">
          <DialogTitle>Connect an ad account</DialogTitle>
          <DialogDescription>{props.live ? "Choose the brand, then pick the ad accounts in Meta's dialog." : "A simulated ad account will be added for the brand."}</DialogDescription>
          <div className="mt-4 grid gap-2">
            {props.brands.map((b) => (
              <Button key={b.id} variant="outline" className="justify-start" disabled={busy === "connect"} onClick={() => connect(b.id)}>
                {b.name}
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
