/** Sales pipeline rules shared by the API, UI and the lead agent. */
export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "LOST"] as const;
export type LeadStatusValue = (typeof LEAD_STATUSES)[number];

export const OPPORTUNITY_STAGES = ["DISCOVERY", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
export type OpportunityStageValue = (typeof OPPORTUNITY_STAGES)[number];

/** Default win probability per stage (a person can override it). */
export const STAGE_PROBABILITY: Record<OpportunityStageValue, number> = {
  DISCOVERY: 10,
  PROPOSAL: 40,
  NEGOTIATION: 65,
  WON: 100,
  LOST: 0,
};

const STATUS_RANK: Record<LeadStatusValue, number> = { NEW: 0, CONTACTED: 1, QUALIFIED: 2, PROPOSAL: 3, WON: 4, LOST: 4 };

export function isClosedStatus(s: LeadStatusValue) {
  return s === "WON" || s === "LOST";
}

export function isClosedStage(s: OpportunityStageValue) {
  return s === "WON" || s === "LOST";
}

/**
 * The lead status after one of its opportunities moved. Statuses only move
 * forward automatically; a lead is only lost when none of its deals is open.
 */
export function leadStatusAfterStage(
  current: LeadStatusValue,
  stage: OpportunityStageValue,
  otherOpenOpportunities: number,
): LeadStatusValue {
  if (stage === "WON") return "WON";
  if (stage === "LOST") {
    if (otherOpenOpportunities > 0 || current === "WON") return current;
    return "LOST";
  }
  // An open deal re-opens a lost lead and moves an early lead to Proposal.
  if (current === "LOST") return "PROPOSAL";
  if (current === "WON") return current;
  return STATUS_RANK[current] < STATUS_RANK.PROPOSAL ? "PROPOSAL" : current;
}

/** Whether moving a lead from one status to another is a step forward (used by the lead agent). */
export function isForward(from: LeadStatusValue, to: LeadStatusValue) {
  return !isClosedStatus(from) && STATUS_RANK[to] > STATUS_RANK[from];
}
