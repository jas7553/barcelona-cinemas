import { describe, expect, it } from "vitest";
import { fold, matches } from "./search.ts";

describe("fold", () => {
  it.each([
    ["Pedro Almodóvar", "pedro almodovar"],
    ["  L'Atalante!  ", "l atalante"],
    ["ÉTÉ 85", "ete 85"],
    ["Mission: Impossible – Dead Reckoning", "mission impossible dead reckoning"],
    ["Penélope Cruz", "penelope cruz"],
  ])("%s → %s", (text, folded) => {
    expect(fold(text)).toBe(folded);
  });
});

describe("matches", () => {
  const text = fold("Project Hail Mary Phil Lord Ryan Gosling");

  it.each([
    ["", true],
    ["hail", true],
    ["hail mar", true],
    ["mar hail", true],
    ["gosl", true],
    ["ail", false],
    ["hail marx", false],
    ["hail zzz", false],
  ])("%j: %s", (query, expected) => {
    expect(matches(text, fold(query))).toBe(expected);
  });
});
