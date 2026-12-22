import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCheck,
  Contact,
  Eye,
  Heart,
  Inbox,
  Megaphone,
  Send,
  ShieldAlert,
  Target,
  TrendingUp,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import { formatCompact, formatCurrency, formatPercent } from "@aimh/shared";
import { BrandComparison, CHART_COLORS, DailyBars, LeadFunnel, PerformanceChart } from "@/components/dashboard/charts";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { PageHeader } from "@/components/page-header";
import { PlatformIcon } from "@/components/platform-icon";
import { SimulatedBadge } from "@/components/simulated-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getDashboardData } from "@/lib/dashboard";
import { cn, timeAgo } from "@/lib/utils";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Dashboard" };

const RANGES = [7, 30, 90] as const;

const CHANNEL_LABEL: Record<string, string> = {
  INSTAGRAM_DM: "Instagram DM",
  MESSENGER: "Messenger",
  INSTAGRAM_COMMENT: "IG comment",
  FACEBOOK_COMMENT: "FB comment",
};
const APPROVAL_LABEL: Record<string, string> = {
  CONTENT_PUBLISH: "Content",
  AI_REPLY: "AI reply",
  SALES_OFFER: "Sales offer",
  AD_CAMPAIGN: "Ad campaign",
  BUDGET_CHANGE: "Budget",
  CUSTOMER_ACTION: "Customer",
};

