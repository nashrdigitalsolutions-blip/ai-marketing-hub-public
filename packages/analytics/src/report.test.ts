import { describe, expect, it } from "vitest";
import { parseReportNarrative, ungroundedNumbers } from "@aimh/ai";
import { buildReportFindings, change, reportFacts, reportWindow, startOfDayInZone, type ReportMetrics } from "./report";

function metrics(over: Partial<{ [K in keyof ReportMetrics]: Partial<ReportMetrics[K]> }> = {}): ReportMetrics {
  const base: ReportMetrics = {
    currency: "PKR",
    days: 1,
    publishing: { published: 4, prevPublished: 3, failed: 0, scheduledNext3Days: 5 },
    social: { reach: 1000, prevReach: 1000, impressions: 1500, engagement: 30, prevEngagement: 30, engagementRate: 0.03, followers: 5000 },
    inbox: { newConversations: 2, messagesIn: 5, aiReplies: 3, humanReplies: 1, escalated: 0 },
    leads: { newLeads: 3, prevNewLeads: 3, qualified: 1, hot: 0, wonDeals: 0, wonValue: 0, openPipelineValue: 0 },
    ads: { spend: 0, prevSpend: 0, leads: 0, prevLeads: 0, clicks: 0, impressions: 0, cpl: 0, prevCpl: 0, ctr: 0, activeCampaigns: 0, simulated: false },
    approvals: { pending: 0, highRisk: 0, expiringSoon: 0, decided: 0 },
    accounts: { connected: 2, needsAttention: [] },
  };
  for (const [k, v] of Object.entries(over)) Object.assign((base as unknown as Record<string, object>)[k]!, v);
  return base;
}

describe("report windows", () => {
  it("uses complete days in the workspace's time zone", () => {
    // 13 Dec 2026, 02:00 in Karachi (UTC+5) is 12 Dec 21:00 UTC.
    const now = new Date("2026-12-12T21:00:00Z");
    const w = reportWindow("DAILY", now, "Asia/Karachi");
    expect(w.start.toISOString()).toBe("2026-12-11T19:00:00.000Z"); // 12 Dec 00:00 PKT
    expect(w.end.toISOString()).toBe("2026-12-12T19:00:00.000Z"); // 13 Dec 00:00 PKT
    expect(w.prevStart.toISOString()).toBe("2026-12-10T19:00:00.000Z");
    const week = reportWindow("WEEKLY", now, "Asia/Karachi");
    expect((week.end.getTime() - week.start.getTime()) / 86_400_000).toBe(7);
  });

  it("falls back to UTC for an unknown time zone", () => {
    expect(startOfDayInZone(new Date("2026-12-12T15:00:00Z"), "Not/AZone").toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });
});

describe("report findings (rules)", () => {
  it("turns problems into concerns and concrete actions", () => {
    const f = buildReportFindings(
      metrics({
        publishing: { failed: 2, scheduledNext3Days: 0 },
        inbox: { escalated: 3 },
        approvals: { pending: 4, highRisk: 1, expiringSoon: 1 },
        accounts: { needsAttention: [{ name: "Brand IG", reason: "access has expired" }] },
      }),
    );
    expect(f.concerns.join(" ")).toMatch(/2 publications failed/);
    expect(f.concerns.join(" ")).toMatch(/3 conversations are escalated/);
    expect(f.concerns.join(" ")).toMatch(/expire within 24 hours/);
    expect(f.actions).toContain("Decide 4 pending approvals (1 high-risk) in the Approval Center.");
    expect(f.actions.join(" ")).toMatch(/Nothing is scheduled for the next 3 days/);
    expect(f.actions.join(" ")).toMatch(/Reconnect or check Brand IG/);
  });

  it("reports improvements and ad efficiency against the previous period", () => {
    const f = buildReportFindings(metrics({ social: { reach: 1500, prevReach: 1000 }, ads: { spend: 1000, leads: 10, cpl: 100, prevCpl: 150, prevSpend: 900, prevLeads: 6 } }));
    expect(f.highlights.join(" ")).toMatch(/Reach rose 50%/);
    expect(f.highlights.join(" ")).toMatch(/Cost per lead from ads improved 33% to PKR 100/);
    expect(f.headline).toMatch(/PKR 1,000 ad spend at PKR 100 per lead/);
  });

  it("flags ad spend without leads and says when nothing is urgent", () => {
    expect(buildReportFindings(metrics({ ads: { spend: 500, leads: 0 } })).concerns.join(" ")).toMatch(/spent on ads with no leads/);
    expect(buildReportFindings(metrics()).actions).toEqual(["No urgent action: keep the current plan."]);
  });

  it("change() is null without a baseline", () => {
    expect(change(5, 0)).toBeNull();
    expect(change(15, 10)).toBe(50);
  });
});

describe("AI narrative grounding", () => {
  const facts = reportFacts(metrics({ social: { reach: 12345 } }), buildReportFindings(metrics({ social: { reach: 12345 } })));

  it("accepts a narrative that only uses numbers from the facts", () => {
    const r = parseReportNarrative("Yesterday 4 posts reached 12,345 people and brought 3 new leads. Keep the current plan going and watch the inbox closely.", facts);
    expect(r.narrative).toMatch(/12,345/);
    expect(r.rejected).toBeNull();
  });

  it("rejects invented numbers", () => {
    expect(ungroundedNumbers("Sales grew 47% to PKR 90,000.", facts)).toEqual(["47", "90,000"]);
    const r = parseReportNarrative("Reach was 12,345 and revenue jumped 47% thanks to the new campaign, which is a great result for the team.", facts);
    expect(r.narrative).toBeNull();
    expect(r.rejected).toMatch(/not in the data/);
  });

  it("rejects empty output", () => {
    expect(parseReportNarrative("```json\n{}\n```", facts).narrative).toBeNull();
  });
});
