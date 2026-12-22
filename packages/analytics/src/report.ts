/**
 * Analytics agent: builds the AI marketing report for a period (daily, weekly
 * or monthly) from the workspace's own data. Every number is computed here;
 * a local model (Ollama) may add a short narrative, but only from these
 * numbers (see parseReportNarrative). Reports that include mock accounts or
 * simulated ads are flagged as simulated.
 */
import { prisma as defaultPrisma, Prisma, type PrismaClient, type ReportPeriod } from "@aimh/database";
import { buildReportNarrativeMessages, parseReportNarrative, type AiProvider } from "@aimh/ai";

export const REPORT_WORKFLOW_KEY = "daily-report";
export const PERIOD_DAYS: Record<ReportPeriod, number> = { DAILY: 1, WEEKLY: 7, MONTHLY: 30 };
const DAY = 86_400_000;

// ───────────────────────────── Time windows ─────────────────────────────

/** Offset (ms) of `timeZone` from UTC at instant `ts`. */
function tzOffset(ts: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - (ts - (ts % 1000));
}

/** Midnight at the start of the day that contains `date`, in `timeZone`. */
export function startOfDayInZone(date: Date, timeZone: string): Date {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y!, m! - 1, d!);
  let ts = guess - tzOffset(guess, tz);
  ts = guess - tzOffset(ts, tz); // second pass handles DST edges
  return new Date(ts);
}

export interface ReportWindow {
  period: ReportPeriod;
  start: Date;
  end: Date;
  prevStart: Date;
  days: number;
}

/**
 * Reports cover complete days that have ended in the workspace's time zone:
 * DAILY is yesterday, WEEKLY the last 7 days, MONTHLY the last 30 days.
 */
export function reportWindow(period: ReportPeriod, now: Date, timeZone: string): ReportWindow {
  const days = PERIOD_DAYS[period];
  const end = startOfDayInZone(now, timeZone);
  const start = startOfDayInZone(new Date(end.getTime() - days * DAY + DAY / 2), timeZone);
  const prevStart = startOfDayInZone(new Date(start.getTime() - days * DAY + DAY / 2), timeZone);
  return { period, start, end, prevStart, days };
}

export function periodLabel(w: Pick<ReportWindow, "period" | "start" | "end">, timeZone: string): string {
  const fmt = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(d);
  const lastDay = new Date(w.end.getTime() - 1);
  if (w.period === "DAILY") return `Daily report for ${fmt(w.start)}`;
  return `${w.period === "WEEKLY" ? "Weekly" : "Monthly"} report, ${fmt(w.start)} – ${fmt(lastDay)}`;
}

// ───────────────────────────── Metrics ─────────────────────────────

export interface ReportMetrics {
  currency: string;
  days: number;
  publishing: { published: number; prevPublished: number; failed: number; scheduledNext3Days: number };
  social: { reach: number; prevReach: number; impressions: number; engagement: number; prevEngagement: number; engagementRate: number; followers: number };
  inbox: { newConversations: number; messagesIn: number; aiReplies: number; humanReplies: number; escalated: number };
  leads: { newLeads: number; prevNewLeads: number; qualified: number; hot: number; wonDeals: number; wonValue: number; openPipelineValue: number };
  ads: { spend: number; prevSpend: number; leads: number; prevLeads: number; clicks: number; impressions: number; cpl: number; prevCpl: number; ctr: number; activeCampaigns: number; simulated: boolean };
  approvals: { pending: number; highRisk: number; expiringSoon: number; decided: number };
  accounts: { connected: number; needsAttention: { name: string; reason: string }[] };
}

export interface ReportSections {
  topPosts: { title: string; account: string; platform: string; reach: number; engagement: number; isMock: boolean }[];
  campaigns: { name: string; spend: number; leads: number; cpl: number; healthScore: number | null; isMock: boolean }[];
  brands: { name: string; reach: number; leads: number; spend: number }[];
}

