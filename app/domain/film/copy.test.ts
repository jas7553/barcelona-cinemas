import { describe, expect, it } from "vitest";
import { BOOKS_ONLINE, CINEMA_WEBSITE, DUBBED, dayLabel, hidingNote, showingName } from "./copy.ts";
import { AFTER_MIDNIGHT } from "../home/copy.ts";

// Friday 27 November 2026.
const TODAY = "2026-11-27";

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

  it("says dubbed after the cinema, and nothing for an original version", () => {
    expect(showingName({ ...balmes, dubbed: true })).toBe(
      `21:30, Mooby Balmes, ${DUBBED}, Friday 28, ${BOOKS_ONLINE}`,
    );
    expect(showingName({ ...balmes, dubbed: false })).not.toContain(DUBBED);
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
