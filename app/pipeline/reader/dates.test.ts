import { describe, expect, it } from "vitest";
import { parseDateText } from "./dates.ts";

const TODAY = "2026-11-28";

describe("parseDateText", () => {
  it.each([
    ["!isPast('20261129202000')", "2026-11-29"],
    ["Sat 28 Nov 21:30", "2026-11-28"],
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
    ["dimarts 01 DE DES 2026", "2026-12-01"],
    ["dijous 3 de desembre 2026", "2026-12-03"],
    ["Sun 13 Sept", "2027-09-13"],
    ["Sat 7 Mar", "2027-03-07"],
    ["Mar 9", "2027-03-09"],
  ])("reads %s", (text, date) => {
    expect(parseDateText(text, TODAY)).toBe(date);
  });

  it.each([
    "Tonight",
    "Tue",
    "31 Nov 2026",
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
