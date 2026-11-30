import { describe, expect, it } from "vitest";
import {
  AFTER_MIDNIGHT,
  BOOKS_ONLINE,
  CINEMA_WEBSITE,
  COLUMN_LABELS,
  ENDED,
  MORE_SHOWINGS,
  SHOW_ALL,
  SHOW_HIDDEN,
  dayLabel,
  hidingNote,
  showingName,
} from "./copy.ts";

// Friday 27 November 2026.
const TODAY = "2026-11-27";

it("names the columns as the brief does", () => {
  expect(COLUMN_LABELS).toEqual({ afternoon: "Afternoon", evening: "Evening", late: "Late" });
});

it("words the day note as plan §3 #13 does", () => {
  expect(MORE_SHOWINGS).toMatch(/^More showings may be added\.?$/);
});

it("words the ended film as decided", () => {
  expect(ENDED).toBe("No longer showing in Barcelona.");
});

it("the language note's link and the cinema filter's reset have different names", () => {
  expect(SHOW_HIDDEN).not.toBe(SHOW_ALL);
});

describe("dayLabel: Home's day style", () => {
  it.each([
    [TODAY, "Today"],
    ["2026-11-28", "Tomorrow"],
    ["2026-11-29", "Sunday 29"],
    ["2026-12-02", "Wednesday 2"],
  ])("%s is %s", (day, label) => {
    expect(dayLabel(day, TODAY)).toBe(label);
  });
});

describe("showingName: a time link's accessible name (plan §7.2)", () => {
  const balmes = {
    time: "21:30",
    afterMidnight: false,
    cinemaName: "Mooby Balmes",
    day: "Friday 28",
    booking: true,
  };

  it("is the plan's example for a booking page", () => {
    expect(showingName(balmes)).toBe(`21:30, Mooby Balmes, Friday 28, ${BOOKS_ONLINE}`);
    expect(BOOKS_ONLINE).toBe("books online");
  });

  it("says when the link is only the cinema's site", () => {
    expect(showingName({ ...balmes, booking: false })).toBe(
      `21:30, Mooby Balmes, Friday 28, ${CINEMA_WEBSITE}`,
    );
    expect(CINEMA_WEBSITE).not.toBe(BOOKS_ONLINE);
  });

  it("says after midnight, and still starts with the time", () => {
    const name = showingName({ ...balmes, time: "00:30", afterMidnight: true });
    expect(name).toMatch(/^00:30\b/);
    expect(name).toContain(AFTER_MIDNIGHT);
    expect(name).toContain("Friday 28");
  });
});

describe("hidingNote: says the language choice is hiding showings", () => {
  it.each([1, 2, 14])("counts %i", (count) => {
    expect(hidingNote(count)).toMatch(new RegExp(`\\b${count}\\b`));
  });

  it("agrees in number", () => {
    expect(hidingNote(1)).not.toMatch(/showings/);
    expect(hidingNote(2)).toMatch(/showings/);
  });
});
