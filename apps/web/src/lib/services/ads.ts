import "server-only";
import { createHash } from "node:crypto";
import { prisma, Prisma, type Approval, type Campaign } from "@aimh/database";
import {
  adCopyText,
  aiConfigFromEnv,
  buildAdCopyMessages,
  checkContentClaims,
  createAiProvider,
  detectPromptInjection,
  parseAdCopyOutput,
  simulateAdCopy,
  type GeneratedAdCopy,
} from "@aimh/ai";
import { AdsEngine, AdsError, derive, isIncrease, pctChange, sumMetrics, type CampaignAnalysis, type DerivedMetrics, type MetricTotals } from "@aimh/analytics";
import { createAdsApi, metaConfigFromEnv, type MetaConfig } from "@aimh/meta";
import { encryptSecret } from "@aimh/shared/server";
import {
  hasPermission,
  type Role,
  type AdCopyRequest,
  type AdRecommendationRequest,
  type AdsOverviewQuery,
  type CreateCampaignDraftInput,
  type UpdateCampaignInput,
} from "@aimh/shared";
import { ApiError, errors } from "../errors";
import { buildBrandGroundingContext } from "./brands";

/**
 * Ads module. The agent only recommends: raising a budget, resuming spend or
 * launching a campaign becomes a financial approval that an owner or admin
 * decides; lowering a budget and pausing can be applied by an ads manager at
 * once. Nothing is stored as changed until Meta (or the simulator) confirmed
 * it, and the budget guard runs again when an approval is executed.
 */

export interface Actor {
  organizationId: string;
  userId: string;
  role: Role;
}

let engine: AdsEngine | undefined;
export function adsEngine(): AdsEngine {
  engine ??= new AdsEngine();
  return engine;
}

const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const APPROVAL_TTL_MS = 7 * 86_400_000;

/** Maps engine errors to API errors with a clear message. */
function adsFailure(err: unknown): never {
  if (err instanceof ApiError) throw err;
  if (err instanceof AdsError) {
    if (err.code === "not_found") throw errors.notFound(err.message);
    if (err.code === "meta_error") throw new ApiError(502, "meta_error", err.message);
    throw errors.badRequest(err.message);
  }
  throw err;
}

// ─────────────────────────── DTOs ───────────────────────────

export type AdApprovalAction = "INCREASE_BUDGET" | "RESUME" | "LAUNCH";
export interface AdApprovalPayload {
  action: AdApprovalAction;
  campaignId: string;
  currency: string;
  currentDailyBudget: number | null;
  proposedDailyBudget: number | null;
  changePercent: number | null;
  source: "agent" | "user";
}

function approvalDto(a: Approval & { requestedBy?: { name: string } | null; decidedBy?: { name: string } | null }) {
  const p = a.payload as unknown as AdApprovalPayload;
  return {
    id: a.id,
    type: a.type,
    status: a.status,
    riskLevel: a.riskLevel,
    title: a.title,
    summary: a.summary,
    aiReasoning: a.aiReasoning,
    requestedByAgent: a.requestedByAgent,
    requestedBy: a.requestedBy?.name ?? null,
    decidedBy: a.decidedBy?.name ?? null,
    decisionNote: a.decisionNote,
    executionError: a.executionError,
    payload: p,
    createdAt: a.createdAt.toISOString(),
    decidedAt: a.decidedAt?.toISOString() ?? null,
    executedAt: a.executedAt?.toISOString() ?? null,
    expiresAt: a.expiresAt?.toISOString() ?? null,
  };
}
export type AdApprovalDto = ReturnType<typeof approvalDto>;

function campaignDto(c: Campaign & { brand?: { id: string; name: string; primaryColor: string | null } | null; adAccount?: { id: string; name: string; isMock: boolean } | null }, totals: MetricTotals | null) {
  const analysis = c.analysis as unknown as CampaignAnalysis | null;
  return {
    id: c.id,
    name: c.name,
    objective: c.objective,
    status: c.status,
    externalId: c.externalId.startsWith("draft_") ? null : c.externalId,
    dailyBudget: num(c.dailyBudget),
    lifetimeBudget: num(c.lifetimeBudget),
    budgetLimit: num(c.budgetLimit),
    currency: c.currency,
    isMock: c.isMock || Boolean(c.adAccount?.isMock),
    startDate: c.startDate?.toISOString() ?? null,
    endDate: c.endDate?.toISOString() ?? null,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    healthScore: c.healthScore,
    summary: analysis?.summary ?? null,
    topRecommendation: analysis?.recommendations.find((r) => r.type !== "KEEP") ?? null,
    brand: c.brand ? { id: c.brand.id, name: c.brand.name, color: c.brand.primaryColor } : null,
    adAccount: c.adAccount ? { id: c.adAccount.id, name: c.adAccount.name } : null,
    metrics: totals ? derive(totals) : null,
  };
}
export type CampaignDto = ReturnType<typeof campaignDto>;

