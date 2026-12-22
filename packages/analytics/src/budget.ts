/**
 * Budget guard. AI recommendations (and approved changes) may never push a
 * campaign above its own budget limit, nor the workspace's total active daily
 * budgets above the workspace's daily ad-spend limit.
 */
export interface BudgetCheckInput {
  current: number | null;
  proposed: number;
  /** The campaign's user-defined hard cap (daily). null = no campaign cap. */
  campaignLimit: number | null;
  /** Workspace daily limit for all campaigns together. 0 or null = no limit set. */
  orgDailyLimit: number | null;
  /** Sum of the other ACTIVE campaigns' daily budgets in the workspace. */
  otherActiveDaily: number;
  /** Whether this campaign counts towards the active total (it is, or will be, active). */
  active: boolean;
}

export interface BudgetCheckResult {
  ok: boolean;
  /** The highest daily budget allowed for this campaign right now. */
  maxAllowed: number | null;
  problems: string[];
}

export const MAX_STEP_INCREASE_PCT = 30;

export function checkBudget(input: BudgetCheckInput, currency = "PKR"): BudgetCheckResult {
  const problems: string[] = [];
  const fmt = (n: number) => `${currency} ${Math.round(n).toLocaleString("en-US")}`;
  if (!(input.proposed > 0)) problems.push("The daily budget must be more than zero");
  let maxAllowed: number | null = null;
  if (input.campaignLimit !== null && input.campaignLimit > 0) {
    maxAllowed = input.campaignLimit;
    if (input.proposed > input.campaignLimit) problems.push(`Above this campaign's budget limit (${fmt(input.campaignLimit)})`);
  }
  if (input.active && input.orgDailyLimit && input.orgDailyLimit > 0) {
    const room = Math.max(0, input.orgDailyLimit - input.otherActiveDaily);
    maxAllowed = maxAllowed === null ? room : Math.min(maxAllowed, room);
    if (input.proposed > room) problems.push(`Total active daily budgets would exceed the workspace limit of ${fmt(input.orgDailyLimit)} (room left: ${fmt(room)})`);
  }
  return { ok: problems.length === 0, maxAllowed, problems };
}

export function isIncrease(current: number | null, proposed: number): boolean {
  return current === null || proposed > current;
}
