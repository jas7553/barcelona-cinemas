import { describe, expect, it } from "vitest";
import { pageDates, parseDateText } from "./dates.ts";

const TODAY = "2026-11-28";

describe("parseDateText", () => {
  it.each([
    ["20261129202000", "2026-11-29"],
    ["2026-12-01", "2026-12-01"],
    ["Dissabte 19/12/26", "2026-12-19"],
    ["2/1/2027", "2027-01-02"],
    ["Sun 29 Nov", "2026-11-29"],
    ["Tue Dec 1", "2026-12-01"],
    ["Thursday Thu · Dec 3", "2026-12-03"],
    ["dissabte 28 DE NOV 2026", "2026-11-28"],
    ["martes 1 de diciembre", "2026-12-01"],
    ["Fri 2 Jan", "2027-01-02"],
    ["Today Sat · Nov 28", "2026-11-28"],
    ["Mañana", "2026-11-29"],
    ["demà", "2026-11-29"],
    ["dimarts 01 DE DES 2026", "2026-12-01"],
    ["dijous 3 de desembre 2026", "2026-12-03"],
    ["Sun 13 Sept", "2027-09-13"],
    ["Sat 7 Mar", "2027-03-07"],
    ["Mar 9", "2027-03-09"],
    ["Fri 20 Nov", "2026-11-20"],
    ["Thu 19 Nov", "2027-11-19"],
  ])("reads %s", (text, date) => {
    expect(parseDateText(text, TODAY)).toBe(date);
  });

  it.each([
    "Tonight",
    "Tue",
    "31 Nov 2026",
    "31/11/26",
    "Sala 3",
    "Martes 15",
    "Mié 9",
    "12 desde",
    "2 agotadas",
    "4 mayores",
    "desde 12",
  ])("can't read %s", (text) => {
    expect(parseDateText(text, TODAY)).toBeUndefined();
  });
});

describe("pageDates", () => {
  it("finds the dates a page shows in any form", () => {
    const page =
      "dissabte 28 de novembre … Thu · Dec 3 … x-show=\"!ispast('20261204180000')\" … 05/12/26";
    expect([...pageDates(page, TODAY)].sort()).toEqual([
      "2026-11-28",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
    ]);
  });

  it("doesn't take a number and a word for a date", () => {
    const page = "Sala 12 desde las 4 mayores 2 agotadas dimarts 01 de des 2026";
    expect([...pageDates(page, TODAY)]).toEqual(["2026-12-01"]);
  });
});
