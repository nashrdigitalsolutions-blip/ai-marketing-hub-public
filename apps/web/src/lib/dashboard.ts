import "server-only";
import { Prisma, prisma } from "@aimh/database";

export interface DashboardScope {
  organizationId: string;
  brandId?: string | null;
  socialAccountId?: string | null;
  days?: number;
}

export interface SeriesPoint {
  date: string;
  reach: number;
  impressions: number;
  engagement: number;
  leads: number;
  spend: number;
  adLeads: number;
}

export interface DashboardData {
  generatedAt: string;
  days: number;
  simulated: boolean;
  kpis: {
    connectedAccounts: number;
    accountsNeedingAttention: number;
    followers: number;
    postsPublished: number;
    postsPublishedPrev: number;
    scheduledPosts: number;
    failedPosts: number;
    reach: number;
    reachPrev: number;
    impressions: number;
    engagement: number;
    engagementPrev: number;
    engagementRate: number;
    openConversations: number;
    escalatedConversations: number;
    newLeads: number;
    newLeadsPrev: number;
    qualifiedLeads: number;
    hotLeads: number;
    openPipelineValue: number;
    openOpportunities: number;
    attributedSales: number;
    wonDeals: number;
    adSpend: number;
    adSpendPrev: number;
    adLeads: number;
    costPerLead: number;
    ctr: number;
    conversionRate: number;
    pendingApprovals: number;
  };
  series: SeriesPoint[];
  leadFunnel: { status: string; count: number }[];
  brandComparison: { brandId: string; name: string; color: string; reach: number; engagement: number; leads: number; spend: number }[];
  approvalsByType: { type: string; count: number }[];
  upcoming: {
    id: string;
    title: string;
    scheduledAt: string;
    status: string;
    platform: string;
    accountName: string;
    brandName: string;
    brandColor: string;
    isMock: boolean;
  }[];
  inbox: {
    id: string;
    customerName: string;
    channel: string;
    status: string;
    mode: string;
    brandName: string;
    lastMessage: string;
    intent: string | null;
    aiConfidence: number | null;
    lastMessageAt: string;
    unread: number;
    isMock: boolean;
  }[];
  approvals: {
    id: string;
    type: string;
    title: string;
    riskLevel: string;
    brandName: string | null;
    requestedByAgent: string | null;
    createdAt: string;
  }[];
  accountHealth: {
    id: string;
    name: string;
    platform: string;
    status: string;
    tokenStatus: string;
    brandName: string;
    followers: number;
    isMock: boolean;
    tokenExpiresAt: string | null;
  }[];
}

const DAY = 86_400_000;

function n(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Prisma.Decimal) return v.toNumber();
  return Number(v) || 0;
}

