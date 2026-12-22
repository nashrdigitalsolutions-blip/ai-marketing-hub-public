import { describe, expect, it } from "vitest";
import { countActions, fromMinorUnits, MockAdsApi, toMinorUnits } from "@aimh/meta";
import { analyzeCampaign, type AnalyzeInput, type DailyRow } from "./analysis";
import { checkBudget } from "./budget";
import { derive, pctChange, sumMetrics } from "./metrics";

const TODAY = "2026-12-12";
function days(n: number, f: (i: number) => Partial<DailyRow>): DailyRow[] {
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(Date.parse(`${TODAY}T00:00:00Z`) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0, ...f(i) };
  });
}
const bench = derive({ spend: 70_000, impressions: 500_000, reach: 360_000, clicks: 5000, leads: 100, conversions: 20 }); // CPL 700, CTR 1%

function input(over: Partial<AnalyzeInput> = {}, daily?: DailyRow[]): AnalyzeInput {
  return {
    campaign: { name: "Lead Gen", objective: "OUTCOME_LEADS", status: "ACTIVE", dailyBudget: 3000, budgetLimit: 4500, currency: "PKR" },
    daily: daily ?? days(14, () => ({ spend: 2900, impressions: 25_000, reach: 18_000, clicks: 300, leads: 7, conversions: 1 })),
    benchmark: bench,
    orgDailyLimit: 0,
    otherActiveDaily: 0,
    today: TODAY,
    simulated: true,
    ...over,
  };
}

describe("metrics", () => {
  it("derives CTR, CPC, CPM, CPL and conversion rate", () => {
    const m = derive({ spend: 1000, impressions: 50_000, reach: 0, clicks: 500, leads: 10, conversions: 5 });
    expect(m).toMatchObject({ ctr: 1, cpc: 2, cpm: 20, cpl: 100, conversionRate: 1 });
    expect(derive({ spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0 })).toMatchObject({ ctr: null, cpl: null });
  });
  it("sums decimal-like values and computes changes", () => {
    expect(sumMetrics([{ spend: "10.10" as never, clicks: 1 }, { spend: 5, clicks: 2 }])).toMatchObject({ spend: 15.1, clicks: 3 });
    expect(pctChange(120, 100)).toBe(20);
    expect(pctChange(1, 0)).toBeNull();
  });
});

describe("budget guard", () => {
  it("blocks budgets above the campaign cap or the workspace limit", () => {
    expect(checkBudget({ current: 3000, proposed: 5000, campaignLimit: 4500, orgDailyLimit: 0, otherActiveDaily: 0, active: true }).ok).toBe(false);
    const ws = checkBudget({ current: 3000, proposed: 4000, campaignLimit: 4500, orgDailyLimit: 10_000, otherActiveDaily: 7000, active: true });
    expect(ws.ok).toBe(false);
    expect(ws.maxAllowed).toBe(3000);
    expect(checkBudget({ current: 3000, proposed: 3500, campaignLimit: 4500, orgDailyLimit: 10_000, otherActiveDaily: 5000, active: true }).ok).toBe(true);
  });
});

describe("campaign analysis", () => {
  it("recommends a budget increase for efficient leads, within the limits and with approval", () => {
    const a = analyzeCampaign(input({}, days(14, () => ({ spend: 2900, impressions: 25_000, reach: 18_000, clicks: 300, leads: 7 }))));
    // CPL ≈ 414 vs benchmark 700
    expect(a.findings.map((f) => f.code)).toContain("cpl_good");
    const inc = a.recommendations.find((r) => r.type === "INCREASE_BUDGET")!;
    expect(inc).toMatchObject({ needsApproval: true, proposedDailyBudget: 3600, changePercent: 20 });
  });

  it("caps the increase at the workspace limit, or explains it is at the limit", () => {
    const capped = analyzeCampaign(input({ orgDailyLimit: 10_000, otherActiveDaily: 6700 }));
    expect(capped.recommendations.find((r) => r.type === "INCREASE_BUDGET")?.proposedDailyBudget).toBe(3300);
    const atLimit = analyzeCampaign(input({ orgDailyLimit: 10_000, otherActiveDaily: 7000 }));
    expect(atLimit.recommendations.some((r) => r.type === "INCREASE_BUDGET")).toBe(false);
    expect(atLimit.findings.map((f) => f.code)).toContain("at_limit");
  });

  it("flags expensive leads and recommends a cut that needs no approval", () => {
    const a = analyzeCampaign(input({}, days(14, () => ({ spend: 2900, impressions: 25_000, clicks: 300, leads: 2 }))));
    expect(a.findings.map((f) => f.code)).toContain("cpl_high");
    expect(a.recommendations.find((r) => r.type === "DECREASE_BUDGET")).toMatchObject({ proposedDailyBudget: 2400, needsApproval: false });
  });

  it("recommends pausing a campaign that spends without leads, and a creative refresh when CTR falls", () => {
    const noLeads = analyzeCampaign(input({}, days(14, () => ({ spend: 2900, impressions: 25_000, clicks: 300, leads: 0 }))));
    expect(noLeads.recommendations.map((r) => r.type)).toContain("PAUSE");
    const fatigue = analyzeCampaign(input({}, days(14, (i) => ({ spend: 2900, impressions: 25_000, clicks: i < 7 ? 400 : 250, leads: 5 }))));
    expect(fatigue.findings.map((f) => f.code)).toContain("ctr_drop");
    expect(fatigue.recommendations.map((r) => r.type)).toContain("REFRESH_CREATIVE");
    expect(fatigue.healthScore).toBeLessThan(70);
  });

  it("does not recommend changes without enough data", () => {
    const a = analyzeCampaign(input({}, days(3, () => ({ spend: 50, impressions: 200, clicks: 2 }))));
    expect(a.findings[0]!.code).toBe("low_data");
    expect(a.recommendations).toEqual([expect.objectContaining({ type: "KEEP" })]);
  });
});

describe("meta ads helpers", () => {
  it("converts budgets to and from Meta's minor units", () => {
    expect(toMinorUnits(3600, "PKR")).toBe(360_000);
    expect(fromMinorUnits("360000", "PKR")).toBe(3600);
    expect(toMinorUnits(500, "JPY")).toBe(500);
  });
  it("counts each lead once across Meta's duplicate action types", () => {
    expect(countActions([{ action_type: "lead", value: "4" }, { action_type: "onsite_conversion.lead_grouped", value: "4" }, { action_type: "link_click", value: "90" }], ["lead", "onsite_conversion.lead_grouped"])).toBe(4);
  });
  it("simulates stable insights only for active campaigns", async () => {
    const api = new MockAdsApi();
    const hints = [
      { externalId: "c1", dailyBudget: 2000, objective: "OUTCOME_LEADS", status: "ACTIVE" },
      { externalId: "c2", dailyBudget: 2000, objective: "OUTCOME_LEADS", status: "PAUSED" },
    ];
    const a = await api.insights("act_1", "x", "2026-12-01", "2026-12-07", hints);
    const b = await api.insights("act_1", "x", "2026-12-01", "2026-12-07", hints);
    expect(a).toHaveLength(7);
    expect(a).toEqual(b);
    expect(a.every((r) => r.spend <= 2000)).toBe(true);
  });
});
