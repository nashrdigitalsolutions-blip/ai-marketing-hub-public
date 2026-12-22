import { describe, expect, it } from "vitest";
import {
  STAGE_PROBABILITY,
  categoryFor,
  csvCell,
  emptySignals,
  extractLeadDetails,
  followUpDueAt,
  isForward,
  leadStatusAfterStage,
  parseSignals,
  scoreLead,
  toCsv,
  type ScoreInput,
} from "./index";

const now = new Date("2026-12-12T12:00:00Z");

function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    signals: emptySignals(),
    hasPhone: false,
    hasEmail: false,
    hasBudget: false,
    hasProductInterest: false,
    inStock: null,
    lastInteractionAt: now,
    consent: "UNKNOWN",
    status: "NEW",
    hasOpenOpportunity: false,
    now,
    ...over,
  };
}

describe("extractLeadDetails", () => {
  it("captures Pakistani phone numbers and emails the customer wrote", () => {
    const d = extractLeadDetails("My number is 0300-1234567, email Ali.K@Example.com");
    expect(d.phone).toBe("03001234567");
    expect(d.email).toBe("ali.k@example.com");
    expect(extractLeadDetails("call me +92 321 7654321").phone).toBe("+923217654321");
  });

  it("does not mistake prices or order numbers for phone numbers", () => {
    expect(extractLeadDetails("is it PKR 3500 or 4500?").phone).toBeUndefined();
    expect(extractLeadDetails("order #12345").phone).toBeUndefined();
  });

  it.each([
    ["my budget is 5000", "PKR 5000"],
    ["budget Rs 10k", "10k"],
    ["5000 tak ka budget hai", "PKR 5000"],
    ["under PKR 3,000 please", "3,000"],
  ])("finds a budget in %j", (text, expected) => {
    expect(extractLeadDetails(text).budget).toContain(expected.replace("PKR ", ""));
  });

  it("reads urgency in English and Roman Urdu", () => {
    expect(extractLeadDetails("I need it today").urgency).toBe("now");
    expect(extractLeadDetails("aaj chahiye").urgency).toBe("now");
    expect(extractLeadDetails("for Eid please").urgency).toBe("month");
    expect(extractLeadDetails("next week is fine").urgency).toBe("week");
    expect(extractLeadDetails("just browsing").urgency).toBe("later");
    expect(extractLeadDetails("what colours do you have").urgency).toBeUndefined();
  });

  it("reads quantities", () => {
    expect(extractLeadDetails("I want 3 boxes").quantity).toBe(3);
    expect(extractLeadDetails("2 chahiye").quantity).toBe(2);
  });
});

describe("scoreLead", () => {
  it("scores a ready buyer as hot with an explained breakdown", () => {
    const s = scoreLead(
      input({
        signals: { intents: { buying_intent: 1, price_inquiry: 1 }, messageCount: 3, urgency: "now" },
        hasPhone: true,
        hasProductInterest: true,
        inStock: true,
      }),
    );
    expect(s.category).toBe("HOT");
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s.breakdown.map((b) => b.label)).toContain("Shared a phone number");
    expect(s.breakdown.reduce((a, b) => a + b.points, 0)).toBe(s.score);
  });

  it("keeps a casual price question warm or cold", () => {
    const s = scoreLead(input({ signals: { intents: { price_inquiry: 1 }, messageCount: 1 }, hasProductInterest: true }));
    expect(s.category).not.toBe("HOT");
  });

  it("decays with inactivity and penalises out-of-stock interest", () => {
    const fresh = scoreLead(input({ signals: { intents: { buying_intent: 1 }, messageCount: 1 }, hasProductInterest: true }));
    const old = scoreLead(
      input({ signals: { intents: { buying_intent: 1 }, messageCount: 1 }, hasProductInterest: true, lastInteractionAt: new Date(now.getTime() - 20 * 86400_000) }),
    );
    const out = scoreLead(input({ signals: { intents: { buying_intent: 1 }, messageCount: 1 }, hasProductInterest: true, inStock: false }));
    expect(old.score).toBeLessThan(fresh.score);
    expect(out.score).toBeLessThan(fresh.score);
  });

  it("pins won and lost leads", () => {
    expect(scoreLead(input({ status: "WON" })).score).toBe(100);
    expect(scoreLead(input({ status: "LOST", signals: { intents: { buying_intent: 3 }, messageCount: 9 } })).score).toBe(0);
  });

  it("clamps between 0 and 100", () => {
    const s = scoreLead(input({ signals: { intents: {}, messageCount: 0, urgency: "later", negative: true }, lastInteractionAt: new Date(now.getTime() - 60 * 86400_000) }));
    expect(s.score).toBe(0);
    expect(categoryFor(0)).toBe("COLD");
    expect(categoryFor(40)).toBe("WARM");
    expect(categoryFor(70)).toBe("HOT");
  });

  it("reads stored signals defensively", () => {
    expect(parseSignals(null)).toEqual({ intents: {}, messageCount: 0, urgency: null, quantity: null, askedDiscount: false, negative: false });
    expect(parseSignals({ intents: { price_inquiry: 2, bad: "x" }, messageCount: 4 }).intents).toEqual({ price_inquiry: 2 });
  });
});

describe("pipeline rules", () => {
  it("moves a lead forward when a deal opens and closes", () => {
    expect(leadStatusAfterStage("NEW", "DISCOVERY", 0)).toBe("PROPOSAL");
    expect(leadStatusAfterStage("QUALIFIED", "NEGOTIATION", 0)).toBe("PROPOSAL");
    expect(leadStatusAfterStage("PROPOSAL", "WON", 0)).toBe("WON");
    expect(leadStatusAfterStage("PROPOSAL", "LOST", 0)).toBe("LOST");
  });

  it("does not lose a lead that still has another open deal, or a won lead", () => {
    expect(leadStatusAfterStage("PROPOSAL", "LOST", 1)).toBe("PROPOSAL");
    expect(leadStatusAfterStage("WON", "LOST", 0)).toBe("WON");
  });

  it("reopens a lost lead when a deal is reopened", () => {
    expect(leadStatusAfterStage("LOST", "PROPOSAL", 0)).toBe("PROPOSAL");
  });

  it("knows forward moves and stage probabilities", () => {
    expect(isForward("NEW", "QUALIFIED")).toBe(true);
    expect(isForward("PROPOSAL", "QUALIFIED")).toBe(false);
    expect(isForward("WON", "QUALIFIED")).toBe(false);
    expect(STAGE_PROBABILITY.WON).toBe(100);
    expect(STAGE_PROBABILITY.LOST).toBe(0);
  });

  it("follows up sooner on hotter leads", () => {
    expect(followUpDueAt("HOT", now).getTime()).toBeLessThan(followUpDueAt("WARM", now).getTime());
    expect(followUpDueAt("WARM", now).getTime()).toBeLessThan(followUpDueAt("COLD", now).getTime());
  });
});

describe("csv", () => {
  it("escapes quotes, commas and newlines", () => {
    expect(csvCell('He said "hi", then left')).toBe('"He said ""hi"", then left"');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell(null)).toBe("");
  });

  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+923001234567")).toBe("'+923001234567");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });

  it("writes a BOM and CRLF rows", () => {
    const out = toCsv(["Name", "Score"], [["عائشہ", 80]]);
    expect(out.startsWith("﻿Name,Score\r\n")).toBe(true);
    expect(out).toContain("عائشہ,80");
  });
});
