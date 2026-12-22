import { checkBudget, MAX_STEP_INCREASE_PCT } from "./budget";
import { derive, pctChange, sumMetrics, type DerivedMetrics, type MetricTotals } from "./metrics";

/**
 * Rules-based campaign analysis. Every finding and recommendation comes from
 * the stored metrics with the numbers that triggered it, so a person can check
 * the reasoning. The agent only recommends: budget increases and resuming need
 * an approval, and nothing is applied without a person.
 */

export type FindingSeverity = "good" | "info" | "warning" | "critical";
export interface Finding {
  code: string;
  severity: FindingSeverity;
  title: string;
  detail: string;
}

export type RecommendationType = "INCREASE_BUDGET" | "DECREASE_BUDGET" | "PAUSE" | "RESUME" | "REFRESH_CREATIVE" | "KEEP";
export interface Recommendation {
  type: RecommendationType;
  title: string;
  reason: string;
  /** Budget changes: the proposed new daily budget (already within every limit). */
  proposedDailyBudget?: number;
  changePercent?: number;
  /** Increases and resuming spend need a financial approval; cuts and pauses can be applied by an ads manager. */
  needsApproval: boolean;
}

export interface CampaignAnalysis {
  healthScore: number;
  summary: string;
  findings: Finding[];
  recommendations: Recommendation[];
  last7: DerivedMetrics;
  prev7: DerivedMetrics;
  generatedAt: string;
  basis: "rules";
  simulated: boolean;
}

export interface DailyRow extends MetricTotals {
  /** YYYY-MM-DD */
  date: string;
}

export interface AnalyzeInput {
  campaign: {
    name: string;
    objective: string;
    status: string;
    dailyBudget: number | null;
    budgetLimit: number | null;
    currency: string;
  };
  /** Daily rows, any order; the last 14 days ending `today` are used. */
  daily: DailyRow[];
  /** Workspace average for comparison (same period, all campaigns). */
  benchmark: DerivedMetrics;
  orgDailyLimit: number | null;
  /** Daily budgets of the workspace's other active campaigns. */
  otherActiveDaily: number;
  today: string;
  simulated: boolean;
}

