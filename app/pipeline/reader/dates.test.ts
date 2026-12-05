import { describe, expect, it } from "vitest";
import { pageDates, parseDateText } from "./dates.ts";

const TODAY = "2026-11-28";

describe("parseDateText", () => {
  it.each([
    ["20261129202000", "2026-11-29"],
    ["2026-12-01", "2026-12-01"],
    ["Sun 29 Nov", "2026-11-29"],
    ["Tue Dec 1", "2026-12-01"],
    ["Thursday Thu · Dec 3", "2026-12-03"],
    ["dissabte 28 DE NOV 2026", "2026-11-28"],
    ["martes 1 de diciembre", "2026-12-01"],
    ["Fri 2 Jan", "2027-01-02"],
    ["Today Sat · Nov 28", "2026-11-28"],
    ["Mañana", "2026-11-29"],
    ["demà", "2026-11-29"],
  ])("reads %s", (text, date) => {
    expect(parseDateText(text, TODAY)).toBe(date);
  });

  it.each(["Tonight", "Tue", "31 Nov 2026", "Sala 3"])("can't read %s", (text) => {
    expect(parseDateText(text, TODAY)).toBeUndefined();
  });
});

describe("pageDates", () => {
  it("finds the dates a page shows in any form", () => {
    const page = "dissabte 28 de novembre … Thu · Dec 3 … x-show=\"!ispast('20261204180000')\"";
    expect([...pageDates(page, TODAY)].sort()).toEqual(["2026-11-28", "2026-12-03", "2026-12-04"]);
  });
});
