/**
 * Pulls lead details out of a customer's own message. Only what the customer
 * chose to write is captured (data minimisation): nothing is inferred or looked up.
 */
export interface ExtractedDetails {
  phone?: string;
  email?: string;
  budget?: string;
  timeframe?: string;
  /** "now" | "week" | "month" | "later": how soon the customer wants to buy. */
  urgency?: Urgency;
  quantity?: number;
}

export type Urgency = "now" | "week" | "month" | "later";

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
// Pakistani mobiles (03xx-xxxxxxx, +92 3xx…) and other international numbers with 10–13 digits.
const PHONE = /(?:\+?92[\s-]?|0)3\d{2}[\s-]?\d{7}\b|\+\d[\d\s-]{9,15}\d/;

const BUDGET =
  /\b(?:budget|bajat|under|below|less than|upto|up to|max(?:imum)?|within)\s*(?:is|of|hai|:)?\s*(?:rs\.?|pkr|\$|usd)?\s*([\d,.]+\s*(?:k|hazar|hazaar|thousand|lac|lakh)?)|(?:rs\.?|pkr)\s*([\d,.]+\s*(?:k|hazar|hazaar|thousand|lac|lakh)?)\s*(?:tak|ka budget|budget|max)|([\d,.]+\s*(?:k|hazar|hazaar|thousand|lac|lakh)?)\s*(?:rs\.?|pkr|rupees|rupay|rupay?e)?\s*(?:tak|ka budget|budget hai)/i;

const TIMEFRAMES: { re: RegExp; label: string; urgency: Urgency }[] = [
  { re: /\b(today|tonight|right now|asap|urgent(ly)?|immediately|aaj|abhi|foran|fori)\b|آج|ابھی|فوراً/i, label: "Today / urgent", urgency: "now" },
  { re: /\b(tomorrow|kal|parson|day after)\b|کل/i, label: "Within 2 days", urgency: "now" },
  { re: /\b(this|next) week|\bweekend\b|is hafte|agle hafte|\bfew days\b|\bin \d days?\b|ہفتے/i, label: "This week", urgency: "week" },
  { re: /\b(this|next) month\b|is mahine|agle mahine|\b(eid|wedding|shaadi|shadi|birthday)\b|مہینے|عید|شادی/i, label: "This month / for an occasion", urgency: "month" },
  { re: /\b(later|someday|not now|just (looking|browsing)|baad mein|future)\b|بعد میں/i, label: "Later / browsing", urgency: "later" },
];

const QUANTITY = /\b(\d{1,3})\s*(?:pcs|pieces?|units?|boxes?|packs?|items?|qty|dana|adad)\b|\bqty\s*[:=]?\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:chahiye|chahiyen|lene|order)\b/i;

function cleanAmount(raw: string): string | undefined {
  const s = raw.trim().replace(/\s+/g, " ");
  const n = s.replace(/[^\d.]/g, "");
  if (!n || Number(n) === 0) return undefined;
  return s;
}

export function extractLeadDetails(text: string): ExtractedDetails {
  const out: ExtractedDetails = {};
  const email = text.match(EMAIL);
  if (email) out.email = email[0].toLowerCase();
  const phone = text.match(PHONE);
  if (phone) out.phone = phone[0].replace(/[\s-]/g, "");
  const budget = text.match(BUDGET);
  if (budget) {
    const amount = cleanAmount(budget[1] ?? budget[2] ?? budget[3] ?? "");
    if (amount) out.budget = /rs|pkr|\$|usd/i.test(budget[0]) || !/^\d/.test(amount) ? amount : `PKR ${amount}`;
  }
  for (const t of TIMEFRAMES) {
    if (t.re.test(text)) {
      out.timeframe = t.label;
      out.urgency = t.urgency;
      break;
    }
  }
  const qty = text.match(QUANTITY);
  if (qty) {
    const n = Number(qty[1] ?? qty[2] ?? qty[3]);
    if (n > 0 && n < 1000) out.quantity = n;
  }
  return out;
}
