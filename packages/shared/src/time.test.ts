import { describe, expect, it } from "vitest";
import { addMonthsToKey, dayKey, monthGridKeys, recurrenceOccurrences, startOfWeekKey, timeKey, zonedTimeToUtc } from "./time";
import { composeCaption, createPostSchema, schedulePostSchema } from "./content";

describe("timezone helpers", () => {
  it("converts wall-clock time in a zone to UTC and back", () => {
    const d = zonedTimeToUtc("2026-12-15T19:30", "Asia/Karachi");
    expect(d.toISOString()).toBe("2026-12-15T14:30:00.000Z");
    expect(dayKey(d, "Asia/Karachi")).toBe("2026-12-15");
    expect(timeKey(d, "Asia/Karachi")).toBe("19:30");
  });

  it("handles DST zones", () => {
    // New York: EDT (UTC-4) in July, EST (UTC-5) in December
    expect(zonedTimeToUtc("2026-07-01T09:00", "America/New_York").toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(zonedTimeToUtc("2026-12-01T09:00", "America/New_York").toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });

  it("keeps local posting time across DST for weekly recurrence", () => {
    const start = zonedTimeToUtc("2026-10-26T09:00", "America/New_York");
    const occ = recurrenceOccurrences(start, "America/New_York", "WEEKLY", 3);
    expect(occ.map((d) => timeKey(d, "America/New_York"))).toEqual(["09:00", "09:00", "09:00"]);
    expect(occ.map((d) => dayKey(d, "America/New_York"))).toEqual(["2026-10-26", "2026-11-02", "2026-11-09"]);
  });

  it("clamps monthly recurrence to the end of short months", () => {
    expect(addMonthsToKey("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsToKey("2026-11-30", 3)).toBe("2027-02-28");
  });

  it("builds whole-week month grids starting on Monday", () => {
    const keys = monthGridKeys(2026, 12);
    expect(keys[0]).toBe("2026-11-30");
    expect(keys.length % 7).toBe(0);
    expect(keys).toContain("2026-12-31");
    expect(startOfWeekKey("2026-12-13")).toBe("2026-12-07");
  });
});

describe("post validation", () => {
  it("normalizes hashtags and rejects invalid ones", () => {
    const p = createPostSchema.parse({ brandId: "b", title: "t", hashtags: ["#Chai", "chai", " ##Lahore "] });
    expect(p.hashtags).toEqual(["Chai", "Lahore"]);
    expect(createPostSchema.safeParse({ brandId: "b", title: "t", hashtags: ["bad tag!"] }).success).toBe(false);
  });

  it("only accepts https media URLs", () => {
    expect(createPostSchema.safeParse({ brandId: "b", title: "t", mediaUrls: ["http://x.com/a.jpg"] }).success).toBe(false);
    expect(createPostSchema.safeParse({ brandId: "b", title: "t", mediaUrls: ["https://x.com/a.jpg"] }).success).toBe(true);
  });

  it("validates schedule input", () => {
    expect(schedulePostSchema.safeParse({ scheduledAt: "tomorrow", accountIds: ["a"] }).success).toBe(false);
    expect(schedulePostSchema.safeParse({ scheduledAt: "2026-12-20T10:00:00.000Z", accountIds: [] }).success).toBe(false);
    expect(schedulePostSchema.safeParse({ scheduledAt: "2026-12-20T10:00:00.000Z", accountIds: ["a"], recurrence: { frequency: "WEEKLY", count: 13 } }).success).toBe(false);
  });

  it("composes the published caption per platform", () => {
    const post = { caption: "Main", hashtags: ["a", "b"], platformCaptions: { FACEBOOK: "FB version" } };
    expect(composeCaption(post, "INSTAGRAM")).toBe("Main\n\n#a #b");
    expect(composeCaption(post, "FACEBOOK")).toBe("FB version\n\n#a #b");
  });
});
