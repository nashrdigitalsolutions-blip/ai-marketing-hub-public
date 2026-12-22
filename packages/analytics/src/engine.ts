/**
 * Ads engine: syncs campaigns and daily insights from the Meta Marketing API
 * (or the simulator), analyses each campaign and applies changes a person
 * approved. Everything is scoped by organization. A change is written to the
 * database only after Meta (or the simulator) confirmed it.
 */
import { prisma as defaultPrisma, Prisma, type CampaignStatus, type PrismaClient } from "@aimh/database";
import { createAdsApi, MetaApiError, metaConfigFromEnv, MockAdsApi, type MetaAdsApi, type MetaConfig } from "@aimh/meta";
import { decryptSecret } from "@aimh/shared/server";
import { analyzeCampaign, type CampaignAnalysis, type DailyRow } from "./analysis";
import { checkBudget, isIncrease } from "./budget";
import { derive, sumMetrics, type DerivedMetrics } from "./metrics";

export const ADS_WORKFLOW_KEY = "ads-analytics";
/** Accounts are re-synced when their data is older than this. */
export const SYNC_INTERVAL_MS = 6 * 3600_000;
export const SYNC_DAYS = 14;

export class AdsError extends Error {
  constructor(
    public code: "not_found" | "budget_guard" | "meta_error" | "not_configured" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "AdsError";
  }
}

export interface AdsDeps {
  prisma?: PrismaClient;
  now?: () => Date;
  log?: (msg: string) => void;
  metaConfig?: MetaConfig;
  /** Overrides for tests. */
  liveApi?: MetaAdsApi;
  mockApi?: MetaAdsApi;
}

export interface SyncResult {
  campaigns: number;
  rows: number;
  analyzed: number;
  simulated: boolean;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class AdsEngine {
  readonly prisma: PrismaClient;
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;
  private readonly cfg: MetaConfig;
  private readonly mockApi: MetaAdsApi;
  private liveApiInstance: MetaAdsApi | undefined;

  constructor(deps: AdsDeps = {}) {
    this.prisma = deps.prisma ?? defaultPrisma;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.error(m));
    this.cfg = deps.metaConfig ?? metaConfigFromEnv();
    this.mockApi = deps.mockApi ?? new MockAdsApi();
    this.liveApiInstance = deps.liveApi;
  }

  /** Simulated accounts always use the simulator; real ones need live Meta mode. */
  api(simulated: boolean): MetaAdsApi {
    if (simulated) return this.mockApi;
    if (!this.liveApiInstance) {
      if (this.cfg.mode !== "live") throw new AdsError("not_configured", "This ad account is a real Meta account, but the app is in mock mode (META_MODE=mock).");
      this.liveApiInstance = createAdsApi(this.cfg);
    }
    return this.liveApiInstance;
  }

  private token(account: { isMock: boolean; accessTokenEncrypted: string | null }): string {
    if (account.isMock) return "simulated";
    if (!account.accessTokenEncrypted) throw new AdsError("not_configured", "Reconnect this ad account: no access token is stored.");
    return decryptSecret(account.accessTokenEncrypted);
  }

  // ─────────────────────────── Sync ───────────────────────────