export interface ReportFindings {
  headline: string;
  highlights: string[];
  concerns: string[];
  actions: string[];
}

const num = (v: unknown): number => {
  if (v == null) return 0;
  if (v instanceof Prisma.Decimal) return v.toNumber();
  return Number(v) || 0;
};
const engagementOf = (s: { likes: number | null; comments: number | null; shares: number | null; saves: number | null }) => num(s.likes) + num(s.comments) + num(s.shares) + num(s.saves);

/** Percentage change; null when there is nothing to compare with. */
export function change(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / prev) * 100;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
const fmtMoney = (n: number, currency: string) => `${currency} ${fmtInt(n)}`;
const fmtPct = (n: number) => `${Math.abs(Math.round(n))}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

/**
 * Rules that turn the numbers into findings. Pure and deterministic, so the
 * report is useful even without a model.
 */
export function buildReportFindings(m: ReportMetrics): ReportFindings {
  const highlights: string[] = [];
  const concerns: string[] = [];
  const actions: string[] = [];
  const c = m.currency;
  const span = m.days === 1 ? "the day before" : `the previous ${m.days} days`;

  const reachChange = change(m.social.reach, m.social.prevReach);
  if (reachChange !== null && reachChange >= 10) highlights.push(`Reach rose ${fmtPct(reachChange)} compared with ${span} (${fmtInt(m.social.reach)} vs ${fmtInt(m.social.prevReach)}).`);
  if (reachChange !== null && reachChange <= -15) concerns.push(`Reach fell ${fmtPct(reachChange)} compared with ${span} (${fmtInt(m.social.reach)} vs ${fmtInt(m.social.prevReach)}).`);

  const leadChange = change(m.leads.newLeads, m.leads.prevNewLeads);
  if (leadChange !== null && leadChange >= 10) highlights.push(`New leads rose ${fmtPct(leadChange)} to ${fmtInt(m.leads.newLeads)}.`);
  else if (leadChange !== null && leadChange <= -20) concerns.push(`New leads fell ${fmtPct(leadChange)} to ${fmtInt(m.leads.newLeads)}.`);
  else if (m.leads.newLeads > 0 && leadChange === null) highlights.push(`${plural(m.leads.newLeads, "new lead")} captured.`);

  if (m.leads.wonDeals > 0) highlights.push(`${plural(m.leads.wonDeals, "deal")} won, worth ${fmtMoney(m.leads.wonValue, c)} (attributed sales).`);

  if (m.social.engagementRate >= 0.05 && m.social.reach > 0) highlights.push(`Engagement rate was ${(m.social.engagementRate * 100).toFixed(1)}% of reach.`);

  if (m.ads.spend > 0) {
    const cplChange = m.ads.prevCpl ? change(m.ads.cpl, m.ads.prevCpl) : null;
    if (m.ads.leads === 0) concerns.push(`${fmtMoney(m.ads.spend, c)} was spent on ads with no leads.`);
    else if (cplChange !== null && cplChange <= -10) highlights.push(`Cost per lead from ads improved ${fmtPct(cplChange)} to ${fmtMoney(m.ads.cpl, c)}.`);
    else if (cplChange !== null && cplChange >= 20) concerns.push(`Cost per lead from ads rose ${fmtPct(cplChange)} to ${fmtMoney(m.ads.cpl, c)}.`);
  }

  if (m.publishing.failed > 0) {
    concerns.push(`${plural(m.publishing.failed, "publication")} failed and ${m.publishing.failed === 1 ? "is" : "are"} not live.`);
    actions.push(`Open the Calendar and retry or fix the ${plural(m.publishing.failed, "failed publication")}.`);
  }
  if (m.publishing.published === 0) concerns.push("Nothing was published in this period.");
  if (m.publishing.scheduledNext3Days === 0) actions.push("Nothing is scheduled for the next 3 days: plan and schedule content in Content Studio.");

  if (m.inbox.escalated > 0) {
    concerns.push(`${plural(m.inbox.escalated, "conversation")} ${m.inbox.escalated === 1 ? "is" : "are"} escalated to a person.`);
    actions.push(`Answer the ${plural(m.inbox.escalated, "escalated conversation")} in the Inbox.`);
  }
  if (m.leads.hot > 0) actions.push(`Follow up with ${plural(m.leads.hot, "hot lead")} today.`);

  if (m.approvals.pending > 0) {
    const high = m.approvals.highRisk ? ` (${fmtInt(m.approvals.highRisk)} high-risk)` : "";
    actions.push(`Decide ${plural(m.approvals.pending, "pending approval")}${high} in the Approval Center.`);
    if (m.approvals.expiringSoon > 0) concerns.push(`${plural(m.approvals.expiringSoon, "approval request")} will expire within 24 hours.`);
  }

  for (const a of m.accounts.needsAttention.slice(0, 3)) {
    concerns.push(`${a.name}: ${a.reason}.`);
    actions.push(`Reconnect or check ${a.name} in Social Accounts.`);
  }

  const parts = [
    `${plural(m.publishing.published, "post")} published`,
    `${fmtInt(m.social.reach)} reach`,
    `${plural(m.leads.newLeads, "new lead")}`,
  ];
  if (m.ads.spend > 0) parts.push(`${fmtMoney(m.ads.spend, c)} ad spend${m.ads.leads ? ` at ${fmtMoney(m.ads.cpl, c)} per lead` : ""}`);
  const headline = `${parts.join(", ")}.`;

  if (actions.length === 0) actions.push("No urgent action: keep the current plan.");
  return { headline, highlights, concerns, actions: [...new Set(actions)] };
}

/** The facts handed to the model, one line each, with the same formatting the UI uses. */
export function reportFacts(m: ReportMetrics, f: ReportFindings): string[] {
  const c = m.currency;
  const facts = [
    `Posts published: ${fmtInt(m.publishing.published)} (previous period ${fmtInt(m.publishing.prevPublished)})`,
    `Failed publications: ${fmtInt(m.publishing.failed)}`,
    `Reach: ${fmtInt(m.social.reach)} (previous period ${fmtInt(m.social.prevReach)})`,
    `Engagement: ${fmtInt(m.social.engagement)} (previous period ${fmtInt(m.social.prevEngagement)})`,
    `New conversations: ${fmtInt(m.inbox.newConversations)}; escalated now: ${fmtInt(m.inbox.escalated)}`,
    `New leads: ${fmtInt(m.leads.newLeads)} (previous period ${fmtInt(m.leads.prevNewLeads)}); hot leads open: ${fmtInt(m.leads.hot)}`,
    `Deals won: ${fmtInt(m.leads.wonDeals)} worth ${fmtMoney(m.leads.wonValue, c)}`,
    `Ad spend: ${fmtMoney(m.ads.spend, c)}; ad leads: ${fmtInt(m.ads.leads)}; cost per lead: ${fmtMoney(m.ads.cpl, c)}`,
    `Pending approvals: ${fmtInt(m.approvals.pending)} (${fmtInt(m.approvals.highRisk)} high-risk)`,
  ];
  return [...facts, ...f.highlights, ...f.concerns, ...f.actions];
}

// ───────────────────────────── Engine ─────────────────────────────

export interface ReportDeps {
  prisma?: PrismaClient;
  now?: () => Date;
  log?: (msg: string) => void;
  /** Local model for the narrative. Leave out for rules-only reports. */
  ai?: { provider: AiProvider; model?: string } | null;
}

export interface GenerateReportOptions {
  period: ReportPeriod;
  brandId?: string | null;
  trigger?: "USER" | "SCHEDULE" | "AUTOMATION";
  userId?: string | null;
  /** Ask the model for a narrative (default true when a provider is configured). */
  useAi?: boolean;
}

export interface CollectedReport {
  window: ReportWindow;
  metrics: ReportMetrics;
  sections: ReportSections;
  simulated: boolean;
}

export class ReportEngine {
  readonly prisma: PrismaClient;
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;
  private readonly ai: ReportDeps["ai"];

  constructor(deps: ReportDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.error(m));
    this.ai = deps.ai ?? null;
  }

  async collect(organizationId: string, period: ReportPeriod, brandId?: string | null): Promise<CollectedReport> {
    const db = this.prisma;
    const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true, currency: true } });
    const now = this.now();
    const w = reportWindow(period, now, org.timezone);
    const { start, end, prevStart } = w;
    const brand = brandId ? { brandId } : {};
    const pubWhere: Prisma.PostPublicationWhereInput = { organizationId, ...(brandId ? { post: { brandId } } : {}) };
    const campaignWhere: Prisma.CampaignWhereInput = { organizationId, ...brand };

    const [pubNow, pubPrev, failed, scheduledNext, accounts, newConversations, messagesIn, aiReplies, humanReplies, escalated, newLeads, prevNewLeads, qualified, hot, won, openPipeline, adNow, adPrev, activeCampaigns, pending, highRisk, expiringSoon, decided, topPubs, campaigns] =
      await Promise.all([
        db.postPublication.aggregate({ where: { ...pubWhere, status: "PUBLISHED", publishedAt: { gte: start, lt: end } }, _count: { _all: true }, _sum: { reach: true, impressions: true, likes: true, comments: true, shares: true, saves: true } }),
        db.postPublication.aggregate({ where: { ...pubWhere, status: "PUBLISHED", publishedAt: { gte: prevStart, lt: start } }, _count: { _all: true }, _sum: { reach: true, likes: true, comments: true, shares: true, saves: true } }),
        db.postPublication.count({ where: { ...pubWhere, status: "FAILED" } }),
        db.postPublication.count({ where: { ...pubWhere, status: "PENDING", scheduledAt: { gte: now, lt: new Date(now.getTime() + 3 * DAY) } } }),
        db.socialAccount.findMany({ where: { organizationId, ...brand, status: { not: "DISCONNECTED" } }, select: { name: true, status: true, tokenStatus: true, followers: true, isMock: true } }),
        db.conversation.count({ where: { organizationId, ...brand, createdAt: { gte: start, lt: end } } }),
        db.message.count({ where: { organizationId, direction: "INBOUND", createdAt: { gte: start, lt: end }, ...(brandId ? { conversation: { brandId } } : {}) } }),
        db.message.count({ where: { organizationId, direction: "OUTBOUND", senderType: "AI", status: "SENT", createdAt: { gte: start, lt: end }, ...(brandId ? { conversation: { brandId } } : {}) } }),
        db.message.count({ where: { organizationId, direction: "OUTBOUND", senderType: "HUMAN", status: "SENT", createdAt: { gte: start, lt: end }, ...(brandId ? { conversation: { brandId } } : {}) } }),
        db.conversation.count({ where: { organizationId, ...brand, status: "ESCALATED" } }),
        db.lead.count({ where: { organizationId, ...brand, createdAt: { gte: start, lt: end } } }),
        db.lead.count({ where: { organizationId, ...brand, createdAt: { gte: prevStart, lt: start } } }),
        db.lead.count({ where: { organizationId, ...brand, createdAt: { gte: start, lt: end }, status: { in: ["QUALIFIED", "PROPOSAL", "WON"] } } }),
        db.lead.count({ where: { organizationId, ...brand, category: "HOT", status: { notIn: ["WON", "LOST"] } } }),
        db.salesOpportunity.aggregate({ where: { organizationId, ...brand, stage: "WON", closedAt: { gte: start, lt: end } }, _sum: { value: true }, _count: { _all: true } }),
        db.salesOpportunity.aggregate({ where: { organizationId, ...brand, stage: { in: ["DISCOVERY", "PROPOSAL", "NEGOTIATION"] } }, _sum: { value: true } }),
        db.adMetric.aggregate({ where: { organizationId, date: { gte: start, lt: end }, campaign: campaignWhere }, _sum: { spend: true, impressions: true, clicks: true, leads: true } }),
        db.adMetric.aggregate({ where: { organizationId, date: { gte: prevStart, lt: start }, campaign: campaignWhere }, _sum: { spend: true, leads: true } }),
        db.campaign.count({ where: { ...campaignWhere, status: "ACTIVE" } }),
        db.approval.count({ where: { organizationId, ...brand, status: "PENDING" } }),
        db.approval.count({ where: { organizationId, ...brand, status: "PENDING", riskLevel: "HIGH" } }),
        db.approval.count({ where: { organizationId, ...brand, status: "PENDING", expiresAt: { gte: now, lt: new Date(now.getTime() + DAY) } } }),
        db.approval.count({ where: { organizationId, ...brand, decidedAt: { gte: start, lt: end } } }),
        db.postPublication.findMany({
          where: { ...pubWhere, status: "PUBLISHED", publishedAt: { gte: start, lt: end } },
          orderBy: { reach: "desc" },
          take: 5,
          select: { reach: true, likes: true, comments: true, shares: true, saves: true, isMock: true, post: { select: { title: true } }, socialAccount: { select: { name: true, platform: true } } },
        }),
        db.campaign.findMany({
          where: { ...campaignWhere, metrics: { some: { date: { gte: start, lt: end } } } },
          select: { name: true, healthScore: true, isMock: true, metrics: { where: { date: { gte: start, lt: end } }, select: { spend: true, leads: true, isMock: true } } },
        }),
      ]);

    const brands = brandId ? [] : await this.brandBreakdown(organizationId, start, end);

    const spend = num(adNow._sum.spend);
    const adLeads = num(adNow._sum.leads);
    const prevSpend = num(adPrev._sum.spend);
    const prevAdLeads = num(adPrev._sum.leads);
    const impressions = num(adNow._sum.impressions);
    const reach = num(pubNow._sum.reach);
    const engagement = engagementOf(pubNow._sum);
    const adsSimulated = campaigns.some((c) => c.isMock || c.metrics.some((m) => m.isMock));

    const needsAttention = accounts
      .filter((a) => a.status !== "CONNECTED" || a.tokenStatus === "EXPIRED" || a.tokenStatus === "EXPIRING")
      .map((a) => ({
        name: a.name,
        reason: a.tokenStatus === "EXPIRED" || a.status === "EXPIRED" ? "access has expired" : a.tokenStatus === "EXPIRING" ? "access expires soon" : `status is ${a.status.toLowerCase().replace("_", " ")}`,
      }));

    const metrics: ReportMetrics = {
      currency: org.currency,
      days: w.days,
      publishing: { published: pubNow._count._all, prevPublished: pubPrev._count._all, failed, scheduledNext3Days: scheduledNext },
      social: {
        reach,
        prevReach: num(pubPrev._sum.reach),
        impressions: num(pubNow._sum.impressions),
        engagement,
        prevEngagement: engagementOf(pubPrev._sum),
        engagementRate: reach ? engagement / reach : 0,
        followers: accounts.reduce((s, a) => s + a.followers, 0),
      },
      inbox: { newConversations, messagesIn, aiReplies, humanReplies, escalated },
      leads: { newLeads, prevNewLeads, qualified, hot, wonDeals: won._count._all, wonValue: num(won._sum.value), openPipelineValue: num(openPipeline._sum.value) },
      ads: {
        spend,
        prevSpend,
        leads: adLeads,
        prevLeads: prevAdLeads,
        clicks: num(adNow._sum.clicks),
        impressions,
        cpl: adLeads ? spend / adLeads : 0,
        prevCpl: prevAdLeads ? prevSpend / prevAdLeads : 0,
        ctr: impressions ? num(adNow._sum.clicks) / impressions : 0,
        activeCampaigns,
        simulated: adsSimulated,
      },
      approvals: { pending, highRisk, expiringSoon, decided },
      accounts: { connected: accounts.filter((a) => a.status === "CONNECTED").length, needsAttention },
    };

    const sections: ReportSections = {
      topPosts: topPubs.map((p) => ({ title: p.post.title, account: p.socialAccount.name, platform: p.socialAccount.platform, reach: p.reach ?? 0, engagement: engagementOf(p), isMock: p.isMock })),
      campaigns: campaigns
        .map((c) => {
          const s = c.metrics.reduce((a, m) => a + num(m.spend), 0);
          const l = c.metrics.reduce((a, m) => a + m.leads, 0);
          return { name: c.name, spend: Math.round(s), leads: l, cpl: l ? Math.round(s / l) : 0, healthScore: c.healthScore, isMock: c.isMock };
        })
        .sort((a, b) => b.spend - a.spend)
        .slice(0, 6),
      brands,
    };

    const simulated = accounts.some((a) => a.isMock) || topPubs.some((p) => p.isMock) || adsSimulated;
    return { window: w, metrics, sections, simulated };
  }

  private async brandBreakdown(organizationId: string, start: Date, end: Date): Promise<ReportSections["brands"]> {
    const db = this.prisma;
    const [brands, pubs, leads, spend] = await Promise.all([
      db.brand.findMany({ where: { organizationId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      db.postPublication.findMany({ where: { organizationId, status: "PUBLISHED", publishedAt: { gte: start, lt: end } }, select: { reach: true, post: { select: { brandId: true } } } }),
      db.lead.groupBy({ by: ["brandId"], where: { organizationId, createdAt: { gte: start, lt: end } }, _count: { _all: true } }),
      db.adMetric.findMany({ where: { organizationId, date: { gte: start, lt: end } }, select: { spend: true, campaign: { select: { brandId: true } } } }),
    ]);
    return brands.map((b) => ({
      name: b.name,
      reach: pubs.filter((p) => p.post.brandId === b.id).reduce((s, p) => s + (p.reach ?? 0), 0),
      leads: leads.find((l) => l.brandId === b.id)?._count._all ?? 0,
      spend: Math.round(spend.filter((s) => s.campaign.brandId === b.id).reduce((s, m) => s + num(m.spend), 0)),
    }));
  }

  /** Builds and saves the report. Regenerating the same window replaces the previous version. */
  async generate(organizationId: string, opts: GenerateReportOptions) {
    const started = Date.now();
    const db = this.prisma;
    const brandId = opts.brandId ?? null;
    const [org, brand] = await Promise.all([
      db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true, timezone: true } }),
      brandId ? db.brand.findFirst({ where: { id: brandId, organizationId }, select: { name: true } }) : Promise.resolve(null),
    ]);
    if (brandId && !brand) throw new Error("Brand not found");

    const collected = await this.collect(organizationId, opts.period, brandId);
    const findings = buildReportFindings(collected.metrics);
    const label = periodLabel(collected.window, org.timezone);
    const title = `${label}${brand ? ` · ${brand.name}` : ""}`;

    let narrative: string | null = null;
    let generatedBy = "rules";
    let aiModel: string | null = null;
    let aiNotice: string | null = null;
    if (this.ai && opts.useAi !== false) {
      const facts = reportFacts(collected.metrics, findings);
      try {
        const res = await this.ai.provider.chat(buildReportNarrativeMessages({ workspaceName: brand?.name ?? org.name, periodLabel: label, facts, simulated: collected.simulated }), {
          model: this.ai.model,
          temperature: 0.3,
          maxTokens: 400,
        });
        const parsed = parseReportNarrative(res.text, facts);
        if (parsed.narrative && !res.simulated) {
          narrative = parsed.narrative;
          generatedBy = "ai";
          aiModel = res.model;
        } else {
          aiNotice = parsed.rejected ?? (res.simulated ? "The AI provider is in mock mode; the summary was written by rules." : null);
        }
      } catch (err) {
        aiNotice = `The AI model did not answer (${err instanceof Error ? err.message : "unknown error"}); the summary was written by rules.`;
      }
    }

    const data = {
      brandId,
      periodEnd: collected.window.end,
      title,
      headline: findings.headline,
      narrative,
      metrics: collected.metrics as unknown as Prisma.InputJsonValue,
      highlights: findings.highlights,
      concerns: findings.concerns,
      actions: findings.actions,
      sections: { ...collected.sections, aiNotice } as unknown as Prisma.InputJsonValue,
      generatedBy,
      aiModel,
      simulated: collected.simulated,
      trigger: opts.trigger ?? "USER",
      createdById: opts.userId ?? null,
    };
    const scope = brandId ?? "all";
    const report = await db.marketingReport.upsert({
      where: { organizationId_scope_period_periodStart: { organizationId, scope, period: opts.period, periodStart: collected.window.start } },
      create: { organizationId, scope, period: opts.period, periodStart: collected.window.start, ...data },
      update: data,
    });
    if (opts.period === "DAILY" && !brandId) {
      await this.logRun(organizationId, "report.generated", "SUCCESS", `${title}: ${findings.headline}${collected.simulated ? " (includes simulated data)" : ""}`, { reportId: report.id, trigger: data.trigger, generatedBy }, started);
    }
    return report;
  }

  /**
   * Daily reports for every workspace that has none for yesterday yet and has
   * not turned the Daily Marketing Report workflow off. Used by the worker,
   * the cron route and the n8n workflow.
   */
  async generateDue(opts: { limit?: number; trigger?: "SCHEDULE" | "AUTOMATION" } = {}) {
    const db = this.prisma;
    const orgs = await db.organization.findMany({ select: { id: true, timezone: true }, orderBy: { createdAt: "asc" } });
    const disabled = new Set(
      (await db.automationWorkflow.findMany({ where: { key: REPORT_WORKFLOW_KEY, isActive: false }, select: { organizationId: true } })).map((w) => w.organizationId),
    );
    const now = this.now();
    let generated = 0;
    const failed: string[] = [];
    for (const org of orgs) {
      if (generated >= (opts.limit ?? 20)) break;
      if (disabled.has(org.id)) continue;
      const w = reportWindow("DAILY", now, org.timezone);
      const exists = await db.marketingReport.findUnique({
        where: { organizationId_scope_period_periodStart: { organizationId: org.id, scope: "all", period: "DAILY", periodStart: w.start } },
        select: { id: true },
      });
      if (exists) continue;
      try {
        await this.generate(org.id, { period: "DAILY", trigger: opts.trigger ?? "SCHEDULE" });
        generated++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failed.push(org.id);
        this.log(`[reports] daily report failed for ${org.id}: ${message}`);
        await this.logRun(org.id, "report.failed", "FAILED", `Daily report failed: ${message}`.slice(0, 500), {}, Date.now());
      }
    }
    return { generated, failed: failed.length };
  }

  async logRun(organizationId: string, event: string, status: "SUCCESS" | "FAILED", message: string, payload: Record<string, unknown>, started = Date.now()) {
    try {
      const workflow = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key: REPORT_WORKFLOW_KEY } }, select: { id: true } });
      await this.prisma.automationLog.create({
        data: { organizationId, workflowId: workflow?.id ?? null, event, status, message: message.slice(0, 1000), payload: payload as Prisma.InputJsonValue, durationMs: Date.now() - started },
      });
      if (workflow) await this.prisma.automationWorkflow.update({ where: { id: workflow.id }, data: { lastRunAt: this.now(), lastStatus: status } });
    } catch (err) {
      this.log(`[reports] could not write automation log: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
