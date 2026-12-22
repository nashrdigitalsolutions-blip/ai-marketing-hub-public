/** Raw totals as stored in ad_metrics. */
export interface MetricTotals {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  leads: number;
  conversions: number;
}

/** Totals plus the ratios people read: CTR, CPC, CPM, cost per lead and conversion rate. */
export interface DerivedMetrics extends MetricTotals {
  /** Click-through rate, percent. */
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  /** Cost per lead. */
  cpl: number | null;
  /** Conversions per click, percent. */
  conversionRate: number | null;
}

export const EMPTY_TOTALS: MetricTotals = { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0 };

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const ratio = (a: number, b: number, mult = 1, d = 2) => (b > 0 ? round((a / b) * mult, d) : null);

export function derive(t: MetricTotals): DerivedMetrics {
  return {
    ...t,
    spend: round(t.spend),
    ctr: ratio(t.clicks, t.impressions, 100),
    cpc: ratio(t.spend, t.clicks),
    cpm: ratio(t.spend, t.impressions, 1000),
    cpl: ratio(t.spend, t.leads),
    conversionRate: ratio(t.conversions, t.clicks, 100),
  };
}

export function sumMetrics(rows: Partial<Record<keyof MetricTotals, number | { toString(): string }>>[]): MetricTotals {
  const out = { ...EMPTY_TOTALS };
  for (const r of rows) {
    for (const k of Object.keys(out) as (keyof MetricTotals)[]) out[k] += Number(r[k] ?? 0);
  }
  out.spend = round(out.spend);
  return out;
}

/** Percent change from `prev` to `cur`; null when there is no baseline. */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return round(((cur - prev) / prev) * 100, 1);
}
