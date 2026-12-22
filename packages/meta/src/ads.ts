import { createHash } from "node:crypto";
import { MetaApiError, type MetaGraphClient } from "./graph";

/**
 * Meta Marketing API (official), read-mostly:
 * - list the ad accounts a user granted (`ads_read`),
 * - read campaigns and daily campaign insights,
 * - change a campaign's daily budget or status, and create a PAUSED campaign
 *   (`ads_management`) — only ever after a person approved it in the app.
 *
 * The mock implementation generates stable simulated numbers so the module
 * works without a Meta app. Nothing here invents a success: a write only
 * returns when Meta (or the simulator) confirmed it.
 */

export const ADS_SCOPES = ["ads_read", "ads_management", "business_management"] as const;

export type AdCampaignStatus = "ACTIVE" | "PAUSED" | "DELETED" | "ARCHIVED";

export interface AdAccountInfo {
  externalId: string; // act_123
  name: string;
  currency: string;
  timezone: string | null;
  accountStatus: number;
}

export interface AdCampaignInfo {
  externalId: string;
  name: string;
  objective: string;
  status: AdCampaignStatus;
  /** In major units (e.g. PKR), converted from Meta's minor units. */
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  startDate: Date | null;
  endDate: Date | null;
}

export interface AdInsightRow {
  campaignExternalId: string;
  /** YYYY-MM-DD in the ad account's timezone. */
  date: string;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  leads: number;
  conversions: number;
}

/** What the mock needs to simulate plausible numbers; the live API ignores it. */
export interface CampaignHint {
  externalId: string;
  dailyBudget: number | null;
  objective: string;
  status: string;
}

export interface CreateCampaignInput {
  name: string;
  objective: string;
  dailyBudget: number;
  currency: string;
}

export interface MetaAdsApi {
  readonly simulated: boolean;
  listAdAccounts(userToken: string): Promise<AdAccountInfo[]>;
  listCampaigns(adAccountId: string, token: string): Promise<AdCampaignInfo[]>;
  insights(adAccountId: string, token: string, since: string, until: string, hints?: CampaignHint[]): Promise<AdInsightRow[]>;
  updateCampaign(campaignId: string, token: string, change: { dailyBudget?: number; currency?: string; status?: "ACTIVE" | "PAUSED" }): Promise<void>;
  /** Always created PAUSED: ad sets and ads are added in Ads Manager before it can deliver. */
  createCampaign(adAccountId: string, token: string, input: CreateCampaignInput): Promise<{ externalId: string }>;
}

/** Currencies Meta stores without a minor unit (amount offset 1 instead of 100). */
const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP", "COP", "HUF", "ISK", "IDR", "PYG", "TWD", "CRC"]);
export function currencyOffset(currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? 1 : 100;
}
export function toMinorUnits(amount: number, currency: string): number {
  return Math.round(amount * currencyOffset(currency));
}
export function fromMinorUnits(value: string | number | null | undefined, currency: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n / currencyOffset(currency) : null;
}

const LEAD_ACTIONS = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead", "leadgen_grouped"];
const CONVERSION_ACTIONS = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];

/** Meta reports the same lead under several action types; take the largest, never the sum. */
export function countActions(actions: { action_type: string; value: string }[] | undefined, types: string[]): number {
  if (!actions) return 0;
  let best = 0;
  for (const a of actions) if (types.includes(a.action_type)) best = Math.max(best, Number(a.value) || 0);
  return Math.round(best);
}

interface GraphList<T> {
  data: T[];
  paging?: { next?: string; cursors?: { after?: string } };
}

const MAX_PAGES = 10;

export class GraphAdsApi implements MetaAdsApi {
  readonly simulated = false;
  constructor(private readonly client: MetaGraphClient) {}

  private async all<T>(path: string, token: string, params: Record<string, string>): Promise<T[]> {
    const out: T[] = [];
    let after: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.client.graphGet<GraphList<T>>(path, token, { ...params, ...(after ? { after } : {}) });
      out.push(...page.data);
      after = page.paging?.next ? page.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return out;
  }

  async listAdAccounts(userToken: string): Promise<AdAccountInfo[]> {
    const rows = await this.all<{ id: string; name?: string; currency?: string; account_status?: number; timezone_name?: string }>("/me/adaccounts", userToken, {
      fields: "id,name,currency,account_status,timezone_name",
      limit: "100",
    });
    return rows.map((r) => ({
      externalId: r.id.startsWith("act_") ? r.id : `act_${r.id}`,
      name: r.name ?? r.id,
      currency: r.currency ?? "USD",
      timezone: r.timezone_name ?? null,
      accountStatus: r.account_status ?? 1,
    }));
  }

  async listCampaigns(adAccountId: string, token: string): Promise<AdCampaignInfo[]> {
    const account = await this.client.graphGet<{ currency?: string }>(`/${adAccountId}`, token, { fields: "currency" });
    const currency = account.currency ?? "USD";
    const rows = await this.all<{
      id: string;
      name: string;
      objective?: string;
      status?: string;
      daily_budget?: string;
      lifetime_budget?: string;
      start_time?: string;
      stop_time?: string;
    }>(`/${adAccountId}/campaigns`, token, { fields: "id,name,objective,status,daily_budget,lifetime_budget,start_time,stop_time", limit: "100" });
    return rows.map((r) => ({
      externalId: r.id,
      name: r.name,
      objective: r.objective ?? "UNKNOWN",
      status: (["ACTIVE", "PAUSED", "DELETED", "ARCHIVED"].includes(r.status ?? "") ? r.status : "PAUSED") as AdCampaignStatus,
      dailyBudget: fromMinorUnits(r.daily_budget, currency),
      lifetimeBudget: fromMinorUnits(r.lifetime_budget, currency),
      startDate: r.start_time ? new Date(r.start_time) : null,
      endDate: r.stop_time ? new Date(r.stop_time) : null,
    }));
  }

