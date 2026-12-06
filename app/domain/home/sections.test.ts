import { describe, expect, it } from "vitest";
import type { Cinema, Showing } from "../../shared/listings.ts";
import { cardNote, SECTION_ORDER, sectionOf } from "./sections.ts";
import { NOW, TODAY, cinema, day, showing } from "./test-doc.ts";

const at = (iso: string) => new Date(iso);

/** One cinema, `a`, publishing through `through` days after today. */
function one(through: number | undefined, over: Partial<Cinema> = {}): Cinema[] {
  const c = cinema("a", over);
  if (through === undefined) delete c.published_through;
  else c.published_through = day(through);
  return [c];
}

/** Showings at cinema `a` on each day offset, at 19:00. */
const on = (...days: number[]): Showing[] => days.map((d) => showing("a", day(d), "19:00"));

it("draws Now showing, Last chance, Starting soon", () => {
  expect(SECTION_ORDER).toEqual(["now-showing", "last-chance", "starting-soon"]);
});

describe("Last chance: the final showing is today or tomorrow, and every cinema has published at least two days past it", () => {
  it.each([
    ["ends today, published exactly two days past", [0], 2, "last-chance"],
    ["ends today, published one day past", [0], 1, "now-showing"],
    ["ends today, published only through today", [0], 0, "now-showing"],
    ["ends tomorrow, published exactly two days past", [0, 1], 3, "last-chance"],
    ["ends tomorrow, published one day past", [0, 1], 2, "now-showing"],
    ["ends tomorrow, published well past", [0, 1], 20, "last-chance"],
    ["ends the day after tomorrow", [0, 2], 20, "now-showing"],
  ] as const)("%s: %s", (_, days, through, section) => {
    expect(sectionOf(on(...days), one(through), NOW)).toBe(section);
  });

  it("treats an English-feed-only cinema's lower bound the same way: it can only withhold", () => {
    const englishOnly = { coverage: "english_only" } as const;
    expect(sectionOf(on(0, 1), one(3, englishOnly), NOW)).toBe("last-chance");
    expect(sectionOf(on(0, 1), one(2, englishOnly), NOW)).toBe("now-showing");
  });

  it("is withheld when a cinema has no published-through", () => {
    expect(sectionOf(on(0, 1), one(undefined), NOW)).toBe("now-showing");
  });

  it("needs every cinema showing it to have published far enough", () => {
    const through = (a: number, b: number) => [
      cinema("a", { published_through: day(a) }),
      cinema("b", { published_through: day(b) }),
    ];
    const both = [showing("a", day(1), "19:00"), showing("b", day(0), "19:00")];
    // b's last showing is today, but the film's is tomorrow: b is a day short of it.
    expect(sectionOf(both, through(3, 2), NOW)).toBe("now-showing");
    expect(sectionOf(both, through(3, 3), NOW)).toBe("last-chance");
  });

  it("ignores a cinema whose showings of it have all started", () => {
    // b's one showing was this morning, and b publishes only through today.
    const cinemas = [
      cinema("a", { published_through: day(3) }),
      cinema("b", { published_through: day(0) }),
    ];
    const showings = [showing("b", TODAY, "10:00"), showing("a", day(1), "19:00")];
    expect(sectionOf(showings, cinemas, NOW)).toBe("last-chance");
  });

  it("turns over at 06:00 with the site's today", () => {
    // Showings Friday 27 to Sunday 29; Tuesday 1, two days past Sunday, is published.
    const showings = [0, 1, 2].map((d) => showing("a", day(d), "19:00"));
    const cinemas = one(4);
    // Saturday 05:59 is still Friday's cinema day: Sunday is two days off.
    expect(sectionOf(showings, cinemas, at("2026-11-28T05:59:00+01:00"))).toBe("now-showing");
    // Saturday 06:00: Sunday is tomorrow.
    expect(sectionOf(showings, cinemas, at("2026-11-28T06:00:00+01:00"))).toBe("last-chance");
  });

  it("counts an after-midnight showing as the day before's", () => {
    // 01:00 on Sunday's calendar date is Saturday's cinema day: tomorrow.
    const showings = [showing("a", day(1), "01:00")];
    expect(sectionOf(showings, one(3), NOW)).toBe("last-chance");
    expect(sectionOf(showings, one(2), NOW)).toBe("starting-soon");
  });
});

