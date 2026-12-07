import { describe, expect, it } from "vitest";
import {
  ALL_GENRES,
  ANY_DATE,
  LANG_LABELS,
  SEEN_LABELS,
  SENTENCE_START,
  SORT_LABELS,
  dateLabel,
  fromNote,
  genreLabel,
  leadLine,
  matchLine,
  nothingMatches,
  nothingMessage,
  oneShowingNote,
  showingsNote,
} from "./copy.ts";
import { DEFAULT_QUERY, type HomeQuery } from "./query.ts";

const q = (over: Partial<HomeQuery>): HomeQuery => ({ ...DEFAULT_QUERY, ...over });
// Friday 27 November 2026.
const TODAY = "2026-11-27";

it("the default choices read as the brief's sentence", () => {
  const choices = [LANG_LABELS.en, ANY_DATE, ALL_GENRES, SORT_LABELS.relevant, SEEN_LABELS.show];
  expect(`${SENTENCE_START} ${choices.join(", ")}.`).toBe(
    "Showing films in English, on any date, in all genres, most relevant first, including films I’ve seen.",
  );
});

describe("leadLine", () => {
  it.each([
    [12, "en", "12 films showing in English"],
    [1, "en", "1 film showing in English"],
    [2, "en", "2 films showing in English"],
    [12, "all", "12 films showing"],
    [1, "all", "1 film showing"],
  ] as const)("%i, %s: %s", (count, lang, line) => {
    expect(leadLine(count, lang)).toBe(line);
  });

  it("never says this week", () => {
    expect(leadLine(12, "en")).not.toMatch(/week/i);
  });
});

describe("matchLine", () => {
  it.each([
    [3, "3 films match “cruz”"],
    [1, "1 film matches “cruz”"],
  ])("%i: %s", (count, line) => {
    expect(matchLine(count, "cruz")).toBe(line);
  });

  it("nothing matching says so in one sentence", () => {
    expect(nothingMatches("cruz")).toBe("Nothing matches “cruz”.");
  });
});

describe("dateLabel", () => {
  it.each([
    ["2026-11-27", "today"],
    ["2026-11-28", "tomorrow"],
    ["2026-11-29", "on Sunday 29"],
    ["2026-11-30", "on Monday 30"],
    ["2026-12-01", "on Tuesday 1"],
    ["2026-12-17", "on Thursday 17"],
  ])("%s: %s", (day, label) => {
    expect(dateLabel(day, TODAY)).toBe(label);
  });

  it("names the weekday of the date, whatever the host's zone", () => {
    // The tests run at UTC+14 (vitest.config.ts).
    expect(dateLabel("2027-01-01", "2026-12-29")).toBe("on Friday 1");
  });
});

it("genreLabel", () => {
  expect(genreLabel("Drama")).toBe("in Drama");
  expect(genreLabel("Science Fiction")).toBe("in Science Fiction");
});

describe("nothingMessage", () => {
  it.each([
    [{ date: "2026-12-01" }, "Nothing in English on Tuesday 1."],
    [{ date: "2026-11-27" }, "Nothing in English today."],
    [{ date: "2026-11-28" }, "Nothing in English tomorrow."],
    [{ genre: "Horror" }, "Nothing in English in Horror."],
    [{ date: "2026-11-29", genre: "Horror" }, "Nothing in English on Sunday 29 in Horror."],
    [{}, "Nothing in English."],
    [{ lang: "all", date: "2026-11-29" }, "Nothing on Sunday 29."],
    [{ lang: "all", genre: "Horror" }, "Nothing in Horror."],
    [{ lang: "all" }, "Nothing showing."],
    // Sort and seen narrow nothing.
    [{ sort: "popular", seen: "hide", date: "2026-11-29" }, "Nothing in English on Sunday 29."],
  ] as const)("%o: %s", (over, message) => {
    expect(nothingMessage(q(over), TODAY)).toBe(message);
  });
});

describe("card notes", () => {
  it("one showing left", () => {
    expect(oneShowingNote("today", "15:15", "Phenomena")).toBe("Today 15:15 at Phenomena");
    expect(oneShowingNote("tomorrow", "21:00", "Balmes")).toBe("Tomorrow 21:00 at Balmes");
    expect(oneShowingNote("today", "00:30", "Verdi")).toBe("Today 00:30 after midnight at Verdi");
  });

  it("several left", () => {
    expect(showingsNote(3, "Maldà")).toBe("3 showings, all at Maldà");
    expect(showingsNote(3, undefined)).toBe("3 showings");
    expect(showingsNote(2, undefined)).toBe("2 showings");
  });

  it.each([
    ["2026-11-20", "From Fri 20"],
    ["2026-11-29", "From Sun 29"],
    ["2026-12-01", "From Tue 1"],
  ])("from %s: %s", (day, note) => {
    expect(fromNote(day)).toBe(note);
  });
});
