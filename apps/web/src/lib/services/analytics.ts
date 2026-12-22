import "server-only";
import { prisma, Prisma, type ReportPeriod } from "@aimh/database";
import type { ReportFindings, ReportMetrics, ReportSections } from "@aimh/analytics";
import { getDashboardData } from "../dashboard";
import { errors } from "../errors";
import { reportEngine } from "./automations";

/**
 * Analytics: the dashboard numbers for a chosen range (daily, weekly,
 * monthly, quarterly) plus account, content and campaign comparisons, and the
 * AI marketing reports. Every section says whether it includes simulated data.
 */

const DAY = 86_400_000;
const num = (v: unknown) => (v == null ? 0 : v instanceof Prisma.Decimal ? v.toNumber() : Number(v) || 0);

export async function getAnalytics(organizationId: string, opts: { days: number; brandId?: string | null }) {
  const { days, brandId } = opts;
  const since = new Date(Date.now() - days * DAY);
  const brand = brandId ? { brandId } : {};
  const pubWhere: Prisma.PostPublicationWhereInput = { organizationId, status: "PUBLISHED", publishedAt: { gte: since }, ...(brandId ? { post: { brandId } } : {}) };

  const [dashboard, byAccount, byPost, accounts, leadsByAccount, campaigns] = await Promise.all([
    getDashboardData({ organizationId, brandId, days }),
    prisma.postPublication.groupBy({ by: ["socialAccountId"], where: pubWhere, _count: { _all: true }, _sum: { reach: true, impressions: true, likes: true, comments: true, shares: true, saves: true } }),
    prisma.postPublication.groupBy({ by: ["postId"], where: pubWhere, _sum: { reach: true, impressions: true, likes: true, comments: true, shares: true, saves: true } }),
    prisma.socialAccount.findMany({
      where: { organizationId, ...brand, status: { not: "DISCONNECTED" } },
      select: { id: true, name: true, platform: true, followers: true, isMock: true, status: true, brand: { select: { name: true, primaryColor: true } } },
    }),
    prisma.lead.groupBy({ by: ["socialAccountId"], where: { organizationId, ...brand, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.campaign.findMany({
      where: { organizationId, ...brand, metrics: { some: { date: { gte: since } } } },
      select: {
        id: true,
        name: true,
        status: true,
        objective: true,
        currency: true,
        healthScore: true,
        isMock: true,
        brand: { select: { name: true } },
        metrics: { where: { date: { gte: since } }, select: { spend: true, impressions: true, clicks: true, leads: true, conversions: true } },
      },
    }),
  ]);

  const eng = (s: { likes: number | null; comments: number | null; shares: number | null; saves: number | null }) => num(s.likes) + num(s.comments) + num(s.shares) + num(s.saves);

  const accountComparison = accounts
    .map((a) => {
      const p = byAccount.find((x) => x.socialAccountId === a.id);
      const reach = num(p?._sum.reach);
      const engagement = p ? eng(p._sum) : 0;
      return {
        id: a.id,
        name: a.name,
        platform: a.platform,
        brand: a.brand.name,
        color: a.brand.primaryColor,
        followers: a.followers,
        posts: p?._count._all ?? 0,
        reach,
        engagement,
        engagementRate: reach ? engagement / reach : 0,
        leads: leadsByAccount.find((l) => l.socialAccountId === a.id)?._count._all ?? 0,
        isMock: a.isMock,
        status: a.status,
      };
    })
    .sort((a, b) => b.reach - a.reach);

  const topIds = [...byPost].sort((a, b) => eng(b._sum) - eng(a._sum)).slice(0, 8).map((p) => p.postId);
  const allPostIds = byPost.map((p) => p.postId);
  const posts = await prisma.post.findMany({
    where: { id: { in: allPostIds } },
    select: {
      id: true,
      title: true,
      contentType: true,
      aiGenerated: true,
      brand: { select: { name: true } },
      publications: { where: { status: "PUBLISHED" }, select: { isMock: true, publishedAt: true }, orderBy: { publishedAt: "asc" }, take: 1 },
    },
  });
  const postById = new Map(posts.map((p) => [p.id, p]));
  const topPosts = topIds.map((id) => {
    const s = byPost.find((p) => p.postId === id)!._sum;
    const p = postById.get(id);
    const reach = num(s.reach);
    const engagement = eng(s);
    return {
      id,
      title: p?.title ?? "Deleted post",
      contentType: p?.contentType ?? "POST",
      brand: p?.brand.name ?? "",
      aiGenerated: p?.aiGenerated ?? false,
      publishedAt: p?.publications[0]?.publishedAt?.toISOString() ?? null,
      reach,
      engagement,
      engagementRate: reach ? engagement / reach : 0,
      isMock: p?.publications[0]?.isMock ?? false,
    };
  });

  const typeAgg = new Map<string, { type: string; posts: number; reach: number; engagement: number }>();
  for (const row of byPost) {
    const t = postById.get(row.postId)?.contentType ?? "POST";
    const cur = typeAgg.get(t) ?? { type: t, posts: 0, reach: 0, engagement: 0 };
    cur.posts++;
    cur.reach += num(row._sum.reach);
    cur.engagement += eng(row._sum);
    typeAgg.set(t, cur);
  }
  const byContentType = [...typeAgg.values()]
    .map((t) => ({ ...t, avgReach: t.posts ? Math.round(t.reach / t.posts) : 0, engagementRate: t.reach ? t.engagement / t.reach : 0 }))
    .sort((a, b) => b.engagementRate - a.engagementRate);

  const campaignPerformance = campaigns
    .map((c) => {
      const t = c.metrics.reduce((a, m) => ({ spend: a.spend + num(m.spend), impressions: a.impressions + m.impressions, clicks: a.clicks + m.clicks, leads: a.leads + m.leads, conversions: a.conversions + m.conversions }), { spend: 0, impressions: 0, clicks: 0, leads: 0, conversions: 0 });
      return {
        id: c.id,
        name: c.name,
        brand: c.brand.name,
        status: c.status,
        objective: c.objective,
        currency: c.currency,
        healthScore: c.healthScore,
        isMock: c.isMock,
        spend: Math.round(t.spend),
        leads: t.leads,
        conversions: t.conversions,
        ctr: t.impressions ? t.clicks / t.impressions : 0,
        cpl: t.leads ? t.spend / t.leads : null,
      };
    })
    .sort((a, b) => b.spend - a.spend);

  return {
    days,
    generatedAt: new Date().toISOString(),
    simulated: dashboard.simulated || campaignPerformance.some((c) => c.isMock),
    kpis: dashboard.kpis,
    series: dashboard.series,
    leadFunnel: dashboard.leadFunnel,
    brandComparison: dashboard.brandComparison,
    accountComparison,
    topPosts,
    byContentType,
    campaignPerformance,
  };
}
export type AnalyticsData = Awaited<ReturnType<typeof getAnalytics>>;

// ───────────────────────────── Reports ─────────────────────────────

type ReportRow = Awaited<ReturnType<typeof prisma.marketingReport.findFirstOrThrow>>;

function reportDto(r: ReportRow & { brand?: { name: string } | null }) {
  const sections = (r.sections ?? {}) as unknown as ReportSections & { aiNotice?: string | null };
  return {
    id: r.id,
    period: r.period,
    title: r.title,
    brand: r.brand?.name ?? null,
    brandId: r.brandId,
    periodStart: r.periodStart.toISOString(),
    periodEnd: r.periodEnd.toISOString(),
    headline: r.headline,
    narrative: r.narrative,
    highlights: r.highlights as ReportFindings["highlights"],
    concerns: r.concerns as ReportFindings["concerns"],
    actions: r.actions as ReportFindings["actions"],
    metrics: r.metrics as unknown as ReportMetrics,
    sections: { topPosts: sections.topPosts ?? [], campaigns: sections.campaigns ?? [], brands: sections.brands ?? [] },
    aiNotice: sections.aiNotice ?? null,
    generatedBy: r.generatedBy,
    aiModel: r.aiModel,
    simulated: r.simulated,
    trigger: r.trigger,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
export type ReportDto = ReturnType<typeof reportDto>;

export async function listReports(organizationId: string, opts: { period?: ReportPeriod; brandId?: string | null; limit?: number }) {
  const rows = await prisma.marketingReport.findMany({
    where: { organizationId, scope: opts.brandId ?? "all", ...(opts.period ? { period: opts.period } : {}) },
    include: { brand: { select: { name: true } } },
    orderBy: [{ periodStart: "desc" }, { period: "asc" }],
    take: opts.limit ?? 20,
  });
  return rows.map(reportDto);
}

export async function getReport(organizationId: string, id: string) {
  const r = await prisma.marketingReport.findFirst({ where: { id, organizationId }, include: { brand: { select: { name: true } } } });
  if (!r) throw errors.notFound("Report not found");
  return reportDto(r);
}

export async function generateReport(organizationId: string, userId: string, input: { period: ReportPeriod; brandId?: string | null; useAi: boolean }) {
  if (input.brandId) {
    const b = await prisma.brand.findFirst({ where: { id: input.brandId, organizationId }, select: { id: true } });
    if (!b) throw errors.notFound("Brand not found");
  }
  const r = await reportEngine().generate(organizationId, { period: input.period, brandId: input.brandId ?? null, userId, trigger: "USER", useAi: input.useAi });
  return getReport(organizationId, r.id);
}