describe("Starting soon: the first showing is after today", () => {
  it.each([
    ["first showing tomorrow", [1, 3, 5], "starting-soon"],
    ["first showing in a week", [7, 8], "starting-soon"],
    ["a showing later today", [0, 3, 5], "now-showing"],
  ] as const)("%s: %s", (_, days, section) => {
    expect(sectionOf(on(...days), one(20), NOW)).toBe(section);
  });

  it("isn't a film that already showed today, though nothing is left today", () => {
    const showings = [showing("a", TODAY, "10:00"), ...on(3, 4)];
    expect(sectionOf(showings, one(20), NOW)).toBe("now-showing");
  });

  it("goes in Last chance when it is both", () => {
    expect(sectionOf(on(1), one(3), NOW)).toBe("last-chance");
    expect(sectionOf(on(1), one(2), NOW)).toBe("starting-soon");
  });

  it("turns over at 06:00", () => {
    const showings = [showing("a", day(1), "19:00"), showing("a", day(4), "19:00")];
    expect(sectionOf(showings, one(20), at("2026-11-28T05:59:00+01:00"))).toBe("starting-soon");
    expect(sectionOf(showings, one(20), at("2026-11-28T06:00:00+01:00"))).toBe("now-showing");
  });
});

it("is undefined when every showing has started", () => {
  expect(sectionOf([showing("a", TODAY, "10:00")], one(20), NOW)).toBeUndefined();
  expect(sectionOf([], one(20), NOW)).toBeUndefined();
});

describe("cardNote", () => {
  const phenomena = [cinema("phenomena", { short_name: "Phenomena", published_through: day(20) })];
  const two = [cinema("malda", { short_name: "Maldà" }), cinema("verdi", { short_name: "Verdi" })];

  it.each([
    ["its one showing today", [showing("phenomena", TODAY, "15:15")], "Today 15:15 at Phenomena"],
    [
      "its one showing tomorrow",
      [showing("phenomena", day(1), "21:00")],
      "Tomorrow 21:00 at Phenomena",
    ],
    [
      "the one left after this morning's",
      [showing("phenomena", TODAY, "10:00"), showing("phenomena", TODAY, "20:30")],
      "Today 20:30 at Phenomena",
    ],
    [
      "its one showing tonight after midnight",
      [showing("phenomena", TODAY, "00:30")],
      "Today 00:30 after midnight at Phenomena",
    ],
  ] as const)("Last chance, %s: %s", (_, showings, note) => {
    expect(cardNote("last-chance", showings, phenomena, NOW)).toBe(note);
  });

  it("Last chance, several at one cinema: the count and the cinema", () => {
    const showings = [
      showing("malda", TODAY, "10:00"),
      showing("malda", TODAY, "18:00"),
      showing("malda", day(1), "18:00"),
      showing("malda", day(1), "21:00"),
    ];
    expect(cardNote("last-chance", showings, two, NOW)).toBe("3 showings, all at Maldà");
  });

  it("Last chance, several at more than one cinema: the count", () => {
    const showings = [
      showing("malda", TODAY, "18:00"),
      showing("verdi", day(1), "18:00"),
      showing("verdi", day(1), "21:00"),
    ];
    expect(cardNote("last-chance", showings, two, NOW)).toBe("3 showings");
  });

  it.each([
    [1, "From Sat 28"],
    [2, "From Sun 29"],
    [4, "From Tue 1"],
  ])("Starting soon %i days out: %s", (days, note) => {
    const showings = [
      showing("verdi", day(days + 2), "18:00"),
      showing("verdi", day(days), "21:00"),
    ];
    expect(cardNote("starting-soon", showings, two, NOW)).toBe(note);
  });

  it("Now showing has none", () => {
    expect(cardNote("now-showing", on(0, 5), one(20), NOW)).toBeUndefined();
  });
});