function greeting(tz = "Asia/Karachi") {
  const hour = Number(new Intl.DateTimeFormat("en", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function SectionLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
      {children} <ArrowRight className="h-3 w-3" />
    </Link>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ days?: string; denied?: string }> }) {
  const session = await requireUser("dashboard:read");
  const sp = await searchParams;
  const days = RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const ws = await getWorkspace(session.user.organizationId);
  const data = await getDashboardData({
    organizationId: session.user.organizationId,
    brandId: ws.selectedBrand?.id,
    socialAccountId: ws.selectedAccount?.id,
    days,
  });
  const k = data.kpis;
  const cur = session.user.currency;
  const scopeLabel = ws.selectedAccount?.name ?? ws.selectedBrand?.name ?? "All brands";
  const sumSeries = (key: "leads" | "spend") => data.series.reduce((a, r) => a + r[key], 0);

  return (
    <div className="space-y-6">
      {sp.denied && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <ShieldAlert className="h-4 w-4" /> Your role doesn&apos;t have access to that page.
        </div>
      )}

      <PageHeader
        eyebrow={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{scopeLabel}</Badge>
            {data.simulated && <SimulatedBadge />}
          </div>
        }
        title={`${greeting()}, ${session.user.name.split(" ")[0]}`}
        description="Here's how your brands performed and what needs your attention today."
        actions={
          <div className="inline-flex rounded-lg border border-border bg-white p-0.5 shadow-sm" role="tablist" aria-label="Date range">
            {RANGES.map((r) => (
              <Link
                key={r}
                href={`/dashboard?days=${r}`}
                role="tab"
                aria-selected={r === days}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition",
                  r === days ? "bg-navy-900 text-white shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {r}d
              </Link>
            ))}
          </div>
        }
      />

      {/* KPI grid */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Key metrics">
        <KpiCard
          label="Reach"
          value={formatCompact(k.reach)}
          icon={Eye}
          tone="indigo"
          current={k.reach}
          previous={k.reachPrev}
          hint={`${formatCompact(k.impressions)} impressions`}
        />
        <KpiCard
          label="Engagement rate"
          value={formatPercent(k.engagementRate)}
          icon={Heart}
          tone="rose"
          current={k.engagement}
          previous={k.engagementPrev}
          hint={`${formatCompact(k.engagement)} engagements`}
        />
        <KpiCard
          label="New leads"
          value={k.newLeads.toLocaleString()}
          icon={Contact}
          tone="emerald"
          current={k.newLeads}
          previous={k.newLeadsPrev}
          hint={`${k.hotLeads} hot · ${k.qualifiedLeads} qualified`}
        />
        <KpiCard
          label="Ad spend"
          value={formatCurrency(k.adSpend, cur)}
          icon={Wallet}
          tone="amber"
          current={k.adSpend}
          previous={k.adSpendPrev}
          invert
          hint={k.adLeads ? `${formatCurrency(k.costPerLead, cur)} per lead` : "No ad leads"}
        />
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6" aria-label="Operational metrics">
        {[
          { label: "Connected accounts", value: k.connectedAccounts, icon: Users, href: "/accounts", warn: k.accountsNeedingAttention ? `${k.accountsNeedingAttention} need attention` : undefined },
          { label: "Posts published", value: k.postsPublished, icon: Send, href: "/calendar" },
          { label: "Scheduled", value: k.scheduledPosts, icon: CalendarClock, href: "/calendar" },
          { label: "Failed posts", value: k.failedPosts, icon: XCircle, href: "/calendar", warn: k.failedPosts ? "Retry needed" : undefined },
          { label: "Open conversations", value: k.openConversations, icon: Inbox, href: "/inbox", warn: k.escalatedConversations ? `${k.escalatedConversations} escalated` : undefined },
          { label: "Pending approvals", value: k.pendingApprovals, icon: CheckCheck, href: "/approvals" },
        ].map((s) => (
          <Link key={s.label} href={s.href} className="group">
            <Card className="flex h-full items-center gap-3 p-4 transition hover:border-primary/30 hover:shadow-card-hover">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-slate-600 transition group-hover:bg-primary/10 group-hover:text-primary">
                <s.icon className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <div className="text-xl font-semibold tabular-nums leading-tight">{s.value.toLocaleString()}</div>
                <div className="text-xs leading-snug text-muted-foreground">{s.label}</div>
                {s.warn && (
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium leading-snug text-amber-700">
                    <AlertTriangle className="h-3 w-3 shrink-0" /> {s.warn}
                  </div>
                )}
              </div>
            </Card>
          </Link>
        ))}
      </section>

      {/* Performance + funnel */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle>Organic performance</CardTitle>
              <CardDescription>Published content across {ws.selectedAccount ? "this account" : "selected accounts"}, last {days} days</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <PerformanceChart data={data.series} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Lead pipeline</CardTitle>
              <CardDescription>All leads by status</CardDescription>
            </div>
            <SectionLink href="/leads">CRM</SectionLink>
          </CardHeader>
          <CardContent>
            <LeadFunnel data={data.leadFunnel} />
            <div className="mt-3 grid grid-cols-2 gap-3 border-t pt-4">
              <div>
                <div className="text-xs text-muted-foreground">Open pipeline</div>
                <div className="text-base font-semibold tabular-nums">{formatCurrency(k.openPipelineValue, cur)}</div>
                <div className="text-[11px] text-muted-foreground">{k.openOpportunities} opportunities</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Attributed sales</div>
                <div className="text-base font-semibold tabular-nums">{formatCurrency(k.attributedSales, cur)}</div>
                <div className="text-[11px] text-muted-foreground">
                  {k.wonDeals} won · {formatPercent(k.conversionRate)} conv.
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Leads + ad spend (separate charts — never a dual axis) */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>New leads per day</CardTitle>
              <CardDescription>
                {sumSeries("leads")} leads from DMs, comments, ads and web
              </CardDescription>
            </div>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <DailyBars data={data.series} metric="leads" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                Ad spend per day {data.simulated && <SimulatedBadge label="Simulated" />}
              </CardTitle>
              <CardDescription>
                {formatCurrency(sumSeries("spend"), cur)} · CTR {formatPercent(k.ctr, 2)} · {k.adLeads} ad leads
              </CardDescription>
            </div>
            <Megaphone className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <DailyBars data={data.series} metric="spend" color={CHART_COLORS.SERIES_2} currency={cur} />
          </CardContent>
        </Card>
      </section>

      {/* Work queues */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Needs a reply</CardTitle>
              <CardDescription>Open conversations, escalations first</CardDescription>
            </div>
            <SectionLink href="/inbox">Inbox</SectionLink>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {data.inbox.length === 0 ? (
              <Empty text="Inbox zero — nothing waiting." />
            ) : (
              <ul>
                {data.inbox.map((c) => (
                  <li key={c.id} className="flex gap-3 rounded-lg px-3 py-2.5 transition hover:bg-secondary/60">
                    <PlatformIcon platform={c.channel} withBg />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{c.customerName}</span>
                        {c.status === "ESCALATED" && <Badge variant="danger">Escalated</Badge>}
                        <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.lastMessageAt)}</span>
                      </div>
                      <p className="truncate text-[13px] text-muted-foreground">{c.lastMessage}</p>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{CHANNEL_LABEL[c.channel]}</span>·<span>{c.brandName}</span>·
                        <span className={c.mode === "HUMAN" ? "font-medium text-violet-700" : ""}>{c.mode === "HUMAN" ? "Human mode" : "AI mode"}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Awaiting approval</CardTitle>
              <CardDescription>AI actions that need a human decision</CardDescription>
            </div>
            <SectionLink href="/approvals">Approval Center</SectionLink>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {data.approvals.length === 0 ? (
              <Empty text="No pending approvals." />
            ) : (
              <ul>
                {data.approvals.map((a) => (
                  <li key={a.id} className="rounded-lg px-3 py-2.5 transition hover:bg-secondary/60">
                    <div className="flex items-center gap-2">
                      <Badge variant={a.riskLevel === "HIGH" ? "danger" : a.riskLevel === "MEDIUM" ? "warning" : "secondary"}>
                        {a.riskLevel === "HIGH" ? <ShieldAlert /> : null}
                        {a.riskLevel.toLowerCase()} risk
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">{APPROVAL_LABEL[a.type]}</span>
                      <span className="ml-auto text-[11px] text-muted-foreground">{timeAgo(a.createdAt)}</span>
                    </div>
                    <div className="mt-1 line-clamp-1 text-sm font-medium">{a.title}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {a.requestedByAgent ?? "User"}
                      {a.brandName ? ` · ${a.brandName}` : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Up next</CardTitle>
              <CardDescription>Scheduled publications</CardDescription>
            </div>
            <SectionLink href="/calendar">Calendar</SectionLink>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {data.upcoming.length === 0 ? (
              <Empty text="Nothing scheduled yet." />
            ) : (
              <ul>
                {data.upcoming.map((u) => {
                  const d = new Date(u.scheduledAt);
                  return (
                    <li key={u.id} className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition hover:bg-secondary/60">
                      <div className="flex w-11 shrink-0 flex-col items-center rounded-lg border bg-white py-1 shadow-sm">
                        <span className="text-[10px] font-semibold uppercase text-red-500">{d.toLocaleDateString("en", { month: "short" })}</span>
                        <span className="text-base font-semibold leading-none">{d.getDate()}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{u.title}</div>
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <PlatformIcon platform={u.platform} className="h-3 w-3" />
                          <span className="truncate">{u.accountName}</span>·
                          <span>{d.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}</span>
                        </div>
                      </div>
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: u.brandColor }} title={u.brandName} />
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Brand comparison + account health */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        {data.brandComparison.length > 0 && (
          <Card className="xl:col-span-3">
            <CardHeader>
              <CardTitle>Brand comparison</CardTitle>
              <CardDescription>Last {days} days, by brand</CardDescription>
            </CardHeader>
            <CardContent>
              <BrandComparison data={data.brandComparison} currency={cur} />
            </CardContent>
          </Card>
        )}
        <Card className={data.brandComparison.length > 0 ? "xl:col-span-2" : "xl:col-span-5"}>
          <CardHeader className="flex-row items-start justify-between">
            <div>
              <CardTitle>Account health</CardTitle>
              <CardDescription>
                {formatCompact(k.followers)} followers across {data.accountHealth.length} accounts
              </CardDescription>
            </div>
            <SectionLink href="/accounts">Manage</SectionLink>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            {data.accountHealth.length === 0 ? (
              <Empty text="No social accounts connected yet." />
            ) : (
              <ul>
                {data.accountHealth.map((a) => {
                  const problem = a.status !== "CONNECTED" || a.tokenStatus === "EXPIRED";
                  const expiring = !problem && a.tokenStatus === "EXPIRING";
                  return (
                    <li key={a.id} className="flex items-center gap-3 rounded-lg px-3 py-2 transition hover:bg-secondary/60">
                      <PlatformIcon platform={a.platform} withBg />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{a.name}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {a.brandName} · {formatCompact(a.followers)} followers
                        </div>
                      </div>
                      {problem ? (
                        <Badge variant="danger">
                          <XCircle /> {a.status === "EXPIRED" || a.tokenStatus === "EXPIRED" ? "Reconnect" : a.status.toLowerCase()}
                        </Badge>
                      ) : expiring ? (
                        <Badge variant="warning">
                          <AlertTriangle /> Token expiring
                        </Badge>
                      ) : (
                        <Badge variant="success">
                          <TrendingUp /> Healthy
                        </Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <p className="pb-2 text-center text-[11px] text-muted-foreground">
        Updated {new Date(data.generatedAt).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}
        {data.simulated ? " · Social, inbox and ads figures are simulated (Mock Social API mode)" : ""}
      </p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-3 py-8 text-center text-sm text-muted-foreground">{text}</div>;
}