/** Build all dashboard numbers for a tenant scope in parallel queries. */
export async function getDashboardData(scope: DashboardScope): Promise<DashboardData> {
  const days = scope.days ?? 30;
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY);
  const prevSince = new Date(since.getTime() - days * DAY);
  const { organizationId: orgId, brandId, socialAccountId: accountId } = scope;

  const brandWhere = brandId ? { brandId } : {};
  const accountWhere = accountId ? { socialAccountId: accountId } : {};
  const pubWhere: Prisma.PostPublicationWhereInput = {
    organizationId: orgId,
    ...accountWhere,
    ...(brandId ? { post: { brandId } } : {}),
  };
  const campaignWhere: Prisma.CampaignWhereInput = { organizationId: orgId, ...brandWhere };

  // Raw SQL fragments (identifiers are static; values are parameterised).
  const pubBrandSql = brandId ? Prisma.sql`AND p.brand_id = ${brandId}` : Prisma.empty;
  const pubAccountSql = accountId ? Prisma.sql`AND pp.social_account_id = ${accountId}` : Prisma.empty;
  const leadBrandSql = brandId ? Prisma.sql`AND l.brand_id = ${brandId}` : Prisma.empty;
  const leadAccountSql = accountId ? Prisma.sql`AND l.social_account_id = ${accountId}` : Prisma.empty;
  const adBrandSql = brandId ? Prisma.sql`AND c.brand_id = ${brandId}` : Prisma.empty;

  const [
    accounts,
    pubNow,
    pubPrev,
    scheduledPosts,
    failedPosts,
    openConversations,
    escalatedConversations,
    newLeads,
    newLeadsPrev,
    qualifiedLeads,
    hotLeads,
    openOpps,
    wonOpps,
    adNow,
    adPrev,
    pendingApprovals,
    leadFunnelRaw,
    approvalsByTypeRaw,
    pubSeries,
    leadSeries,
    adSeries,
    upcomingRaw,
    inboxRaw,
    approvalsRaw,
    simulatedPubs,
  ] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { organizationId: orgId, ...brandWhere, ...(accountId ? { id: accountId } : {}), status: { not: "DISCONNECTED" } },
      include: { brand: { select: { name: true } } },
      orderBy: [{ status: "asc" }, { followers: "desc" }],
    }),
    prisma.postPublication.aggregate({
      where: { ...pubWhere, status: "PUBLISHED", publishedAt: { gte: since } },
      _count: { _all: true },
      _sum: { reach: true, impressions: true, likes: true, comments: true, shares: true, saves: true },
    }),
    prisma.postPublication.aggregate({
      where: { ...pubWhere, status: "PUBLISHED", publishedAt: { gte: prevSince, lt: since } },
      _count: { _all: true },
      _sum: { reach: true, likes: true, comments: true, shares: true, saves: true },
    }),
    prisma.postPublication.count({ where: { ...pubWhere, status: "PENDING", scheduledAt: { gte: now } } }),
    prisma.postPublication.count({ where: { ...pubWhere, status: "FAILED" } }),
    prisma.conversation.count({
      where: { organizationId: orgId, ...brandWhere, ...accountWhere, status: { in: ["OPEN", "PENDING", "ESCALATED"] } },
    }),
    prisma.conversation.count({ where: { organizationId: orgId, ...brandWhere, ...accountWhere, status: "ESCALATED" } }),
    prisma.lead.count({ where: { organizationId: orgId, ...brandWhere, ...accountWhere, createdAt: { gte: since } } }),
    prisma.lead.count({ where: { organizationId: orgId, ...brandWhere, ...accountWhere, createdAt: { gte: prevSince, lt: since } } }),
    prisma.lead.count({
      where: { organizationId: orgId, ...brandWhere, ...accountWhere, status: { in: ["QUALIFIED", "PROPOSAL", "WON"] } },
    }),
    prisma.lead.count({
      where: { organizationId: orgId, ...brandWhere, ...accountWhere, category: "HOT", status: { notIn: ["WON", "LOST"] } },
    }),
    prisma.salesOpportunity.aggregate({
      where: { organizationId: orgId, ...brandWhere, stage: { in: ["DISCOVERY", "PROPOSAL", "NEGOTIATION"] } },
      _sum: { value: true },
      _count: { _all: true },
    }),
    prisma.salesOpportunity.aggregate({
      where: { organizationId: orgId, ...brandWhere, stage: "WON", closedAt: { gte: since } },
      _sum: { value: true },
      _count: { _all: true },
    }),
    prisma.adMetric.aggregate({
      where: { organizationId: orgId, date: { gte: since }, campaign: campaignWhere },
      _sum: { spend: true, impressions: true, clicks: true, leads: true, conversions: true },
    }),
    prisma.adMetric.aggregate({
      where: { organizationId: orgId, date: { gte: prevSince, lt: since }, campaign: campaignWhere },
      _sum: { spend: true },
    }),
    prisma.approval.count({ where: { organizationId: orgId, ...(brandId ? { brandId } : {}), status: "PENDING" } }),
    prisma.lead.groupBy({
      by: ["status"],
      where: { organizationId: orgId, ...brandWhere, ...accountWhere },
      _count: { _all: true },
    }),
    prisma.approval.groupBy({
      by: ["type"],
      where: { organizationId: orgId, ...(brandId ? { brandId } : {}), status: "PENDING" },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ day: Date; reach: bigint; impressions: bigint; engagement: bigint }[]>`
      SELECT date_trunc('day', pp.published_at) AS day,
             COALESCE(SUM(pp.reach),0) AS reach,
             COALESCE(SUM(pp.impressions),0) AS impressions,
             COALESCE(SUM(pp.likes + pp.comments + pp.shares + pp.saves),0) AS engagement
      FROM post_publications pp
      JOIN posts p ON p.id = pp.post_id
      WHERE pp.organization_id = ${orgId} AND pp.status = 'PUBLISHED' AND pp.published_at >= ${since}
      ${pubBrandSql} ${pubAccountSql}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ day: Date; leads: bigint }[]>`
      SELECT date_trunc('day', l.created_at) AS day, COUNT(*) AS leads
      FROM leads l
      WHERE l.organization_id = ${orgId} AND l.created_at >= ${since} ${leadBrandSql} ${leadAccountSql}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ day: Date; spend: Prisma.Decimal; leads: bigint }[]>`
      SELECT m.date::timestamp AS day, COALESCE(SUM(m.spend),0) AS spend, COALESCE(SUM(m.leads),0) AS leads
      FROM ad_metrics m
      JOIN campaigns c ON c.id = m.campaign_id
      WHERE m.organization_id = ${orgId} AND m.date >= ${since}::date ${adBrandSql}
      GROUP BY 1 ORDER BY 1`,
    prisma.postPublication.findMany({
      where: { ...pubWhere, status: "PENDING", scheduledAt: { gte: now } },
      include: {
        post: { select: { title: true, brand: { select: { name: true, primaryColor: true } } } },
        socialAccount: { select: { name: true, platform: true } },
      },
      orderBy: { scheduledAt: "asc" },
      take: 6,
    }),
    prisma.conversation.findMany({
      where: { organizationId: orgId, ...brandWhere, ...accountWhere, status: { in: ["OPEN", "PENDING", "ESCALATED"] } },
      include: {
        customer: { select: { name: true, username: true } },
        brand: { select: { name: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: [{ priority: "desc" }, { lastMessageAt: "desc" }],
      take: 5,
    }),
    prisma.approval.findMany({
      where: { organizationId: orgId, ...(brandId ? { brandId } : {}), status: "PENDING" },
      include: { brand: { select: { name: true } } },
      orderBy: [{ riskLevel: "desc" }, { createdAt: "desc" }],
      take: 5,
    }),
    prisma.postPublication.count({ where: { ...pubWhere, isMock: true } }),
  ]);

  // Brand comparison (only meaningful across brands)
  let brandComparison: DashboardData["brandComparison"] = [];
  if (!brandId) {
    const [brands, brandPubs, brandLeads, brandSpend] = await Promise.all([
      prisma.brand.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, name: true, primaryColor: true } }),
      prisma.$queryRaw<{ brand_id: string; reach: bigint; engagement: bigint }[]>`
        SELECT p.brand_id, COALESCE(SUM(pp.reach),0) AS reach,
               COALESCE(SUM(pp.likes + pp.comments + pp.shares + pp.saves),0) AS engagement
        FROM post_publications pp JOIN posts p ON p.id = pp.post_id
        WHERE pp.organization_id = ${orgId} AND pp.status = 'PUBLISHED' AND pp.published_at >= ${since}
        GROUP BY p.brand_id`,
      prisma.lead.groupBy({ by: ["brandId"], where: { organizationId: orgId, createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.$queryRaw<{ brand_id: string; spend: Prisma.Decimal }[]>`
        SELECT c.brand_id, COALESCE(SUM(m.spend),0) AS spend
        FROM ad_metrics m JOIN campaigns c ON c.id = m.campaign_id
        WHERE m.organization_id = ${orgId} AND m.date >= ${since}::date
        GROUP BY c.brand_id`,
    ]);
    brandComparison = brands.map((b) => {
      const p = brandPubs.find((x) => x.brand_id === b.id);
      return {
        brandId: b.id,
        name: b.name,
        color: b.primaryColor,
        reach: n(p?.reach),
        engagement: n(p?.engagement),
        leads: brandLeads.find((x) => x.brandId === b.id)?._count._all ?? 0,
        spend: Math.round(n(brandSpend.find((x) => x.brand_id === b.id)?.spend)),
      };
    });
  }

  // Merge daily series into a continuous range
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const series: SeriesPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * DAY);
    series.push({ date: key(d), reach: 0, impressions: 0, engagement: 0, leads: 0, spend: 0, adLeads: 0 });
  }
  const byDate = new Map(series.map((s) => [s.date, s]));
  for (const r of pubSeries) {
    const s = byDate.get(key(new Date(r.day)));
    if (s) Object.assign(s, { reach: n(r.reach), impressions: n(r.impressions), engagement: n(r.engagement) });
  }
  for (const r of leadSeries) {
    const s = byDate.get(key(new Date(r.day)));
    if (s) s.leads = n(r.leads);
  }
  for (const r of adSeries) {
    const s = byDate.get(key(new Date(r.day)));
    if (s) Object.assign(s, { spend: Math.round(n(r.spend)), adLeads: n(r.leads) });
  }

  const engagementOf = (sum: { likes: number | null; comments: number | null; shares: number | null; saves: number | null }) =>
    n(sum.likes) + n(sum.comments) + n(sum.shares) + n(sum.saves);

  const reach = n(pubNow._sum.reach);
  const engagement = engagementOf(pubNow._sum);
  const adSpend = n(adNow._sum.spend);
  const adLeads = n(adNow._sum.leads);
  const adClicks = n(adNow._sum.clicks);
  const adImpressions = n(adNow._sum.impressions);
  const funnelOrder = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "LOST"];
  const totalLeads = leadFunnelRaw.reduce((a, r) => a + r._count._all, 0);
  const wonLeads = leadFunnelRaw.find((r) => r.status === "WON")?._count._all ?? 0;

  return {
    generatedAt: now.toISOString(),
    days,
    simulated: simulatedPubs > 0 || accounts.some((a) => a.isMock),
    kpis: {
      connectedAccounts: accounts.filter((a) => a.status === "CONNECTED").length,
      accountsNeedingAttention: accounts.filter(
        (a) => a.status !== "CONNECTED" || a.tokenStatus === "EXPIRING" || a.tokenStatus === "EXPIRED",
      ).length,
      followers: accounts.reduce((a, acc) => a + acc.followers, 0),
      postsPublished: pubNow._count._all,
      postsPublishedPrev: pubPrev._count._all,
      scheduledPosts,
      failedPosts,
      reach,
      reachPrev: n(pubPrev._sum.reach),
      impressions: n(pubNow._sum.impressions),
      engagement,
      engagementPrev: engagementOf(pubPrev._sum),
      engagementRate: reach ? engagement / reach : 0,
      openConversations,
      escalatedConversations,
      newLeads,
      newLeadsPrev,
      qualifiedLeads,
      hotLeads,
      openPipelineValue: n(openOpps._sum.value),
      openOpportunities: openOpps._count._all,
      attributedSales: n(wonOpps._sum.value),
      wonDeals: wonOpps._count._all,
      adSpend,
      adSpendPrev: n(adPrev._sum.spend),
      adLeads,
      costPerLead: adLeads ? adSpend / adLeads : 0,
      ctr: adImpressions ? adClicks / adImpressions : 0,
      conversionRate: totalLeads ? wonLeads / totalLeads : 0,
      pendingApprovals,
    },
    series,
    leadFunnel: funnelOrder.map((status) => ({
      status,
      count: leadFunnelRaw.find((r) => r.status === status)?._count._all ?? 0,
    })),
    brandComparison,
    approvalsByType: approvalsByTypeRaw.map((r) => ({ type: r.type, count: r._count._all })),
    upcoming: upcomingRaw.map((u) => ({
      id: u.id,
      title: u.post.title,
      scheduledAt: (u.scheduledAt ?? u.createdAt).toISOString(),
      status: u.status,
      platform: u.socialAccount.platform,
      accountName: u.socialAccount.name,
      brandName: u.post.brand.name,
      brandColor: u.post.brand.primaryColor,
      isMock: u.isMock,
    })),
    inbox: inboxRaw.map((c) => ({
      id: c.id,
      customerName: c.customer.name ?? c.customer.username ?? "Customer",
      channel: c.channel,
      status: c.status,
      mode: c.mode,
      brandName: c.brand.name,
      lastMessage: c.messages[0]?.content ?? "",
      intent: c.messages[0]?.intent ?? null,
      aiConfidence: c.messages[0]?.aiConfidence ?? null,
      lastMessageAt: c.lastMessageAt.toISOString(),
      unread: c.unreadCount,
      isMock: c.isMock,
    })),
    approvals: approvalsRaw.map((a) => ({
      id: a.id,
      type: a.type,
      title: a.title,
      riskLevel: a.riskLevel,
      brandName: a.brand?.name ?? null,
      requestedByAgent: a.requestedByAgent,
      createdAt: a.createdAt.toISOString(),
    })),
    accountHealth: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      platform: a.platform,
      status: a.status,
      tokenStatus: a.tokenStatus,
      brandName: a.brand.name,
      followers: a.followers,
      isMock: a.isMock,
      tokenExpiresAt: a.tokenExpiresAt?.toISOString() ?? null,
    })),
  };
}
