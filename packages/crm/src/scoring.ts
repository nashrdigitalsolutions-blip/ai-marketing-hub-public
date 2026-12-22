/**
 * AI lead scoring. Deterministic and explainable: every point comes from a
 * named signal, so a salesperson can see why a lead is hot.
 */
import type { Urgency } from "./extract";

export type LeadCategory = "HOT" | "WARM" | "COLD";

/** Everything the lead agent has learned about a lead so far. */
export interface LeadSignals {
  /** How often each intent was seen (buying_intent, price_inquiry…). */
  intents: Record<string, number>;
  messageCount: number;
  urgency?: Urgency | null;
  quantity?: number | null;
  /** The customer asked for a discount (noted, never granted by the AI). */
  askedDiscount?: boolean;
  negative?: boolean;
}

export interface ScoreInput {
  signals: LeadSignals;
  hasPhone: boolean;
  hasEmail: boolean;
  hasBudget: boolean;
  hasProductInterest: boolean;
  /** Whether the product of interest is in stock (null = unknown). */
  inStock: boolean | null;
  lastInteractionAt: Date | null;
  consent: "UNKNOWN" | "GRANTED" | "DENIED" | "WITHDRAWN";
  status: "NEW" | "CONTACTED" | "QUALIFIED" | "PROPOSAL" | "WON" | "LOST";
  hasOpenOpportunity: boolean;
  now: Date;
}

export interface ScoreItem {
  label: string;
  points: number;
}

export interface LeadScore {
  score: number;
  category: LeadCategory;
  breakdown: ScoreItem[];
}

export const HOT_THRESHOLD = 70;
export const WARM_THRESHOLD = 40;

export function categoryFor(score: number): LeadCategory {
  if (score >= HOT_THRESHOLD) return "HOT";
  if (score >= WARM_THRESHOLD) return "WARM";
  return "COLD";
}

const DAY = 24 * 60 * 60 * 1000;

export function emptySignals(): LeadSignals {
  return { intents: {}, messageCount: 0 };
}

/** Reads stored signals defensively (they live in a JSON column). */
export function parseSignals(raw: unknown): LeadSignals {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<LeadSignals>;
  const intents: Record<string, number> = {};
  if (s.intents && typeof s.intents === "object") {
    for (const [k, v] of Object.entries(s.intents)) if (typeof v === "number" && v > 0) intents[k] = v;
  }
  return {
    intents,
    messageCount: typeof s.messageCount === "number" ? s.messageCount : 0,
    urgency: s.urgency ?? null,
    quantity: typeof s.quantity === "number" ? s.quantity : null,
    askedDiscount: !!s.askedDiscount,
    negative: !!s.negative,
  };
}

export function scoreLead(input: ScoreInput): LeadScore {
  const { signals: s } = input;
  const items: ScoreItem[] = [];
  const add = (label: string, points: number) => {
    if (points !== 0) items.push({ label, points });
  };

  if (input.status === "WON") return { score: 100, category: "HOT", breakdown: [{ label: "Won", points: 100 }] };
  if (input.status === "LOST") return { score: 0, category: "COLD", breakdown: [{ label: "Lost", points: 0 }] };

  const seen = (i: string) => (s.intents[i] ?? 0) > 0;
  if (seen("buying_intent")) add("Wants to buy / asked how to order", 30);
  if (seen("price_inquiry")) add("Asked about price", 12);
  if (seen("availability")) add("Asked about stock", 10);
  if (seen("shipping_inquiry")) add("Asked about delivery", 8);
  if (seen("product_question")) add("Asked product questions", 6);
  if (input.hasProductInterest) add("Interested in a specific product", 8);
  if (input.inStock === false) add("Product of interest is out of stock", -10);

  if (s.urgency === "now") add("Wants it today / urgently", 15);
  else if (s.urgency === "week") add("Wants it this week", 10);
  else if (s.urgency === "month") add("Buying this month", 5);
  else if (s.urgency === "later") add("Just browsing / later", -10);

  if (s.quantity && s.quantity > 1) add(`Asked for ${s.quantity} items`, 5);
  if (input.hasBudget) add("Shared a budget", 7);
  if (input.hasPhone) add("Shared a phone number", 10);
  else if (input.hasEmail) add("Shared an email address", 7);

  if (s.messageCount >= 5) add("Engaged conversation (5+ messages)", 7);
  else if (s.messageCount >= 3) add("Several messages", 4);

  if (input.status === "QUALIFIED") add("Qualified by the team", 10);
  if (input.status === "PROPOSAL" || input.hasOpenOpportunity) add("Has an open opportunity", 15);

  if (s.negative) add("Negative experience mentioned", -10);

  if (input.lastInteractionAt) {
    const age = input.now.getTime() - input.lastInteractionAt.getTime();
    if (age <= DAY) add("Active in the last 24 hours", 8);
    else if (age > 30 * DAY) add("No contact for 30+ days", -25);
    else if (age > 14 * DAY) add("No contact for 14+ days", -15);
    else if (age > 7 * DAY) add("No contact for 7+ days", -5);
  }

  const total = items.reduce((sum, i) => sum + i.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(total)));
  return { score, category: categoryFor(score), breakdown: items };
}
