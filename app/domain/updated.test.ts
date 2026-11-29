import { describe, expect, it } from "vitest";
import { describeUpdated, latestCheckedAt } from "./updated.ts";

/** The footer line as it reads: the lead, then the time. */
function line(checked: string | undefined, now: Date): string | undefined {
  const updated = describeUpdated(checked, now);
  return updated && updated.lead + updated.time;
}

// Madrid wall clocks: +01:00 in winter, +02:00 in summer.
describe("describeUpdated", () => {
  it.each([
    // The brief's example: before 06:00 is still the calendar day, not the cinema day.
    ["2026-11-29T05:00+01:00", "2026-11-29T12:00+01:00", "Updated today, 05:00"],
    ["2026-11-29T00:00+01:00", "2026-11-29T12:00+01:00", "Updated today, 00:00"],
    ["2026-11-28T23:59+01:00", "2026-11-29T12:00+01:00", "Updated yesterday, 23:59"],
    ["2026-11-28T23:59+01:00", "2026-11-29T00:00+01:00", "Updated yesterday, 23:59"],
    ["2026-11-28T00:00+01:00", "2026-11-28T23:59+01:00", "Updated today, 00:00"],
    // Either side of 06:00, the calendar day doesn't change.
    ["2026-11-29T05:30+01:00", "2026-11-29T05:59+01:00", "Updated today, 05:30"],
    ["2026-11-29T05:30+01:00", "2026-11-29T06:00+01:00", "Updated today, 05:30"],
    ["2026-11-28T06:00+01:00", "2026-11-29T05:59+01:00", "Updated yesterday, 06:00"],
    ["2026-11-28T05:59+01:00", "2026-11-29T06:00+01:00", "Updated yesterday, 05:59"],
    ["2026-11-27T21:15+01:00", "2026-11-29T12:00+01:00", "Updated Friday 27, 21:15"],
    ["2026-11-25T09:05+01:00", "2026-11-29T12:00+01:00", "Updated Wednesday 25, 09:05"],
    ["2026-11-23T00:00+01:00", "2026-11-29T23:59+01:00", "Updated Monday 23, 00:00"],
    ["2026-11-22T23:59+01:00", "2026-11-29T00:00+01:00", "Updated November 22, 23:59"],
    ["2026-11-18T05:00+01:00", "2026-11-29T12:00+01:00", "Updated November 18, 05:00"],
    ["2026-12-31T22:00+01:00", "2027-01-02T12:00+01:00", "Updated Thursday 31, 22:00"],
    ["2026-12-20T08:00+01:00", "2027-01-02T12:00+01:00", "Updated December 20, 08:00"],
  ])("checked %s, now %s: %s", (checked, now, expected) => {
    expect(line(checked, new Date(now))).toBe(expected);
  });

  it("reads an instant in any offset as Madrid's wall clock", () => {
    // 04:00Z is 05:00 in Madrid.
    expect(line("2026-11-29T04:00:00.000Z", new Date("2026-11-29T12:00+01:00"))).toBe(
      "Updated today, 05:00",
    );
    // 23:30Z on the 28th is already the 29th in Madrid.
    expect(line("2026-11-28T23:30:00Z", new Date("2026-11-29T12:00+01:00"))).toBe(
      "Updated today, 00:30",
    );
  });

  describe("on the nights the clocks change", () => {
    it.each([
      // 25 October 2026: 03:00 summer time goes back to 02:00, a 25-hour day.
      ["2026-10-25T00:00+02:00", "2026-10-25T23:30+01:00", "Updated today, 00:00"],
      ["2026-10-25T02:30+02:00", "2026-10-25T12:00+01:00", "Updated today, 02:30"],
      ["2026-10-25T02:30+01:00", "2026-10-25T12:00+01:00", "Updated today, 02:30"],
      ["2026-10-24T23:30+02:00", "2026-10-25T00:30+02:00", "Updated yesterday, 23:30"],
      ["2026-10-25T00:30+02:00", "2026-10-31T12:00+01:00", "Updated Sunday 25, 00:30"],
      // 29 March 2026: 02:00 winter time jumps to 03:00, a 23-hour day.
      ["2026-03-28T23:45+01:00", "2026-03-29T23:30+02:00", "Updated yesterday, 23:45"],
      ["2026-03-29T01:59+01:00", "2026-03-29T03:00+02:00", "Updated today, 01:59"],
      // Seven calendar days back, though fewer than 7 × 24 hours.
      ["2026-03-28T23:00+01:00", "2026-04-04T00:30+02:00", "Updated March 28, 23:00"],
    ])("checked %s, now %s: %s", (checked, now, expected) => {
      expect(line(checked, new Date(now))).toBe(expected);
    });
  });

  it("gives the time Madrid's wall clock as its datetime", () => {
    expect(describeUpdated("2026-11-28T23:30:00Z", new Date("2026-11-29T12:00+01:00"))).toEqual({
      lead: "Updated today, ",
      time: "00:30",
      datetime: "2026-11-29T00:30",
    });
  });

  it("is undefined when nothing has been checked, so no line is drawn", () => {
    expect(line(undefined, new Date("2026-11-29T12:00+01:00"))).toBeUndefined();
  });
});

describe("latestCheckedAt", () => {
  it("picks the latest instant, not the latest string", () => {
    const cinemas = [
      { checked_at: "2026-11-29T05:00:00+01:00" },
      // 04:30Z is 05:30 in Madrid: later, though it sorts first as text.
      { checked_at: "2026-11-29T04:30:00Z" },
      { checked_at: "2026-11-28T23:00:00+01:00" },
    ];
    expect(latestCheckedAt(cinemas)).toBe("2026-11-29T04:30:00Z");
  });

  it("skips cinemas that have never been checked", () => {
    expect(latestCheckedAt([{}, { checked_at: "2026-11-29T05:00:00+01:00" }, {}])).toBe(
      "2026-11-29T05:00:00+01:00",
    );
  });

  it("is undefined when no cinema has been checked", () => {
    expect(latestCheckedAt([{}, {}])).toBeUndefined();
    expect(latestCheckedAt([])).toBeUndefined();
  });
});
