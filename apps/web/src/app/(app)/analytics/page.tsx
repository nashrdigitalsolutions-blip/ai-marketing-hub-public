import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeDollarSign,
  CalendarClock,
  Coins,
  Eye,
  Handshake,
  Heart,
  MousePointerClick,
  Percent,
  Send,
  Share2,
  Target,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import { ANALYTICS_RANGES, formatCompact, formatCurrency, formatPercent, hasPermission } from "@aimh/shared";
import { prisma } from "@aimh/database";
import { BrandComparison, CHART_COLORS, DailyBars, LeadFunnel, PerformanceChart } from "@/components/dashboard/charts";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ReportsPanel } from "@/components/analytics/reports-panel";
import { requireUser } from "@/lib/auth/session";
import { getAnalytics, listReports } from "@/lib/services/analytics";
import { cn } from "@/lib/utils";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Analytics" };

const RANGE_LABEL: Record<number, string> = { 1: "Daily", 7: "Weekly", 30: "Monthly", 90: "90 days" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser("analytics:read");
  const orgId = session.user.organizationId;
  const sp = await searchParams;
  const days = (ANALYTICS_RANGES as readonly number[]).includes(Number(sp.days)) ? Number(sp.days) : 30;
  const ws = await getWorkspace(orgId);
  const brandId = ws.selectedBrand?.id ?? null;
  const [data, reports, org] = await Promise.all([
    getAnalytics(orgId, { days, brandId }),
    listReports(orgId, { brandId, limit: 30 }),
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { currency: true } }),
  ]);
  const k = data.kpis;
  const cur = org.currency;
  const span = days === 1 ? "last 24 hours" : `last ${days} days`;

  return (
    <div>
      <PageHeader
        title="Analytics"
        description={`Performance ${ws.selectedBrand ? `for ${ws.selectedBrand.name}` : "across all brands"}, ${span}, compared with the period before. Simulated data is labelled.`}
        eyebrow={data.simulated ? <SimulatedBadge label="Includes simulated data" /> : undefined}
        actions={
          <div className="flex rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Range">
            {ANALYTICS_RANGES.map((d) => (
              <Link
                key={d}
                href={`/analytics?days=${d}`}
                scroll={false}
                className={cn("rounded-md px-3 py-1.5 text-sm font-medium transition", d === days ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}
              >
                {RANGE_LABEL[d]}
              </Link>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard label="Connected accounts" value={String(k.connectedAccounts)} icon={Share2} tone="indigo" hint={k.accountsNeedingAttention ? `${k.accountsNeedingAttention} need attention` : undefined} />
        <KpiCard label="Posts published" value={formatCompact(k.postsPublished)} icon={Send} tone="indigo" current={k.postsPublished} previous={k.postsPublishedPrev} />
        <KpiCard label="Scheduled posts" value={String(k.scheduledPosts)} icon={CalendarClock} tone="sky" />
        <KpiCard label="Failed posts" value={String(k.failedPosts)} icon={AlertTriangle} tone={k.failedPosts ? "rose" : "emerald"} />
        <KpiCard label="Followers" value={formatCompact(k.followers)} icon={Users} tone="violet" />
        <KpiCard label="Reach" value={formatCompact(k.reach)} icon={Eye} tone="sky" current={k.reach} previous={k.reachPrev} />
        <KpiCard label="Impressions" value={formatCompact(k.impressions)} icon={TrendingUp} tone="sky" />
        <KpiCard label="Engagement" value={formatCompact(k.engagement)} icon={Heart} tone="rose" current={k.engagement} previous={k.engagementPrev} hint={`${formatPercent(k.engagementRate)} of reach`} />
        <KpiCard label="New leads" value={formatCompact(k.newLeads)} icon={Target} tone="emerald" current={k.newLeads} previous={k.newLeadsPrev} />
        <KpiCard label="Qualified leads" value={formatCompact(k.qualifiedLeads)} icon={UserCheck} tone="emerald" hint={`${k.hotLeads} hot`} />
        <KpiCard label="Sales opportunities" value={String(k.openOpportunities)} icon={Handshake} tone="violet" hint={`${formatCurrency(k.openPipelineValue, cur)} open`} />
        <KpiCard label="Attributed sales" value={formatCurrency(k.attributedSales, cur)} icon={BadgeDollarSign} tone="emerald" hint={`${k.wonDeals} deals won`} />
        <KpiCard label="Ad spend" value={formatCurrency(k.adSpend, cur)} icon={Coins} tone="amber" current={k.adSpend} previous={k.adSpendPrev} invert />
        <KpiCard label="Cost per lead" value={k.costPerLead ? formatCurrency(k.costPerLead, cur) : "—"} icon={MousePointerClick} tone="amber" hint={`${k.adLeads} ad leads · CTR ${formatPercent(k.ctr, 2)}`} />
        <KpiCard label="Conversion rate" value={formatPercent(k.conversionRate)} icon={Percent} tone="indigo" hint="Leads won ÷ all leads" />
      </div>

      <div className="mt-6">
        <ReportsPanel initial={reports} brandId={brandId} brandName={ws.selectedBrand?.name ?? null} canGenerate={hasPermission(session.user.role, "automation:manage")} openId={sp.report ?? null} />
      </div>

      {days > 1 && (
        <div className="mt-6 grid gap-4 [&>*]:min-w-0 xl:grid-cols-3">
          <Card className="min-w-0 xl:col-span-2">
            <CardHeader>
              <CardTitle>Organic performance</CardTitle>
              <CardDescription>Published posts, by day</CardDescription>
            </CardHeader>
            <CardContent>
              <PerformanceChart data={data.series} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Lead funnel</CardTitle>
              <CardDescription>All leads by stage</CardDescription>
            </CardHeader>
            <CardContent>
              <LeadFunnel data={data.leadFunnel} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>New leads per day</CardTitle>
            </CardHeader>
            <CardContent>
              <DailyBars data={data.series} metric="leads" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Ad spend per day</CardTitle>
            </CardHeader>
            <CardContent>
              <DailyBars data={data.series} metric="spend" color={CHART_COLORS.SERIES_2} currency={cur} />
            </CardContent>
          </Card>
          {data.brandComparison.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Brand comparison</CardTitle>
              </CardHeader>
              <CardContent>
                <BrandComparison data={data.brandComparison} currency={cur} />
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <Card className="mt-6 min-w-0">
        <CardHeader>
          <CardTitle>Account comparison</CardTitle>
          <CardDescription>Each connected Instagram and Facebook account, {span}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">Account</th>
                <th className="py-2 pr-3 text-right font-medium">Followers</th>
                <th className="py-2 pr-3 text-right font-medium">Posts</th>
                <th className="py-2 pr-3 text-right font-medium">Reach</th>
                <th className="py-2 pr-3 text-right font-medium">Engagement</th>
                <th className="py-2 pr-3 text-right font-medium">Eng. rate</th>
                <th className="py-2 text-right font-medium">Leads</th>
              </tr>
            </thead>
            <tbody>
              {data.accountComparison.map((a) => (
                <tr key={a.id} className="border-b last:border-0">
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2">
                      <PlatformIcon platform={a.platform} />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{a.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {a.brand}
                          {a.isMock ? " · simulated" : ""}
                          {a.status !== "CONNECTED" ? ` · ${a.status.toLowerCase()}` : ""}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatCompact(a.followers)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{a.posts}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatCompact(a.reach)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatCompact(a.engagement)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{a.reach ? formatPercent(a.engagementRate) : "—"}</td>
                  <td className="py-2.5 text-right tabular-nums">{a.leads}</td>
                </tr>
              ))}
              {data.accountComparison.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    No connected accounts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="mt-6 grid gap-4 [&>*]:min-w-0 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardHeader>
            <CardTitle>Content performance</CardTitle>
            <CardDescription>Top posts by engagement, {span}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-medium">Post</th>
                  <th className="py-2 pr-3 text-right font-medium">Reach</th>
                  <th className="py-2 pr-3 text-right font-medium">Engagement</th>
                  <th className="py-2 text-right font-medium">Rate</th>
                </tr>
              </thead>
              <tbody>
                {data.topPosts.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2.5 pr-3">
                      <Link href={`/content?post=${p.id}`} className="font-medium text-slate-900 hover:text-primary">
                        {p.title}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {p.brand} · {p.contentType.toLowerCase().replace("_", " ")}
                        {p.aiGenerated ? " · AI-written" : ""}
                        {p.isMock ? " · simulated" : ""}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatCompact(p.reach)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatCompact(p.engagement)}</td>
                    <td className="py-2.5 text-right tabular-nums">{p.reach ? formatPercent(p.engagementRate) : "—"}</td>
                  </tr>
                ))}
                {data.topPosts.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-muted-foreground">
                      Nothing was published in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>By content type</CardTitle>
            <CardDescription>Which formats work best</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.byContentType.map((t, i) => (
              <div key={t.type} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                <div>
                  <p className="text-sm font-medium capitalize text-slate-900">
                    {t.type.toLowerCase().replace("_", " ")} {i === 0 && data.byContentType.length > 1 && <Badge variant="success">Best</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t.posts} posts · avg reach {formatCompact(t.avgReach)}
                  </p>
                </div>
                <p className="text-sm font-semibold tabular-nums text-slate-900">{formatPercent(t.engagementRate)}</p>
              </div>
            ))}
            {data.byContentType.length === 0 && <p className="text-sm text-muted-foreground">No published content yet.</p>}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6 min-w-0">
        <CardHeader>
          <CardTitle>Campaign performance</CardTitle>
          <CardDescription>
            Meta ad campaigns with spend in the {span}. <Link href="/ads" className="text-primary hover:underline">Open Ad Campaigns</Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">Campaign</th>
                <th className="py-2 pr-3 text-right font-medium">Spend</th>
                <th className="py-2 pr-3 text-right font-medium">Leads</th>
                <th className="py-2 pr-3 text-right font-medium">Cost per lead</th>
                <th className="py-2 pr-3 text-right font-medium">CTR</th>
                <th className="py-2 text-right font-medium">Health</th>
              </tr>
            </thead>
            <tbody>
              {data.campaignPerformance.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-2.5 pr-3">
                    <Link href={`/ads?campaign=${c.id}`} className="font-medium text-slate-900 hover:text-primary">
                      {c.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {c.brand} · {c.status.toLowerCase().replace("_", " ")}
                      {c.isMock ? " · simulated" : ""}
                    </p>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatCurrency(c.spend, c.currency)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{c.leads}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{c.cpl !== null ? formatCurrency(c.cpl, c.currency) : "—"}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatPercent(c.ctr, 2)}</td>
                  <td className="py-2.5 text-right">
                    {c.healthScore !== null ? <Badge variant={c.healthScore >= 70 ? "success" : c.healthScore >= 45 ? "warning" : "danger"}>{c.healthScore}</Badge> : "—"}
                  </td>
                </tr>
              ))}
              {data.campaignPerformance.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">
                    No ad spend in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