  async syncAccount(adAccountId: string, opts: { days?: number } = {}): Promise<SyncResult> {
    const db = this.prisma;
    const started = Date.now();
    const account = await db.adAccount.findUnique({ where: { id: adAccountId } });
    if (!account || account.status === "DISCONNECTED") throw new AdsError("not_found", "Ad account not found");
    const api = this.api(account.isMock);
    const days = Math.min(Math.max(opts.days ?? SYNC_DAYS, 1), 90);
    const now = this.now();
    try {
      const token = this.token(account);
      if (!account.isMock) await this.importCampaigns(account, token, api);

      const campaigns = await db.campaign.findMany({ where: { adAccountRefId: account.id, status: { notIn: ["DRAFT", "PENDING_APPROVAL"] } } });
      const byExternal = new Map(campaigns.map((c) => [c.externalId, c]));
      const since = dayKey(addDays(now, -(days - 1)));
      const until = dayKey(now);
      const rows = await api.insights(
        account.externalId,
        token,
        since,
        until,
        campaigns.map((c) => ({ externalId: c.externalId, dailyBudget: num(c.dailyBudget), objective: c.objective, status: c.status })),
      );
      let written = 0;
      for (const r of rows) {
        const campaign = byExternal.get(r.campaignExternalId);
        if (!campaign) continue;
        const date = new Date(`${r.date}T00:00:00Z`);
        const data = {
          spend: new Prisma.Decimal(r.spend.toFixed(2)),
          impressions: r.impressions,
          reach: r.reach,
          clicks: r.clicks,
          leads: r.leads,
          conversions: r.conversions,
          isMock: account.isMock,
        };
        await db.adMetric.upsert({
          where: { campaignId_date: { campaignId: campaign.id, date } },
          create: { organizationId: account.organizationId, campaignId: campaign.id, date, ...data },
          update: data,
        });
        written++;
      }
      await db.campaign.updateMany({ where: { adAccountRefId: account.id }, data: { lastSyncedAt: now } });
      await db.adAccount.update({ where: { id: account.id }, data: { lastSyncedAt: now, lastError: null, status: "CONNECTED", ...(account.isMock ? {} : { tokenStatus: "VALID" }) } });

      let analyzed = 0;
      for (const c of campaigns) {
        try {
          await this.analyze(c.id);
          analyzed++;
        } catch (err) {
          this.log(`[ads] analysis failed for campaign ${c.id}: ${errorMessage(err)}`);
        }
      }
      await this.logRun(account.organizationId, "ads.synced", "SUCCESS", `Synced ${account.name}: ${campaigns.length} campaign${campaigns.length === 1 ? "" : "s"}, ${written} daily rows${account.isMock ? " (simulated)" : ""}`, { adAccountId: account.id, rows: written, analyzed }, started);
      return { campaigns: campaigns.length, rows: written, analyzed, simulated: account.isMock };
    } catch (err) {
      const message = err instanceof MetaApiError ? `${err.message}${err.code ? ` (Meta code ${err.code})` : ""}` : errorMessage(err);
      const tokenProblem = err instanceof MetaApiError && err.isTokenError;
      await db.adAccount.update({
        where: { id: account.id },
        data: { lastError: message.slice(0, 500), ...(tokenProblem ? { status: "EXPIRED", tokenStatus: "EXPIRED" } : {}) },
      });
      await this.logRun(account.organizationId, "ads.sync_failed", "FAILED", `Sync failed for ${account.name}: ${message}`, { adAccountId: account.id }, started);
      if (err instanceof AdsError) throw err;
      throw new AdsError("meta_error", tokenProblem ? "Meta rejected the ad account token. Reconnect the ad account." : message);
    }
  }

  /** Live accounts: create or update the local campaign rows from Meta's list. */
  private async importCampaigns(account: { id: string; organizationId: string; brandId: string; externalId: string; currency: string }, token: string, api: MetaAdsApi) {
    const remote = await api.listCampaigns(account.externalId, token);
    const now = this.now();
    for (const r of remote) {
      const status: CampaignStatus = r.status === "ACTIVE" ? (r.endDate && r.endDate < now ? "COMPLETED" : "ACTIVE") : r.status === "PAUSED" ? "PAUSED" : "ARCHIVED";
      const data = {
        name: r.name.slice(0, 200),
        objective: r.objective,
        status,
        dailyBudget: r.dailyBudget === null ? null : new Prisma.Decimal(r.dailyBudget),
        lifetimeBudget: r.lifetimeBudget === null ? null : new Prisma.Decimal(r.lifetimeBudget),
        startDate: r.startDate,
        endDate: r.endDate,
        currency: account.currency,
      };
      await this.prisma.campaign.upsert({
        where: { organizationId_externalId: { organizationId: account.organizationId, externalId: r.externalId } },
        create: { organizationId: account.organizationId, brandId: account.brandId, adAccountId: account.externalId, adAccountRefId: account.id, externalId: r.externalId, isMock: false, ...data },
        update: { ...data, adAccountRefId: account.id },
      });
    }
  }