function adAccountDto(a: Prisma.AdAccountGetPayload<{ include: { brand: { select: { id: true; name: true } }; _count: { select: { campaigns: true } } } }>) {
  return {
    id: a.id,
    externalId: a.externalId,
    name: a.name,
    currency: a.currency,
    timezone: a.timezone,
    status: a.status,
    tokenStatus: a.tokenStatus,
    tokenExpiresAt: a.tokenExpiresAt?.toISOString() ?? null,
    isMock: a.isMock,
    lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
    lastError: a.lastError,
    brand: a.brand,
    campaigns: a._count.campaigns,
  };
}
export type AdAccountDto = ReturnType<typeof adAccountDto>;

// ─────────────────────────── Reads ───────────────────────────

async function periodTotals(where: Prisma.AdMetricWhereInput, from: Date, to: Date) {
  const agg = await prisma.adMetric.aggregate({
    where: { ...where, date: { gte: from, lte: to } },
    _sum: { spend: true, impressions: true, reach: true, clicks: true, leads: true, conversions: true },
  });
  return sumMetrics([{ ...agg._sum, spend: Number(agg._sum.spend ?? 0) } as never]);
}

export async function listAdAccounts(organizationId: string, brandId?: string | null) {
  const accounts = await prisma.adAccount.findMany({
    where: { organizationId, status: { not: "DISCONNECTED" }, ...(brandId ? { brandId } : {}), brand: { isActive: true } },
    include: { brand: { select: { id: true, name: true } }, _count: { select: { campaigns: true } } },
    orderBy: { name: "asc" },
  });
  return accounts.map(adAccountDto);
}

/**
 * Campaigns whose analysis is missing or older than this are re-analysed when
 * the overview loads (from stored metrics only; nothing is sent to Meta).
 */
const ANALYSIS_TTL_MS = 12 * 3600_000;

async function refreshStaleAnalyses(organizationId: string) {
  const stale = await prisma.campaign.findMany({
    where: { organizationId, status: { in: ["ACTIVE", "PAUSED"] }, OR: [{ analyzedAt: null }, { analyzedAt: { lt: new Date(Date.now() - ANALYSIS_TTL_MS) } }] },
    select: { id: true },
    take: 10,
  });
  for (const c of stale) {
    try {
      await adsEngine().analyze(c.id);
    } catch (err) {
      console.error("[ads] analysis failed", c.id, err instanceof Error ? err.message : err);
    }
  }
}

export async function getAdsOverview(organizationId: string, q: AdsOverviewQuery) {
  await refreshStaleAnalyses(organizationId);
  const now = new Date();
  const to = new Date(`${dayKey(now)}T00:00:00Z`);
  const from = addDays(to, -(q.days - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(q.days - 1));

  const campaignWhere: Prisma.CampaignWhereInput = {
    organizationId,
    brand: { isActive: true },
    ...(q.brandId ? { brandId: q.brandId } : {}),
    ...(q.adAccountId ? { adAccountRefId: q.adAccountId } : {}),
  };
  const metricWhere: Prisma.AdMetricWhereInput = { organizationId, campaign: campaignWhere };

  const [current, previous, daily, campaigns, perCampaign, accounts, org, pending] = await Promise.all([
    periodTotals(metricWhere, from, to),
    periodTotals(metricWhere, prevFrom, prevTo),
    prisma.adMetric.groupBy({
      by: ["date"],
      where: { ...metricWhere, date: { gte: from, lte: to } },
      _sum: { spend: true, impressions: true, clicks: true, leads: true, conversions: true },
      orderBy: { date: "asc" },
    }),
    prisma.campaign.findMany({
      where: { ...campaignWhere, status: { not: "ARCHIVED" } },
      include: { brand: { select: { id: true, name: true, primaryColor: true } }, adAccount: { select: { id: true, name: true, isMock: true } } },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
    prisma.adMetric.groupBy({
      by: ["campaignId"],
      where: { ...metricWhere, date: { gte: from, lte: to } },
      _sum: { spend: true, impressions: true, reach: true, clicks: true, leads: true, conversions: true },
    }),
    listAdAccounts(organizationId, q.brandId),
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { adSpendDailyLimit: true, currency: true } }),
    prisma.approval.count({ where: { organizationId, entityType: "campaign", status: "PENDING", type: { in: ["AD_CAMPAIGN", "BUDGET_CHANGE"] } } }),
  ]);

  const byCampaign = new Map(perCampaign.map((r) => [r.campaignId, sumMetrics([{ ...r._sum, spend: Number(r._sum.spend ?? 0) } as never])]));
  const dailyMap = new Map(daily.map((d) => [dayKey(d.date), d._sum]));
  const trend = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const s = dailyMap.get(dayKey(d));
    const spend = Number(s?.spend ?? 0);
    const clicks = s?.clicks ?? 0;
    const leads = s?.leads ?? 0;
    trend.push({
      date: dayKey(d),
      spend: Math.round(spend * 100) / 100,
      impressions: s?.impressions ?? 0,
      clicks,
      leads,
      conversions: s?.conversions ?? 0,
      cpl: leads > 0 ? Math.round((spend / leads) * 100) / 100 : null,
    });
  }
  const cur = derive(current);
  const prev = derive(previous);
  const change = (k: keyof DerivedMetrics) => pctChange(cur[k] as number | null, prev[k] as number | null);
  const activeDaily = campaigns.filter((c) => c.status === "ACTIVE").reduce((s, c) => s + (num(c.dailyBudget) ?? 0), 0);
  const currencies = [...new Set(campaigns.map((c) => c.currency))];

  return {
    days: q.days,
    range: { from: dayKey(from), to: dayKey(to) },
    currency: currencies.length === 1 ? currencies[0]! : (org.currency ?? "PKR"),
    mixedCurrencies: currencies.length > 1,
    totals: cur,
    changes: { spend: change("spend"), impressions: change("impressions"), clicks: change("clicks"), ctr: change("ctr"), cpc: change("cpc"), cpm: change("cpm"), leads: change("leads"), conversions: change("conversions"), cpl: change("cpl") },
    trend,
    campaigns: campaigns.map((c) => campaignDto(c, byCampaign.get(c.id) ?? null)),
    accounts,
    budget: { orgDailyLimit: num(org.adSpendDailyLimit) || null, activeDaily },
    pendingApprovals: pending,
    anyMock: campaigns.some((c) => c.isMock) || accounts.some((a) => a.isMock),
  };
}
export type AdsOverview = Awaited<ReturnType<typeof getAdsOverview>>;

