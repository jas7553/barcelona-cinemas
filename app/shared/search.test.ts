import { describe, expect, it } from "vitest";
import { fold, matches, searchText } from "./search.ts";

describe("fold", () => {
  it.each([
    ["Pedro Almodóvar", "pedro almodovar"],
    ["  L'Atalante!  ", "l atalante"],
    ["ÉTÉ 85", "ete 85"],
    ["Mission: Impossible – Dead Reckoning", "mission impossible dead reckoning"],
    ["Penélope Cruz", "penelope cruz"],
    ["Søren Łukasz", "soren lukasz"],
    ["Straße, Ægir, Œuvre", "strasse aegir oeuvre"],
    ["Đorđe Kılıç", "dorde kilic"],
    ["Col·legi", "col legi"],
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

  it("splits words at punctuation, and in a card's text also joins them across ' · and -", () => {
    const title = searchText("Spider-Man: Across the Spider-Verse");
    expect(matches(title, fold("spider-man"))).toBe(true);
    expect(matches(title, fold("spider man"))).toBe(true);
    expect(matches(title, fold("spiderman"))).toBe(true);
    expect(matches(title, fold("man"))).toBe(true);
  });

  it.each([
    ["Ocean's Eleven", "oceans"],
    ["Ocean's Eleven", "ocean's"],
    ["WALL·E", "walle"],
    ["La col·lecció", "colleccio"],
    ["La col·lecció", "col leccio"],
  ])("%s finds %j", (text, query) => {
    expect(matches(searchText(text), fold(query))).toBe(true);
  });
});

describe("searchText", () => {
  it("lists each word once", () => {
    expect(searchText("Ocean's Eleven")).toBe("ocean s eleven oceans");
    expect(searchText("Jean-Pierre Jean")).toBe("jean pierre jeanpierre");
  });
});