  async insights(adAccountId: string, token: string, since: string, until: string): Promise<AdInsightRow[]> {
    const rows = await this.all<{
      campaign_id: string;
      date_start: string;
      spend?: string;
      impressions?: string;
      reach?: string;
      clicks?: string;
      actions?: { action_type: string; value: string }[];
    }>(`/${adAccountId}/insights`, token, {
      level: "campaign",
      time_increment: "1",
      time_range: JSON.stringify({ since, until }),
      fields: "campaign_id,date_start,spend,impressions,reach,clicks,actions",
      limit: "500",
    });
    return rows.map((r) => ({
      campaignExternalId: r.campaign_id,
      date: r.date_start,
      spend: Number(r.spend ?? 0),
      impressions: Number(r.impressions ?? 0),
      reach: Number(r.reach ?? 0),
      clicks: Number(r.clicks ?? 0),
      leads: countActions(r.actions, LEAD_ACTIONS),
      conversions: countActions(r.actions, CONVERSION_ACTIONS),
    }));
  }

  async updateCampaign(campaignId: string, token: string, change: { dailyBudget?: number; currency?: string; status?: "ACTIVE" | "PAUSED" }): Promise<void> {
    const params: Record<string, string> = {};
    if (change.dailyBudget !== undefined) params.daily_budget = String(toMinorUnits(change.dailyBudget, change.currency ?? "USD"));
    if (change.status) params.status = change.status;
    const res = await this.client.graphPost<{ success?: boolean }>(`/${campaignId}`, token, params);
    if (!res.success) throw new MetaApiError("Meta did not confirm the campaign change", 502);
  }

  async createCampaign(adAccountId: string, token: string, input: CreateCampaignInput): Promise<{ externalId: string }> {
    const res = await this.client.graphPost<{ id?: string }>(`/${adAccountId}/campaigns`, token, {
      name: input.name,
      objective: input.objective,
      status: "PAUSED",
      special_ad_categories: "[]",
      daily_budget: String(toMinorUnits(input.dailyBudget, input.currency)),
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    });
    if (!res.id) throw new MetaApiError("Meta did not return the new campaign id", 502);
    return { externalId: res.id };
  }
}

export const MOCK_ADS_FAILURE_MARKER = "[simulate-failure]";

/** Deterministic 0..1 from a string, so simulated metrics are stable across syncs. */
function unit(seed: string): number {
  return parseInt(createHash("sha256").update(seed).digest("hex").slice(0, 8), 16) / 0xffffffff;
}

/** Simulated Marketing API. Numbers are plausible, stable per campaign and day, and always labelled simulated. */
export class MockAdsApi implements MetaAdsApi {
  readonly simulated = true;
  constructor(private readonly opts: { failCampaignIds?: Set<string> } = {}) {}

  async listAdAccounts(): Promise<AdAccountInfo[]> {
    return [];
  }

  async listCampaigns(): Promise<AdCampaignInfo[]> {
    return [];
  }

  async insights(_adAccountId: string, _token: string, since: string, until: string, hints: CampaignHint[] = []): Promise<AdInsightRow[]> {
    const rows: AdInsightRow[] = [];
    const start = new Date(`${since}T00:00:00Z`);
    const end = new Date(`${until}T00:00:00Z`);
    for (const c of hints) {
      if (c.status !== "ACTIVE" || !c.dailyBudget) continue;
      for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86_400_000)) {
        const date = d.toISOString().slice(0, 10);
        const r = (k: string) => unit(`${c.externalId}|${date}|${k}`);
        const spend = Math.round(c.dailyBudget * (0.72 + r("s") * 0.26) * 100) / 100;
        const impressions = Math.round(spend * (5 + r("i") * 4));
        const clicks = Math.round(impressions * (0.008 + r("c") * 0.012));
        const leadRate = c.objective === "OUTCOME_LEADS" ? 0.06 + r("l") * 0.08 : 0.01;
        const leads = Math.round(clicks * leadRate);
        rows.push({
          campaignExternalId: c.externalId,
          date,
          spend,
          impressions,
          reach: Math.round(impressions * 0.72),
          clicks,
          leads,
          conversions: Math.round(leads * (0.15 + r("v") * 0.2)),
        });
      }
    }
    return rows;
  }

  async updateCampaign(campaignId: string): Promise<void> {
    if (this.opts.failCampaignIds?.has(campaignId)) throw new MetaApiError("(Simulated) Meta rejected the change", 400, 100);
  }

  async createCampaign(_adAccountId: string, _token: string, input: CreateCampaignInput): Promise<{ externalId: string }> {
    if (input.name.includes(MOCK_ADS_FAILURE_MARKER)) throw new MetaApiError("(Simulated) Meta could not create the campaign", 400, 100);
    return { externalId: `mock_campaign_${createHash("sha256").update(`${input.name}|${Date.now()}|${Math.random()}`).digest("hex").slice(0, 12)}` };
  }
}
