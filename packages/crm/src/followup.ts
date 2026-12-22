/** When the team should get back to a lead, by how hot it is. */
import type { LeadCategory } from "./scoring";

const HOUR = 60 * 60 * 1000;

export const FOLLOW_UP_DELAY_MS: Record<LeadCategory, number> = {
  HOT: 2 * HOUR,
  WARM: 24 * HOUR,
  COLD: 72 * HOUR,
};

export function followUpDueAt(category: LeadCategory, from: Date): Date {
  return new Date(from.getTime() + FOLLOW_UP_DELAY_MS[category]);
}

export function followUpTitle(name: string, category: LeadCategory, productInterest?: string | null): string {
  const what = productInterest ? ` about ${productInterest}` : "";
  if (category === "HOT") return `Call or message ${name}${what} — hot lead`;
  if (category === "WARM") return `Follow up with ${name}${what}`;
  return `Check in with ${name}${what}`;
}

export function taskPriority(category: LeadCategory): number {
  return category === "HOT" ? 3 : category === "WARM" ? 2 : 1;
}