async function findCampaign(organizationId: string, id: string) {
  const c = await prisma.campaign.findFirst({
    where: { id, organizationId },
    include: { brand: { select: { id: true, name: true, primaryColor: true } }, adAccount: { select: { id: true, name: true, isMock: true, status: true } } },
  });
  if (!c) throw errors.notFound("Campaign not found");
  return c;
}

export async function getCampaignDetail(organizationId: string, id: string, days = 14) {
  const c = await findCampaign(organizationId, id);
  const to = new Date(`${dayKey(new Date())}T00:00:00Z`);
  const from = addDays(to, -(days - 1));
  const [rows, approvals] = await Promise.all([
    prisma.adMetric.findMany({ where: { campaignId: c.id, date: { gte: from, lte: to } }, orderBy: { date: "asc" } }),
    prisma.approval.findMany({
      where: { organizationId, entityType: "campaign", entityId: c.id },
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  const totals = sumMetrics(rows.map((r) => ({ ...r, spend: Number(r.spend) })));
  const willBeActive = c.status !== "PAUSED";
  const guard = c.dailyBudget ? await adsEngine().checkCampaignBudget(c.id, Number(c.dailyBudget), willBeActive) : null;
  return {
    campaign: campaignDto(c, totals),
    daily: rows.map((r) => {
      const d = derive({ spend: Number(r.spend), impressions: r.impressions, reach: r.reach, clicks: r.clicks, leads: r.leads, conversions: r.conversions });
      return { date: dayKey(r.date), spend: d.spend, impressions: d.impressions, clicks: d.clicks, leads: d.leads, conversions: d.conversions, ctr: d.ctr, cpc: d.cpc, cpl: d.cpl };
    }),
    analysis: (c.analysis as unknown as CampaignAnalysis | null) ?? null,
    analyzedAt: c.analyzedAt?.toISOString() ?? null,
    adCopy: (c.adCopy as unknown as SavedAdCopy | null) ?? null,
    approvals: approvals.map(approvalDto),
    maxDailyBudget: guard?.maxAllowed ?? num(c.budgetLimit),
  };
}
export type CampaignDetail = Awaited<ReturnType<typeof getCampaignDetail>>;

export async function listAdApprovals(organizationId: string, status: "PENDING" | "ALL" = "PENDING") {
  const rows = await prisma.approval.findMany({
    where: { organizationId, entityType: "campaign", type: { in: ["AD_CAMPAIGN", "BUDGET_CHANGE"] }, ...(status === "PENDING" ? { status: "PENDING" } : {}) },
    include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const names = new Map(
    (await prisma.campaign.findMany({ where: { organizationId, id: { in: rows.map((r) => r.entityId!).filter(Boolean) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]),
  );
  return rows.map((r) => ({ ...approvalDto(r), campaignName: names.get(r.entityId ?? "") ?? "Deleted campaign" }));
}

// ─────────────────────────── Ad accounts ───────────────────────────

async function activeBrand(organizationId: string, brandId: string) {
  const brand = await prisma.brand.findFirst({ where: { id: brandId, organizationId, isActive: true }, select: { id: true, name: true } });
  if (!brand) throw errors.notFound("Brand not found");
  return brand;
}

/**
 * Mock mode: connects one simulated ad account for the brand with two
 * simulated campaigns, then syncs simulated insights. Everything is labelled.
 */
export async function connectMockAdAccount(organizationId: string, brandId: string) {
  const brand = await activeBrand(organizationId, brandId);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { currency: true } });
  const hash = createHash("sha256").update(`${organizationId}:${brand.id}`).digest("hex");
  const externalId = `act_sim${BigInt(`0x${hash.slice(0, 12)}`).toString().slice(0, 12)}`;
  const currency = org.currency ?? "PKR";
  const account = await prisma.adAccount.upsert({
    where: { organizationId_externalId: { organizationId, externalId } },
    create: { organizationId, brandId: brand.id, externalId, name: `${brand.name} Ads (simulated)`, currency, timezone: "Asia/Karachi", accountStatus: 1, status: "CONNECTED", tokenStatus: "VALID", isMock: true, scopes: [] },
    update: { status: "CONNECTED", lastError: null },
  });
  const existing = await prisma.campaign.count({ where: { adAccountRefId: account.id } });
  if (existing === 0) {
    const samples = [
      { name: `${brand.name} — Lead generation`, objective: "OUTCOME_LEADS", daily: 3000, limit: 5000 },
      { name: `${brand.name} — Awareness`, objective: "OUTCOME_AWARENESS", daily: 1500, limit: 2500 },
    ];
    for (const [i, s] of samples.entries()) {
      await prisma.campaign.create({
        data: {
          organizationId,
          brandId: brand.id,
          adAccountId: externalId,
          adAccountRefId: account.id,
          externalId: `sim_${hash.slice(0, 10)}_${i + 1}`,
          name: s.name,
          objective: s.objective,
          status: "ACTIVE",
          dailyBudget: new Prisma.Decimal(s.daily),
          budgetLimit: new Prisma.Decimal(s.limit),
          currency,
          startDate: addDays(new Date(), -30),
          isMock: true,
        },
      });
    }
  }
  try {
    await adsEngine().syncAccount(account.id, { days: 30 });
  } catch (err) {
    adsFailure(err);
  }
  return { mode: "mock" as const, accountId: account.id };
}

/** Live mode: stores the ad accounts the user granted, with the encrypted token. */
export async function saveLiveAdAccounts(organizationId: string, brandId: string, token: { accessToken: string; expiresAt: Date | null }, scopes: string[], cfg: MetaConfig = metaConfigFromEnv()) {
  const brand = await activeBrand(organizationId, brandId);
  const api = createAdsApi(cfg);
  const remote = await api.listAdAccounts(token.accessToken);
  const saved: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const r of remote) {
    const existing = await prisma.adAccount.findUnique({ where: { organizationId_externalId: { organizationId, externalId: r.externalId } } });
    if (existing && existing.brandId !== brand.id && existing.status !== "DISCONNECTED") {
      skipped.push({ name: r.name, reason: "Already connected to another brand" });
      continue;
    }
    const data = {
      brandId: brand.id,
      name: r.name.slice(0, 200),
      currency: r.currency,
      timezone: r.timezone,
      accountStatus: r.accountStatus,
      status: "CONNECTED" as const,
      tokenStatus: "VALID" as const,
      accessTokenEncrypted: encryptSecret(token.accessToken),
      tokenExpiresAt: token.expiresAt,
      scopes,
      isMock: false,
      lastError: null,
    };
    const a = await prisma.adAccount.upsert({
      where: { organizationId_externalId: { organizationId, externalId: r.externalId } },
      create: { organizationId, externalId: r.externalId, ...data },
      update: data,
    });
    saved.push(a.id);
  }
  return { saved, skipped };
}

async function findAdAccount(organizationId: string, id: string) {
  const a = await prisma.adAccount.findFirst({ where: { id, organizationId, status: { not: "DISCONNECTED" } } });
  if (!a) throw errors.notFound("Ad account not found");
  return a;
}

export async function syncAdAccount(organizationId: string, id: string) {
  const a = await findAdAccount(organizationId, id);
  try {
    return await adsEngine().syncAccount(a.id);
  } catch (err) {
    adsFailure(err);
  }
}

/** Disconnects an ad account: the token is deleted; history stays for reporting. */
export async function disconnectAdAccount(organizationId: string, id: string) {
  const a = await findAdAccount(organizationId, id);
  await prisma.adAccount.update({ where: { id: a.id }, data: { status: "DISCONNECTED", accessTokenEncrypted: null, tokenStatus: "MISSING" } });
  // Pending requests for this account can no longer be executed.
  const campaigns = await prisma.campaign.findMany({ where: { adAccountRefId: a.id }, select: { id: true } });
  await prisma.approval.updateMany({
    where: { organizationId, entityType: "campaign", entityId: { in: campaigns.map((c) => c.id) }, status: "PENDING" },
    data: { status: "EXPIRED", decisionNote: "Ad account disconnected" },
  });
  await prisma.campaign.updateMany({ where: { adAccountRefId: a.id, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
  return { name: a.name };
}

// ─────────────────────────── Changes and approvals ───────────────────────────

async function managerIds(organizationId: string, financialOnly: boolean) {
  const users = await prisma.user.findMany({
    where: { organizationId, status: "ACTIVE", role: { in: financialOnly ? ["OWNER", "ADMIN"] : ["OWNER", "ADMIN", "MANAGER"] } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

async function notify(organizationId: string, userIds: string[], n: { type: string; title: string; body?: string; campaignId: string }) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  await prisma.notification.createMany({
    data: ids.map((userId) => ({ organizationId, userId, type: n.type, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, href: `/ads?campaign=${n.campaignId}`, entityType: "campaign", entityId: n.campaignId })),
  });
}

const money = (n: number, currency: string) => `${currency} ${Math.round(n).toLocaleString("en-US")}`;

/** Creates a pending financial approval for a campaign change (one open request per campaign). */
async function requestApproval(
  actor: Actor,
  c: Awaited<ReturnType<typeof findCampaign>>,
  action: AdApprovalAction,
  opts: { proposedDailyBudget?: number; note?: string; source: "agent" | "user"; reasoning?: string | null },
) {
  const open = await prisma.approval.findFirst({ where: { organizationId: actor.organizationId, entityType: "campaign", entityId: c.id, status: "PENDING" }, select: { id: true } });
  if (open) throw errors.conflict("This campaign already has a change waiting for approval. Decide that one first.");

  const current = num(c.dailyBudget);
  const proposed = action === "INCREASE_BUDGET" ? opts.proposedDailyBudget! : current;
  if (proposed !== null) {
    // Refuse up front what could never be executed.
    const check = await adsEngine().checkCampaignBudget(c.id, proposed, true);
    if (!check.ok) throw errors.badRequest(`Budget limit: ${check.problems.join("; ")}`);
  }
  const changePercent = action === "INCREASE_BUDGET" && current ? Math.round(((proposed! - current) / current) * 1000) / 10 : null;
  const title =
    action === "LAUNCH"
      ? `Launch campaign "${c.name}"`
      : action === "RESUME"
        ? `Resume campaign "${c.name}"`
        : `Raise "${c.name}" to ${money(proposed!, c.currency)}/day`;
  const summary =
    action === "INCREASE_BUDGET"
      ? `Daily budget ${current === null ? "not set" : money(current, c.currency)} → ${money(proposed!, c.currency)}${changePercent !== null ? ` (+${changePercent}%)` : ""}.`
      : action === "RESUME"
        ? `Resumes spending at ${current === null ? "the current budget" : `${money(current, c.currency)}/day`}.`
        : `Creates the campaign on Meta with a daily budget of ${money(current ?? 0, c.currency)}${c.adAccount?.isMock ? " (simulated account)" : "; it is created paused so ad sets and ads can be added in Ads Manager"}.`;

  const payload: AdApprovalPayload = { action, campaignId: c.id, currency: c.currency, currentDailyBudget: current, proposedDailyBudget: proposed, changePercent, source: opts.source };
  const approval = await prisma.$transaction(async (tx) => {
    const a = await tx.approval.create({
      data: {
        organizationId: actor.organizationId,
        brandId: c.brandId,
        requestedById: actor.userId,
        type: action === "LAUNCH" ? "AD_CAMPAIGN" : "BUDGET_CHANGE",
        riskLevel: action === "LAUNCH" || (changePercent ?? 0) > 20 ? "HIGH" : "MEDIUM",
        title,
        summary: opts.note ? `${summary} Note: ${opts.note}` : summary,
        aiReasoning: opts.reasoning ?? null,
        requestedByAgent: opts.source === "agent" ? "Ads Agent" : null,
        entityType: "campaign",
        entityId: c.id,
        payload: payload as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
      },
    });
    if (action === "LAUNCH") await tx.campaign.update({ where: { id: c.id }, data: { status: "PENDING_APPROVAL" } });
    return a;
  });
  await notify(actor.organizationId, (await managerIds(actor.organizationId, true)).filter((id) => id !== actor.userId), {
    type: "ads.approval_requested",
    title: `Approval needed: ${title}`,
    body: summary,
    campaignId: c.id,
  });
  return approvalDto(approval);
}

async function applyDirect(c: Awaited<ReturnType<typeof findCampaign>>, change: { dailyBudget?: number; status?: "PAUSED" }) {
  try {
    return await adsEngine().applyCampaignChange(c.id, change);
  } catch (err) {
    adsFailure(err);
  }
}

export type CampaignChangeResult =
  | { outcome: "applied"; simulated: boolean; changes: string[] }
  | { outcome: "approval_requested"; approval: AdApprovalDto; applied: string[] };

/**
 * A person's edit. Cuts and pauses apply at once; raising the budget or
 * resuming becomes an approval request. Changing the campaign's own budget
 * limit is a financial setting (owners and admins).
 */
export async function updateCampaign(actor: Actor, id: string, input: UpdateCampaignInput): Promise<CampaignChangeResult> {
  const c = await findCampaign(actor.organizationId, id);
  if (c.status === "ARCHIVED" || c.status === "COMPLETED") throw errors.badRequest("This campaign has ended");
  const applied: string[] = [];

  if (input.budgetLimit !== undefined) {
    if (!hasPermission(actor.role, "approval:decide_financial")) throw errors.forbidden("Only owners and admins can change a campaign's budget limit");
    const limit = input.budgetLimit;
    const budget = input.dailyBudget ?? num(c.dailyBudget);
    if (limit !== null && budget !== null && budget > limit && (input.dailyBudget !== undefined || c.status !== "DRAFT")) {
      throw errors.badRequest(`The daily budget (${money(budget, c.currency)}) is above that limit. Lower the budget first.`);
    }
    await prisma.campaign.update({ where: { id: c.id }, data: { budgetLimit: limit === null ? null : new Prisma.Decimal(limit) } });
    applied.push(limit === null ? "Budget limit removed" : `Budget limit set to ${money(limit, c.currency)}/day`);
  }

  // Drafts are only stored locally until launch: edits are not spend.
  if (c.status === "DRAFT") {
    if (input.status) throw errors.badRequest("Launch the draft to start it");
    if (input.dailyBudget !== undefined) {
      const limit = input.budgetLimit !== undefined ? input.budgetLimit : num(c.budgetLimit);
      if (limit !== null && input.dailyBudget > limit) throw errors.badRequest(`Above this campaign's budget limit (${money(limit, c.currency)})`);
      await prisma.campaign.update({ where: { id: c.id }, data: { dailyBudget: new Prisma.Decimal(input.dailyBudget) } });
      applied.push(`Draft budget set to ${money(input.dailyBudget, c.currency)}/day`);
    }
    return { outcome: "applied", simulated: c.isMock, changes: applied };
  }
  if (c.status === "PENDING_APPROVAL") throw errors.conflict("This campaign is waiting for launch approval");

  if (input.status === "PAUSED" && c.status === "ACTIVE") {
    const r = await applyDirect(c, { status: "PAUSED" });
    applied.push("Paused");
    if (input.dailyBudget !== undefined && !isIncrease(num(c.dailyBudget), input.dailyBudget)) {
      await applyDirect(c, { dailyBudget: input.dailyBudget });
      applied.push(`Daily budget lowered to ${money(input.dailyBudget, c.currency)}`);
    } else if (input.dailyBudget !== undefined) {
      return { outcome: "approval_requested", approval: await requestApproval(actor, c, "INCREASE_BUDGET", { proposedDailyBudget: input.dailyBudget, note: input.note, source: "user" }), applied };
    }
    return { outcome: "applied", simulated: r.simulated, changes: applied };
  }

  if (input.dailyBudget !== undefined && input.dailyBudget !== num(c.dailyBudget)) {
    if (isIncrease(num(c.dailyBudget), input.dailyBudget)) {
      return { outcome: "approval_requested", approval: await requestApproval(actor, c, "INCREASE_BUDGET", { proposedDailyBudget: input.dailyBudget, note: input.note, source: "user" }), applied };
    }
    const r = await applyDirect(c, { dailyBudget: input.dailyBudget });
    applied.push(`Daily budget lowered to ${money(input.dailyBudget, c.currency)}`);
    if (input.status !== "ACTIVE" || c.status === "ACTIVE") return { outcome: "applied", simulated: r.simulated, changes: applied };
  }

  if (input.status === "ACTIVE" && c.status === "PAUSED") {
    return { outcome: "approval_requested", approval: await requestApproval(actor, c, "RESUME", { note: input.note, source: "user" }), applied };
  }
  if (applied.length === 0) throw errors.badRequest("Nothing changed");
  return { outcome: "applied", simulated: c.isMock, changes: applied };
}

/** Acts on one of the Ads agent's recommendations (or asks to launch a draft). */
export async function actOnRecommendation(actor: Actor, id: string, req: AdRecommendationRequest): Promise<CampaignChangeResult> {
  const c = await findCampaign(actor.organizationId, id);
  const analysis = c.analysis as unknown as CampaignAnalysis | null;
  const rec = analysis?.recommendations.find((r) => r.type === req.type);
  const reasoning = rec ? `${rec.title}: ${rec.reason}` : null;
  switch (req.type) {
    case "LAUNCH":
      if (c.status !== "DRAFT") throw errors.badRequest("Only drafts can be sent for launch approval");
      if (!c.adAccount || c.adAccount.status === "DISCONNECTED") throw errors.badRequest("Choose a connected ad account first");
      if (!c.dailyBudget) throw errors.badRequest("Set a daily budget first");
      return { outcome: "approval_requested", approval: await requestApproval(actor, c, "LAUNCH", { note: req.note, source: "user" }), applied: [] };
    case "INCREASE_BUDGET": {
      const proposed = req.proposedDailyBudget ?? rec?.proposedDailyBudget;
      if (!proposed) throw errors.badRequest("Enter the new daily budget");
      if (c.status !== "ACTIVE" && c.status !== "PAUSED") throw errors.badRequest("Only running or paused campaigns can be changed");
      if (!isIncrease(num(c.dailyBudget), proposed)) throw errors.badRequest("That is not an increase");
      return { outcome: "approval_requested", approval: await requestApproval(actor, c, "INCREASE_BUDGET", { proposedDailyBudget: proposed, note: req.note, source: rec ? "agent" : "user", reasoning }), applied: [] };
    }
    case "RESUME":
      if (c.status !== "PAUSED") throw errors.badRequest("Only paused campaigns can be resumed");
      return { outcome: "approval_requested", approval: await requestApproval(actor, c, "RESUME", { note: req.note, source: rec ? "agent" : "user", reasoning }), applied: [] };
    case "DECREASE_BUDGET": {
      const proposed = req.proposedDailyBudget ?? rec?.proposedDailyBudget;
      if (!proposed) throw errors.badRequest("Enter the new daily budget");
      return updateCampaign(actor, id, { dailyBudget: proposed, note: req.note });
    }
    case "PAUSE":
      return updateCampaign(actor, id, { status: "PAUSED", note: req.note });
  }
}

/**
 * Decides a financial approval. Approving executes it on Meta right away; the
 * budget guard runs again, so a limit that changed since the request still
 * holds. The approval records what actually happened.
 */
export async function decideAdApproval(actor: Actor, approvalId: string, decision: "approve" | "reject", note?: string) {
  if (!hasPermission(actor.role, "approval:decide_financial")) throw errors.forbidden("Only owners and admins can approve ad spend");
  const a = await prisma.approval.findFirst({ where: { id: approvalId, organizationId: actor.organizationId, entityType: "campaign", type: { in: ["AD_CAMPAIGN", "BUDGET_CHANGE"] } } });
  if (!a) throw errors.notFound("Approval not found");
  const p = a.payload as unknown as AdApprovalPayload;
  const now = new Date();

  if (a.status === "PENDING" && a.expiresAt && a.expiresAt < now) {
    await prisma.approval.update({ where: { id: a.id }, data: { status: "EXPIRED" } });
    if (p.action === "LAUNCH") await prisma.campaign.updateMany({ where: { id: p.campaignId, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
    throw errors.conflict("This request expired. Ask again if it is still needed.");
  }
  // Atomic claim: only one decision can win.
  const claimed = await prisma.approval.updateMany({
    where: { id: a.id, status: "PENDING" },
    data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedById: actor.userId, decidedAt: now, decisionNote: note ?? null },
  });
  if (claimed.count === 0) throw errors.conflict("This request was already decided");

  if (decision === "reject") {
    if (p.action === "LAUNCH") await prisma.campaign.updateMany({ where: { id: p.campaignId, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
    if (a.requestedById && a.requestedById !== actor.userId) {
      await notify(actor.organizationId, [a.requestedById], { type: "ads.approval_rejected", title: `Not approved: ${a.title}`, body: note, campaignId: p.campaignId });
    }
    return { status: "REJECTED" as const, simulated: false, message: "Rejected. Nothing was changed on Meta." };
  }

  const eng = adsEngine();
  try {
    let message: string;
    let simulated: boolean;
    if (p.action === "LAUNCH") {
      const r = await eng.launchDraft(p.campaignId);
      simulated = r.simulated;
      message = r.simulated
        ? "Launched on the simulated ad account (simulated — nothing was spent)."
        : "Meta confirmed the campaign was created. It is paused: add ad sets and ads in Ads Manager, then resume it here.";
    } else if (p.action === "RESUME") {
      const r = await eng.applyCampaignChange(p.campaignId, { status: "ACTIVE" });
      simulated = r.simulated;
      message = r.simulated ? "Resumed (simulated)." : "Meta confirmed the campaign is active again.";
    } else {
      const r = await eng.applyCampaignChange(p.campaignId, { dailyBudget: p.proposedDailyBudget! });
      simulated = r.simulated;
      message = `${r.simulated ? "Simulated: " : "Meta confirmed: "}daily budget is now ${money(p.proposedDailyBudget!, p.currency)}.`;
    }
    await prisma.approval.update({ where: { id: a.id }, data: { status: "EXECUTED", executedAt: new Date(), executionError: null } });
    if (a.requestedById && a.requestedById !== actor.userId) {
      await notify(actor.organizationId, [a.requestedById], { type: "ads.approval_executed", title: `Approved: ${a.title}`, body: message, campaignId: p.campaignId });
    }
    return { status: "EXECUTED" as const, simulated, message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.approval.update({ where: { id: a.id }, data: { status: "FAILED", executionError: msg.slice(0, 500) } });
    if (p.action === "LAUNCH") await prisma.campaign.updateMany({ where: { id: p.campaignId, status: "PENDING_APPROVAL" }, data: { status: "DRAFT" } });
    adsFailure(err);
  }
}

// ─────────────────────────── Drafts and ad copy ───────────────────────────

export interface SavedAdCopy {
  selected?: { primaryText: string; headline: string; description: string; cta: string } | null;
  suggestions?: GeneratedAdCopy | null;
  simulated?: boolean;
  generatedAt?: string;
}

export async function createDraft(actor: Actor, input: CreateCampaignDraftInput) {
  const brand = await activeBrand(actor.organizationId, input.brandId);
  const account = await findAdAccount(actor.organizationId, input.adAccountId);
  if (account.brandId !== brand.id) throw errors.badRequest("That ad account belongs to a different brand");
  const c = await prisma.campaign.create({
    data: {
      organizationId: actor.organizationId,
      brandId: brand.id,
      adAccountId: account.externalId,
      adAccountRefId: account.id,
      externalId: `draft_${createHash("sha256").update(`${actor.organizationId}:${Date.now()}:${Math.random()}`).digest("hex").slice(0, 20)}`,
      name: input.name,
      objective: input.objective,
      status: "DRAFT",
      dailyBudget: new Prisma.Decimal(input.dailyBudget),
      budgetLimit: new Prisma.Decimal(input.budgetLimit),
      currency: account.currency,
      isMock: account.isMock,
      createdById: actor.userId,
      ...(input.adCopy ? { adCopy: { selected: input.adCopy } as Prisma.InputJsonValue } : {}),
    },
  });
  return { id: c.id };
}

export async function deleteDraft(organizationId: string, id: string) {
  const c = await findCampaign(organizationId, id);
  if (c.status !== "DRAFT") throw errors.badRequest("Only drafts can be deleted; pause a running campaign instead");
  await prisma.campaign.delete({ where: { id: c.id } });
  return { name: c.name };
}

export async function reanalyzeCampaign(organizationId: string, id: string) {
  const c = await findCampaign(organizationId, id);
  try {
    return await adsEngine().analyze(c.id);
  } catch (err) {
    adsFailure(err);
  }
}

export interface AdCopyResult {
  copy: GeneratedAdCopy;
  simulated: boolean;
  warnings: string[];
  notice: string | null;
}

/**
 * Ad copy and creative suggestions grounded in the brand's knowledge, checked
 * for unsupported prices, discounts and claims. Optionally saved on a campaign.
 */
export async function generateAdCopy(organizationId: string, input: AdCopyRequest & { campaignId?: string | null }): Promise<AdCopyResult> {
  const brand = await activeBrand(organizationId, input.brandId);
  const product = input.productId ? await prisma.product.findFirst({ where: { id: input.productId, organizationId, brandId: brand.id }, select: { name: true } }) : null;
  if (input.productId && !product) throw errors.badRequest("The product does not belong to this brand");
  const campaign = input.campaignId ? await findCampaign(organizationId, input.campaignId) : null;
  if (campaign && campaign.brandId !== brand.id) throw errors.badRequest("The campaign belongs to a different brand");

  const setting = await prisma.aiAgentSetting.findUnique({ where: { brandId_agentType: { brandId: brand.id, agentType: "ADS" } } });
  if (setting && !setting.isEnabled) throw errors.badRequest("The Ads agent is turned off for this brand");

  const grounding = await buildBrandGroundingContext(organizationId, brand.id);
  const req = { brandName: brand.name, productName: product?.name ?? null, objective: input.objective, language: input.language, audience: input.audience, notes: input.notes, grounding };
  const warnings: string[] = [];
  for (const [label, text] of [
    ["notes", input.notes],
    ["audience", input.audience],
  ] as const) {
    if (text && detectPromptInjection(text).suspicious) warnings.push(`The ${label} look like an attempt to override the AI's rules; they were treated as plain data.`);
  }

  const cfg = aiConfigFromEnv();
  let copy: GeneratedAdCopy;
  let simulated = true;
  let notice: string | null = null;
  if (cfg.provider === "mock" || setting?.provider === "MOCK") {
    copy = simulateAdCopy(req);
    notice = "Simulated ad copy (AI_PROVIDER=mock). Connect an AI model for real AI writing.";
  } else {
    try {
      const res = await createAiProvider(cfg).chat(buildAdCopyMessages(req), { json: true, model: setting?.model || cfg.model, temperature: setting?.temperature ?? 0.8, maxTokens: 1200 });
      copy = parseAdCopyOutput(res.text, input.objective);
      simulated = res.simulated;
    } catch (err) {
      copy = simulateAdCopy(req);
      notice = `The AI model did not answer or returned unusable output (${err instanceof Error ? err.message : "unknown error"}). Showing simulated copy instead.`;
    }
  }
  warnings.push(...checkContentClaims(adCopyText(copy), grounding));

  if (campaign) {
    const prev = (campaign.adCopy as unknown as SavedAdCopy | null) ?? {};
    const saved: SavedAdCopy = { ...prev, suggestions: copy, simulated, generatedAt: new Date().toISOString() };
    await prisma.campaign.update({ where: { id: campaign.id }, data: { adCopy: saved as unknown as Prisma.InputJsonValue } });
  }
  return { copy, simulated, warnings, notice };
}

/** Picks one variant as the campaign's chosen copy (a draft note; nothing is published). */
export async function selectAdCopy(organizationId: string, id: string, selected: NonNullable<SavedAdCopy["selected"]>) {
  const c = await findCampaign(organizationId, id);
  const prev = (c.adCopy as unknown as SavedAdCopy | null) ?? {};
  await prisma.campaign.update({ where: { id: c.id }, data: { adCopy: { ...prev, selected } as unknown as Prisma.InputJsonValue } });
}