const LEADS_OBJECTIVES = new Set(["OUTCOME_LEADS", "LEAD_GENERATION"]);
const SALES_OBJECTIVES = new Set(["OUTCOME_SALES", "CONVERSIONS"]);

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function analyzeCampaign(input: AnalyzeInput, now = new Date()): CampaignAnalysis {
  const { campaign: c, benchmark: bench } = input;
  const cur = (n: number) => `${c.currency} ${Math.round(n).toLocaleString("en-US")}`;
  const pct = (n: number) => `${Math.abs(Math.round(n))}%`;

  const inRange = (from: string, to: string) => input.daily.filter((r) => r.date >= from && r.date <= to);
  const last7 = derive(sumMetrics(inRange(addDays(input.today, -6), input.today)));
  const prev7 = derive(sumMetrics(inRange(addDays(input.today, -13), addDays(input.today, -7))));
  const last3Spend = sumMetrics(inRange(addDays(input.today, -2), input.today)).spend;

  const findings: Finding[] = [];
  const recs: Recommendation[] = [];
  const addRec = (r: Recommendation) => {
    if (!recs.some((x) => x.type === r.type)) recs.push(r);
  };
  const active = c.status === "ACTIVE";
  const leadsFocused = LEADS_OBJECTIVES.has(c.objective) || (!SALES_OBJECTIVES.has(c.objective) && last7.leads >= 5);
  const budget = c.dailyBudget;

  const guard = (proposed: number) =>
    checkBudget({ current: budget, proposed, campaignLimit: c.budgetLimit, orgDailyLimit: input.orgDailyLimit, otherActiveDaily: input.otherActiveDaily, active: true }, c.currency);

  if (c.status === "DRAFT" || c.status === "PENDING_APPROVAL") {
    return finish([{ code: "draft", severity: "info", title: "Not launched yet", detail: "This campaign is a draft. It has no delivery data to analyse." }], []);
  }

  if (active && last3Spend === 0 && last7.impressions === 0) {
    findings.push({ code: "no_delivery", severity: "critical", title: "Not delivering", detail: "The campaign is active but spent nothing in the last 3 days. Check its ad sets, ads and payment method in Ads Manager." });
  }
  if (last7.impressions < 1000) {
    findings.push({ code: "low_data", severity: "info", title: "Not enough data yet", detail: `Only ${last7.impressions.toLocaleString("en-US")} impressions in the last 7 days; recommendations need at least 1,000.` });
    if (!active) findings.push({ code: "paused", severity: "info", title: "Paused", detail: "The campaign is paused and is not spending." });
    return finish(findings, recs);
  }

  // Click-through rate and creative fatigue
  const ctrChange = pctChange(last7.ctr, prev7.ctr);
  if (last7.ctr !== null && last7.ctr < 0.7) {
    findings.push({ code: "low_ctr", severity: "warning", title: "Low click-through rate", detail: `CTR is ${last7.ctr}% (workspace average ${bench.ctr ?? "—"}%). People see the ads but rarely click.` });
    addRec({ type: "REFRESH_CREATIVE", title: "Refresh the creative", reason: `CTR ${last7.ctr}% is below 0.7%. Try a new hook, image or offer framing.`, needsApproval: false });
  } else if (last7.ctr !== null && last7.ctr >= 1.5) {
    findings.push({ code: "good_ctr", severity: "good", title: "Strong click-through rate", detail: `CTR is ${last7.ctr}%.` });
  }
  if (ctrChange !== null && ctrChange <= -20) {
    findings.push({ code: "ctr_drop", severity: "warning", title: "Creative fatigue", detail: `CTR fell ${pct(ctrChange)} week over week (${prev7.ctr}% → ${last7.ctr}%).` });
    addRec({ type: "REFRESH_CREATIVE", title: "Refresh the creative", reason: `CTR fell ${pct(ctrChange)} in a week — the audience has likely seen these ads many times.`, needsApproval: false });
  }

  // Cost per lead (lead campaigns) or CPM (awareness)
  if (leadsFocused) {
    const cplChange = pctChange(last7.cpl, prev7.cpl);
    if (last7.leads === 0 && budget && last7.spend >= budget * 3) {
      findings.push({ code: "no_leads", severity: "critical", title: "No leads", detail: `${cur(last7.spend)} spent in 7 days without a single lead.` });
      if (active) addRec({ type: "PAUSE", title: "Pause and review", reason: `${cur(last7.spend)} spent with no leads. Pause it and check the form, audience and offer.`, needsApproval: false });
    } else if (last7.cpl !== null && bench.cpl !== null) {
      const vsBench = pctChange(last7.cpl, bench.cpl)!;
      if (last7.cpl <= bench.cpl * 0.85 && last7.leads >= 5) {
        findings.push({ code: "cpl_good", severity: "good", title: "Efficient cost per lead", detail: `${cur(last7.cpl)} per lead, ${pct(vsBench)} below the workspace average (${cur(bench.cpl)}).` });
        const pacing = budget ? last7.spend / 7 / budget : 0;
        if (active && budget && pacing >= 0.8) {
          const wanted = Math.round(budget * 1.2);
          const check = guard(wanted);
          const allowed = check.maxAllowed === null ? wanted : Math.min(wanted, Math.floor(check.maxAllowed));
          if (allowed > budget) {
            const changePercent = Math.round(((allowed - budget) / budget) * 100);
            addRec({
              type: "INCREASE_BUDGET",
              title: `Increase daily budget to ${cur(allowed)} (+${Math.min(changePercent, MAX_STEP_INCREASE_PCT)}%)`,
              reason: `Leads cost ${pct(vsBench)} less than average and the campaign spends ${Math.round(pacing * 100)}% of its budget. ${allowed < wanted ? "Capped by your budget limits." : "Within every budget limit."}`,
              proposedDailyBudget: allowed,
              changePercent,
              needsApproval: true,
            });
          } else {
            findings.push({ code: "at_limit", severity: "info", title: "At its budget limit", detail: `It performs well, but ${check.problems[0] ?? "the budget limit is reached"}. Raise the limit yourself if you want it to spend more.` });
          }
        }
      } else if (last7.cpl >= bench.cpl * 1.4) {
        findings.push({ code: "cpl_high", severity: "warning", title: "Expensive leads", detail: `${cur(last7.cpl)} per lead, ${pct(vsBench)} above the workspace average (${cur(bench.cpl)}).` });
        if (active && budget) {
          const proposed = Math.max(1, Math.round(budget * 0.8));
          addRec({ type: "DECREASE_BUDGET", title: `Lower daily budget to ${cur(proposed)} (−20%)`, reason: `Leads cost ${pct(vsBench)} more than average. Spend less here until the creative or audience improves.`, proposedDailyBudget: proposed, changePercent: -20, needsApproval: false });
        }
      }
      if (cplChange !== null && cplChange <= -15) findings.push({ code: "cpl_trend_good", severity: "good", title: "Cost per lead improving", detail: `Down ${pct(cplChange)} week over week (${cur(prev7.cpl!)} → ${cur(last7.cpl)}).` });
      else if (cplChange !== null && cplChange >= 25) findings.push({ code: "cpl_trend_bad", severity: "warning", title: "Cost per lead rising", detail: `Up ${pct(cplChange)} week over week (${cur(prev7.cpl!)} → ${cur(last7.cpl)}).` });
    }
  } else if (last7.cpm !== null && bench.cpm !== null && last7.cpm >= bench.cpm * 1.4) {
    findings.push({ code: "cpm_high", severity: "warning", title: "Expensive reach", detail: `CPM ${cur(last7.cpm)} vs workspace ${cur(bench.cpm)}. The audience may be too narrow.` });
  }

  // Pacing
  if (active && budget && last7.spend / 7 < budget * 0.5 && last7.impressions > 0) {
    findings.push({ code: "under_delivery", severity: "info", title: "Under-delivering", detail: `Spends ${cur(last7.spend / 7)} a day of its ${cur(budget)} budget. The audience or bid may be limiting delivery.` });
  }

  if (!active) {
    findings.push({ code: "paused", severity: "info", title: "Paused", detail: "The campaign is paused and is not spending." });
    if (leadsFocused && last7.cpl !== null && bench.cpl !== null && last7.cpl <= bench.cpl && last7.leads >= 5) {
      addRec({ type: "RESUME", title: "Consider resuming", reason: `Before it was paused, leads cost ${cur(last7.cpl)} — at or below the workspace average.`, needsApproval: true });
    }
  }

  return finish(findings, recs);

  function finish(f: Finding[], r: Recommendation[]): CampaignAnalysis {
    if (r.length === 0) r.push({ type: "KEEP", title: "Keep it running as is", reason: "No change is needed based on the last 7 days.", needsApproval: false });
    let score = 70;
    for (const x of f) score += x.severity === "good" ? 8 : x.severity === "warning" ? -12 : x.severity === "critical" ? -25 : 0;
    const healthScore = Math.max(0, Math.min(100, score));
    const parts = [`Last 7 days: ${cur(last7.spend)} spent`];
    if (last7.leads > 0) parts.push(`${last7.leads} lead${last7.leads === 1 ? "" : "s"} at ${cur(last7.cpl!)} each`);
    if (last7.ctr !== null) parts.push(`CTR ${last7.ctr}%`);
    const spendChange = pctChange(last7.spend, prev7.spend);
    let summary = `${parts.join(", ")}.`;
    if (spendChange !== null) summary += ` Spend ${spendChange >= 0 ? "up" : "down"} ${pct(spendChange)} on the previous week.`;
    return { healthScore, summary, findings: f, recommendations: r, last7, prev7, generatedAt: now.toISOString(), basis: "rules", simulated: input.simulated };
  }
}