  /** Accounts whose data is older than SYNC_INTERVAL_MS (for the worker / cron). */
  async syncDue(opts: { limit?: number; organizationId?: string } = {}): Promise<{ synced: number; failed: number }> {
    const cutoff = new Date(this.now().getTime() - SYNC_INTERVAL_MS);
    const paused = await this.prisma.automationWorkflow.findMany({ where: { key: ADS_WORKFLOW_KEY, isActive: false }, select: { organizationId: true } });
    const due = await this.prisma.adAccount.findMany({
      where: {
        status: "CONNECTED",
        ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
        ...(paused.length ? { organizationId: { notIn: paused.map((p) => p.organizationId) } } : {}),
        OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: cutoff } }],
      },
      orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
      take: opts.limit ?? 20,
      select: { id: true, isMock: true },
    });
    let synced = 0;
    let failed = 0;
    for (const a of due) {
      if (!a.isMock && this.cfg.mode !== "live" && !this.liveApiInstance) continue;
      try {
        await this.syncAccount(a.id);
        synced++;
      } catch (err) {
        failed++;
        this.log(`[ads] sync failed for ad account ${a.id}: ${errorMessage(err)}`);
      }
    }
    return { synced, failed };
  }

  // ─────────────────────────── Analysis ───────────────────────────

  /** The workspace's last-7-day totals, used as the comparison baseline. */
  async benchmark(organizationId: string, brandId?: string | null): Promise<DerivedMetrics> {
    const since = new Date(`${dayKey(addDays(this.now(), -6))}T00:00:00Z`);
    const agg = await this.prisma.adMetric.aggregate({
      where: { organizationId, date: { gte: since }, ...(brandId ? { campaign: { brandId } } : {}) },
      _sum: { spend: true, impressions: true, reach: true, clicks: true, leads: true, conversions: true },
    });
    return derive(sumMetrics([{ ...agg._sum, spend: Number(agg._sum.spend ?? 0) } as never]));
  }

  async analyze(campaignId: string): Promise<CampaignAnalysis> {
    const db = this.prisma;
    const c = await db.campaign.findUnique({ where: { id: campaignId }, include: { organization: { select: { adSpendDailyLimit: true } } } });
    if (!c) throw new AdsError("not_found", "Campaign not found");
    const today = dayKey(this.now());
    const rows = await db.adMetric.findMany({ where: { campaignId, date: { gte: new Date(`${dayKey(addDays(this.now(), -13))}T00:00:00Z`) } }, orderBy: { date: "asc" } });
    const daily: DailyRow[] = rows.map((r) => ({ date: dayKey(r.date), spend: Number(r.spend), impressions: r.impressions, reach: r.reach, clicks: r.clicks, leads: r.leads, conversions: r.conversions }));
    const analysis = analyzeCampaign(
      {
        campaign: { name: c.name, objective: c.objective, status: c.status, dailyBudget: num(c.dailyBudget), budgetLimit: num(c.budgetLimit), currency: c.currency },
        daily,
        benchmark: await this.benchmark(c.organizationId),
        orgDailyLimit: num(c.organization.adSpendDailyLimit),
        otherActiveDaily: await this.otherActiveDaily(c.organizationId, c.id),
        today,
        simulated: c.isMock,
      },
      this.now(),
    );
    await db.campaign.update({ where: { id: c.id }, data: { analysis: analysis as unknown as Prisma.InputJsonValue, analyzedAt: this.now(), healthScore: analysis.healthScore } });
    return analysis;
  }

  async otherActiveDaily(organizationId: string, excludeCampaignId: string): Promise<number> {
    const agg = await this.prisma.campaign.aggregate({ where: { organizationId, status: "ACTIVE", id: { not: excludeCampaignId } }, _sum: { dailyBudget: true } });
    return Number(agg._sum.dailyBudget ?? 0);
  }

  // ─────────────────────────── Changes ───────────────────────────

  /** Checks a daily budget against the campaign cap and the workspace limit. */
  async checkCampaignBudget(campaignId: string, proposed: number, willBeActive: boolean) {
    const c = await this.prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, include: { organization: { select: { adSpendDailyLimit: true } } } });
    return checkBudget(
      {
        current: num(c.dailyBudget),
        proposed,
        campaignLimit: num(c.budgetLimit),
        orgDailyLimit: num(c.organization.adSpendDailyLimit),
        otherActiveDaily: await this.otherActiveDaily(c.organizationId, c.id),
        active: willBeActive,
      },
      c.currency,
    );
  }

  /**
   * Applies a budget or status change on Meta, then stores it. The caller is
   * responsible for the approval; the budget guard is enforced here as well, so
   * nothing can go above a limit even if an approval was granted earlier.
   */
  async applyCampaignChange(campaignId: string, change: { dailyBudget?: number; status?: "ACTIVE" | "PAUSED" }): Promise<{ simulated: boolean }> {
    const db = this.prisma;
    const c = await db.campaign.findUnique({ where: { id: campaignId }, include: { adAccount: true } });
    if (!c) throw new AdsError("not_found", "Campaign not found");
    if (!c.adAccount || c.adAccount.status === "DISCONNECTED") throw new AdsError("not_configured", "This campaign's ad account is not connected");
    if (c.status === "DRAFT" || c.status === "PENDING_APPROVAL") throw new AdsError("invalid", "Launch the draft first");
    if (c.status === "ARCHIVED" || c.status === "COMPLETED") throw new AdsError("invalid", "This campaign has ended");
    const willBeActive = (change.status ?? c.status) === "ACTIVE";
    const newBudget = change.dailyBudget ?? num(c.dailyBudget);
    if (newBudget !== null && (change.dailyBudget !== undefined ? isIncrease(num(c.dailyBudget), newBudget) : change.status === "ACTIVE")) {
      const check = await this.checkCampaignBudget(c.id, newBudget, willBeActive);
      if (!check.ok) throw new AdsError("budget_guard", check.problems.join("; "));
    }
    const api = this.api(c.adAccount.isMock);
    try {
      await api.updateCampaign(c.externalId, this.token(c.adAccount), { dailyBudget: change.dailyBudget, currency: c.currency, status: change.status });
    } catch (err) {
      if (err instanceof AdsError) throw err;
      throw new AdsError("meta_error", `Meta did not apply the change: ${errorMessage(err)}`);
    }
    await db.campaign.update({
      where: { id: c.id },
      data: {
        ...(change.dailyBudget !== undefined ? { dailyBudget: new Prisma.Decimal(change.dailyBudget) } : {}),
        ...(change.status ? { status: change.status } : {}),
      },
    });
    try {
      await this.analyze(c.id);
    } catch (err) {
      this.log(`[ads] re-analysis failed: ${errorMessage(err)}`);
    }
    return { simulated: c.adAccount.isMock };
  }

  /**
   * Launches an approved draft: creates the campaign on Meta. Real accounts get
   * it PAUSED (ad sets and ads are added in Ads Manager before it can deliver);
   * the simulator creates and activates it, labelled simulated.
   */
  async launchDraft(campaignId: string): Promise<{ status: CampaignStatus; externalId: string; simulated: boolean }> {
    const db = this.prisma;
    const c = await db.campaign.findUnique({ where: { id: campaignId }, include: { adAccount: true } });
    if (!c) throw new AdsError("not_found", "Campaign not found");
    if (c.status !== "DRAFT" && c.status !== "PENDING_APPROVAL") throw new AdsError("invalid", "Only drafts can be launched");
    if (!c.adAccount || c.adAccount.status === "DISCONNECTED") throw new AdsError("not_configured", "Choose a connected ad account first");
    const budget = num(c.dailyBudget);
    if (!budget) throw new AdsError("invalid", "Set a daily budget first");
    const check = await this.checkCampaignBudget(c.id, budget, true);
    if (!check.ok) throw new AdsError("budget_guard", check.problems.join("; "));
    const api = this.api(c.adAccount.isMock);
    const token = this.token(c.adAccount);
    let externalId: string;
    try {
      ({ externalId } = await api.createCampaign(c.adAccount.externalId, token, { name: c.name, objective: c.objective, dailyBudget: budget, currency: c.currency }));
    } catch (err) {
      throw new AdsError("meta_error", `Meta did not create the campaign: ${errorMessage(err)}`);
    }
    let status: CampaignStatus = "PAUSED";
    if (c.adAccount.isMock) {
      try {
        await api.updateCampaign(externalId, token, { status: "ACTIVE" });
        status = "ACTIVE";
      } catch (err) {
        this.log(`[ads] simulated activation failed: ${errorMessage(err)}`);
      }
    }
    await db.campaign.update({ where: { id: c.id }, data: { externalId, status, startDate: this.now(), isMock: c.adAccount.isMock, lastSyncedAt: this.now() } });
    return { status, externalId, simulated: c.adAccount.isMock };
  }

  async logRun(organizationId: string, event: string, status: "SUCCESS" | "FAILED", message: string, payload: Record<string, unknown>, started = Date.now()) {
    try {
      const workflow = await this.prisma.automationWorkflow.findUnique({ where: { organizationId_key: { organizationId, key: ADS_WORKFLOW_KEY } }, select: { id: true } });
      await this.prisma.automationLog.create({
        data: { organizationId, workflowId: workflow?.id ?? null, event, status, message: message.slice(0, 1000), payload: payload as Prisma.InputJsonValue, durationMs: Date.now() - started },
      });
      if (workflow) await this.prisma.automationWorkflow.update({ where: { id: workflow.id }, data: { lastRunAt: this.now(), lastStatus: status } });
    } catch (err) {
      this.log(`[ads] could not write automation log: ${errorMessage(err)}`);
    }
  }
}
