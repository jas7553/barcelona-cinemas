import { describe, expect, it } from "vitest";
import { buildFixture, LATE_NIGHT_NOW, NO_ENGLISH_DAY } from "../../fixture/build.ts";
import type { Film } from "../../shared/listings.ts";
import { addDays, cinemaDay } from "../../shared/madrid.ts";
import { ALL_STALE } from "./copy.ts";
import { DEFAULT_QUERY, type HomeQuery } from "./query.ts";
import { DUBBED, NOW, TODAY, cinema, day, film, listings, showing } from "./test-doc.ts";
import { type HomeView, homeView, listedDays, listedGenres } from "./view.ts";

const q = (over: Partial<HomeQuery> = {}): HomeQuery => ({ ...DEFAULT_QUERY, ...over });
const HOUR = 3_600_000;
const stale = { checked_at: new Date(NOW.getTime() - 36 * HOUR).toISOString() };

/** Film ids by section, in order. */
function bySection(view: HomeView): Record<string, string[]> {
  return Object.fromEntries(view.sections.map((s) => [s.id, s.cards.map((c) => c.film.id)]));
}
const filmIds = (view: HomeView) => view.sections.flatMap((s) => s.cards.map((c) => c.film.id));
const card = (view: HomeView, id: string) =>
  view.sections.flatMap((s) => s.cards).find((c) => c.film.id === id);
const selected = (view: HomeView) =>
  view.pickers.map((p) => p.options.find((o) => o.selected)?.label);

const cinemas = [cinema("verdi"), cinema("balmes"), cinema("zumzeig", stale)];
/** Two English films showing every day, one dubbed, one only at a stale cinema, one ended. */
const films: Film[] = [
  film(
    "eng",
    [0, 1, 2, 3, 4, 5].map((d) => showing("verdi", day(d), "19:00")),
    {
      genres: ["Drama", "Comedy"],
      popularity: 90,
      rating: { average: 7.5, votes: 4000 },
    },
  ),
  film(
    "eng2",
    [0, 2, 4].map((d) => showing("balmes", day(d), "21:00")),
    {
      genres: ["Horror"],
      popularity: 10,
      rating: { average: 6, votes: 200 },
    },
  ),
  film(
    "dub",
    [0, 1, 5, 6].map((d) => showing("balmes", day(d), "17:00", DUBBED)),
    {
      genres: ["Animation"],
    },
  ),
  film(
    "stale",
    [0, 1].map((d) => showing("zumzeig", day(d), "20:00")),
    { genres: ["Western"] },
  ),
  film("ended", [], { genres: ["Musical"] }),
];
const doc = listings(cinemas, films);

describe("what's listed", () => {
  it("defaults to English original version, hiding films with none left", () => {
    expect(filmIds(homeView(doc, NOW, q())).sort()).toEqual(["eng", "eng2"]);
  });

  it("lists every language under lang=all, never a stale cinema's or an ended film", () => {
    expect(filmIds(homeView(doc, NOW, q({ lang: "all" }))).sort()).toEqual(["dub", "eng", "eng2"]);
  });

  it("hides a film once its last showing has started", () => {
    const d = listings(cinemas, [
      film("gone", [showing("verdi", TODAY, "11:00")]),
      film("left", [showing("verdi", TODAY, "11:00"), showing("verdi", TODAY, "12:30")]),
    ]);
    const view = homeView(d, NOW, q());
    expect(filmIds(view)).toEqual(["left"]);
    expect(card(view, "left")?.showings.map((s) => s.starts_at)).toEqual([
      showing("verdi", TODAY, "12:30").starts_at,
    ]);
  });

  it("lists each card's showings under every filter, never empty", () => {
    const view = homeView(doc, NOW, q({ lang: "all", date: day(1) }));
    expect(filmIds(view).sort()).toEqual(["dub", "eng"]);
    for (const c of view.sections.flatMap((s) => s.cards)) {
      expect(c.showings.length).toBeGreaterThan(0);
      expect(c.showings.every((s) => cinemaDay(new Date(s.starts_at)) === day(1))).toBe(true);
    }
  });
});

describe("date filter", () => {
  it("keeps the films with a showing that cinema day", () => {
    expect(filmIds(homeView(doc, NOW, q({ date: day(1) })))).toEqual(["eng"]);
    expect(filmIds(homeView(doc, NOW, q({ date: day(2) }))).sort()).toEqual(["eng", "eng2"]);
  });

  it("counts an after-midnight showing for the day before", () => {
    // 00:30 on Tuesday's calendar date.
    const d = listings(cinemas, [
      film("late", [showing("verdi", day(3), "00:30")]),
      film("monday", [showing("verdi", day(3), "19:00")]),
      film("tuesday", [showing("verdi", day(4), "19:00")]),
    ]);
    expect(filmIds(homeView(d, NOW, q({ date: day(3) }))).sort()).toEqual(["late", "monday"]);
    expect(filmIds(homeView(d, NOW, q({ date: day(4) })))).toEqual(["tuesday"]);
  });

  it("offers any date, today, tomorrow, then each listed day after tomorrow", () => {
    expect(listedDays(doc, NOW)).toEqual([0, 1, 2, 3, 4, 5, 6].map((d) => day(d)));
    const datePicker = homeView(doc, NOW, q()).pickers.find((p) => p.name === "date");
    expect(datePicker?.options).toEqual([
      { value: "", label: "on any date", selected: true },
      { value: day(0), label: "today", selected: false },
      { value: day(1), label: "tomorrow", selected: false },
      { value: day(2), label: "on Sunday 29", selected: false },
      { value: day(3), label: "on Monday 30", selected: false },
      { value: day(4), label: "on Tuesday 1", selected: false },
      { value: day(5), label: "on Wednesday 2", selected: false },
      { value: day(6), label: "on Thursday 3", selected: false },
    ]);
  });

  it("lists a day with showings in any language, so English can come up empty on it", () => {
    const view = homeView(doc, NOW, q({ date: day(6) }));
    expect(view.query.date).toBe(day(6));
    expect(view.empty).toEqual({
      kind: "nothing",
      message: "Nothing in English on Thursday 3.",
      fix: { label: "Show any date?", query: q(), href: "/" },
    });
  });

  it("skips days with nothing left to start, and days from stale cinemas only", () => {
    const d = listings(cinemas, [
      film("a", [showing("verdi", TODAY, "10:00"), showing("verdi", day(3), "19:00")]),
      film("b", [showing("zumzeig", day(5), "19:00")]),
    ]);
    expect(listedDays(d, NOW)).toEqual([day(3)]);
  });

  it("always offers today and tomorrow, even with nothing on them", () => {
    const d = listings(cinemas, [film("a", [showing("verdi", day(3), "19:00")])]);
    const values = homeView(d, NOW, q())
      .pickers.find((p) => p.name === "date")
      ?.options.map((o) => o.value);
    expect(values).toEqual(["", day(0), day(1), day(3)]);
    expect(homeView(d, NOW, q({ date: day(1) })).query.date).toBe(day(1));
  });

  it.each([
    ["yesterday", day(-1)],
    ["a day not listed", day(9)],
    ["a day in another year", "2031-11-28"],
    ["not a day at all", "2026-13-45"],
  ])("treats %s as any date", (_, date) => {
    const view = homeView(doc, NOW, q({ date }));
    expect(view.query.date).toBeUndefined();
    expect(view.href).toBe("/");
    expect(filmIds(view).sort()).toEqual(["eng", "eng2"]);
  });
});

describe("genre filter", () => {
  it("keeps the films in that genre", () => {
    expect(filmIds(homeView(doc, NOW, q({ genre: "Drama" })))).toEqual(["eng"]);
    expect(filmIds(homeView(doc, NOW, q({ genre: "Comedy" })))).toEqual(["eng"]);
    expect(filmIds(homeView(doc, NOW, q({ genre: "Horror" })))).toEqual(["eng2"]);
  });

  it("offers the genres of every listed film, in any language, sorted", () => {
    expect(listedGenres(doc, NOW)).toEqual(["Animation", "Comedy", "Drama", "Horror"]);
    const genre = homeView(doc, NOW, q({ genre: "Horror" })).pickers.find(
      (p) => p.name === "genre",
    );
    expect(genre?.options).toEqual([
      { value: "", label: "in all genres", selected: false },
      { value: "Animation", label: "in Animation", selected: false },
      { value: "Comedy", label: "in Comedy", selected: false },
      { value: "Drama", label: "in Drama", selected: false },
      { value: "Horror", label: "in Horror", selected: true },
    ]);
  });

  it.each([
    ["a stale cinema's film's genre", "Western"],
    ["an ended film's genre", "Musical"],
    ["a genre in no film", "Film-Noir"],
    ["a genre in the wrong case", "drama"],
  ])("treats %s as all genres", (_, genre) => {
    const view = homeView(doc, NOW, q({ genre }));
    expect(view.query.genre).toBeUndefined();
    expect(filmIds(view).sort()).toEqual(["eng", "eng2"]);
  });

  it("offers a genre only dubbed films have, which English can then come up empty on", () => {
    const view = homeView(doc, NOW, q({ genre: "Animation" }));
    expect(view.query.genre).toBe("Animation");
    expect(view.empty).toEqual({
      kind: "nothing",
      message: "Nothing in English in Animation.",
      fix: { label: "Show all genres?", query: q(), href: "/" },
    });
  });
});

describe("sections", () => {
  const lc = cinema("lc", { published_through: day(3) });
  const d = listings(
    [...cinemas, lc],
    [
      ...films,
      film("ending", [showing("lc", TODAY, "18:00"), showing("lc", day(1), "18:00")], {
        genres: ["Drama"],
      }),
      film("soon", [showing("verdi", day(2), "19:00"), showing("verdi", day(6), "19:00")], {
        genres: ["Drama"],
      }),
    ],
  );

  it("draws Now showing, Last chance, Starting soon, with headings and notes", () => {
    const view = homeView(d, NOW, q());
    expect(view.sections.map((s) => [s.id, s.heading])).toEqual([
      ["now-showing", "Now showing"],
      ["last-chance", "Last chance"],
      ["starting-soon", "Starting soon"],
    ]);
    expect(bySection(view)).toEqual({
      "now-showing": ["eng", "eng2"],
      "last-chance": ["ending"],
      "starting-soon": ["soon"],
    });
    expect(card(view, "ending")?.note).toBe("2 showings, all at Lc");
    expect(card(view, "soon")?.note).toBe("From Sun 29");
    expect(card(view, "eng")).not.toHaveProperty("note");
  });

  it("leaves out a section with nothing in it", () => {
    expect(homeView(doc, NOW, q()).sections.map((s) => s.id)).toEqual(["now-showing"]);
  });

  it("decides sections and notes before the date and genre filters", () => {
    const tomorrow = homeView(d, NOW, q({ date: day(1) }));
    expect(bySection(tomorrow)).toEqual({ "now-showing": ["eng"], "last-chance": ["ending"] });
    // The note counts both showings left, not just tomorrow's.
    expect(card(tomorrow, "ending")?.note).toBe("2 showings, all at Lc");
    expect(card(tomorrow, "ending")?.showings).toHaveLength(1);

    const sunday = homeView(d, NOW, q({ date: day(2), genre: "Drama" }));
    expect(bySection(sunday)).toEqual({ "now-showing": ["eng"], "starting-soon": ["soon"] });
  });

  it("decides them after the language filter", () => {
    // In English it ends tomorrow; dubbed, it runs on.
    const both = listings(
      [lc, cinema("verdi")],
      [
        film("x", [
          showing("lc", day(1), "18:00"),
          showing("verdi", TODAY, "18:00", DUBBED),
          showing("verdi", day(8), "18:00", DUBBED),
        ]),
      ],
    );
    expect(bySection(homeView(both, NOW, q()))).toEqual({ "last-chance": ["x"] });
    expect(bySection(homeView(both, NOW, q({ lang: "all" })))).toEqual({ "now-showing": ["x"] });
  });

  it("orders every section the same way", () => {
    const popular = homeView(d, NOW, q({ sort: "popular" }));
    expect(popular.sections[0]?.cards.map((c) => c.film.id)).toEqual(["eng", "eng2"]);
  });
});

describe("cards", () => {
  it("show the year unless it's this year", () => {
    const d = listings(cinemas, [
      film("this", [showing("verdi", day(1), "19:00")], { year: 2026 }),
      film("last", [showing("verdi", day(1), "19:00")], { year: 2025 }),
      film("none", [showing("verdi", day(1), "19:00")]),
    ]);
    const view = homeView(d, NOW, q());
    expect(card(view, "this")).not.toHaveProperty("year");
    expect(card(view, "last")?.year).toBe(2025);
    expect(card(view, "none")).not.toHaveProperty("year");
  });
});

describe("lead line", () => {
  it("counts the films shown after filtering", () => {
    expect(homeView(doc, NOW, q()).lead).toBe("2 films showing in English");
    expect(homeView(doc, NOW, q()).count).toBe(2);
    expect(homeView(doc, NOW, q({ date: day(1) })).lead).toBe("1 film showing in English");
    expect(homeView(doc, NOW, q({ lang: "all" })).lead).toBe("3 films showing");
  });

  it("is absent when nothing is shown", () => {
    const view = homeView(doc, NOW, q({ date: day(6) }));
    expect(view.count).toBe(0);
    expect(view).not.toHaveProperty("lead");
    expect(view.sections).toEqual([]);
  });

  it("counts films the browser may hide as seen: the server never hides them", () => {
    const view = homeView(doc, NOW, q({ seen: "hide" }));
    expect(view.lead).toBe("2 films showing in English");
    expect(view.href).toBe("/?seen=hide");
  });
});

describe("filter sentence", () => {
  it("reads as the brief's sentence by default", () => {
    const view = homeView(doc, NOW, q());
    expect(view.pickers.map((p) => p.name)).toEqual(["lang", "date", "genre", "sort", "seen"]);
    expect(selected(view)).toEqual([
      "in English",
      "on any date",
      "in all genres",
      "most relevant first",
      "including films I’ve seen",
    ]);
  });

  it("selects each choice in the query", () => {
    const view = homeView(doc, NOW, {
      lang: "all",
      date: day(1),
      genre: "Drama",
      sort: "popular",
      seen: "hide",
    });
    expect(selected(view)).toEqual([
      "in any language",
      "tomorrow",
      "in Drama",
      "most popular first",
      "hiding films I’ve seen",
    ]);
    expect(view.href).toBe(`/?lang=all&date=${day(1)}&genre=Drama&sort=popular&seen=hide`);
  });

  it("offers each choice with its query value, the default's empty", () => {
    const options = (name: string) =>
      homeView(doc, NOW, q())
        .pickers.find((p) => p.name === name)
        ?.options.map((o) => [o.value, o.label]);
    expect(options("lang")).toEqual([
      ["", "in English"],
      ["all", "in any language"],
    ]);
    expect(options("sort")).toEqual([
      ["", "most relevant first"],
      ["popular", "most popular first"],
    ]);
    expect(options("seen")).toEqual([
      ["", "including films I’ve seen"],
      ["hide", "hiding films I’ve seen"],
    ]);
  });
});

describe("nothing matches: one sentence and the single change that fixes it", () => {
  it("relaxes the date first", () => {
    const view = homeView(doc, NOW, q({ date: day(1), genre: "Horror", sort: "popular" }));
    expect(view.empty).toEqual({
      kind: "nothing",
      message: "Nothing in English tomorrow in Horror.",
      fix: {
        label: "Show any date?",
        query: q({ genre: "Horror", sort: "popular" }),
        href: "/?genre=Horror&sort=popular",
      },
    });
  });

  it("then the genre, when any date still has nothing", () => {
    const view = homeView(doc, NOW, q({ date: day(2), genre: "Animation" }));
    expect(view.empty).toEqual({
      kind: "nothing",
      message: "Nothing in English on Sunday 29 in Animation.",
      fix: { label: "Show all genres?", query: q({ date: day(2) }), href: `/?date=${day(2)}` },
    });
  });

  it("then the language", () => {
    const dubbedOnly = listings(
      cinemas,
      films.filter((f) => f.id === "dub"),
    );
    expect(homeView(dubbedOnly, NOW, q()).empty).toEqual({
      kind: "nothing",
      message: "Nothing in English.",
      fix: { label: "Show any language?", query: q({ lang: "all" }), href: "/?lang=all" },
    });
    expect(homeView(dubbedOnly, NOW, q({ date: day(5), genre: "Animation" })).empty).toEqual({
      kind: "nothing",
      message: "Nothing in English on Wednesday 2 in Animation.",
      fix: {
        label: "Show any language?",
        query: q({ lang: "all", date: day(5), genre: "Animation" }),
        href: `/?lang=all&date=${day(5)}&genre=Animation`,
      },
    });
  });

  it("offers no change when none fixes it", () => {
    const over = listings(cinemas, [film("gone", [showing("verdi", TODAY, "10:00")])]);
    expect(homeView(over, NOW, q()).empty).toEqual({
      kind: "nothing",
      message: "Nothing in English.",
    });
  });
});

describe("late at night: when today has nothing left, offer tomorrow", () => {
  const night = new Date("2026-11-27T23:30:00+01:00");
  const d = listings(
    cinemas,
    [
      film("a", [showing("verdi", TODAY, "21:00"), showing("verdi", day(1), "19:00")]),
      film("b", [showing("verdi", TODAY, "22:00"), showing("verdi", day(3), "19:00")]),
    ],
    night,
  );

  it("offers tomorrow for today", () => {
    expect(homeView(d, night, q({ date: TODAY })).empty).toEqual({
      kind: "nothing",
      message: "Nothing left today.",
      fix: { label: "Show tomorrow?", query: q({ date: day(1) }), href: `/?date=${day(1)}` },
    });
  });

  it("counts only what's left today in the query's language", () => {
    const late = new Date("2026-11-27T22:30:00+01:00");
    const mixed = listings(
      cinemas,
      [
        film("eng", [showing("verdi", TODAY, "21:00"), showing("verdi", day(1), "19:00")]),
        film("dub", [showing("balmes", TODAY, "22:45", DUBBED)]),
      ],
      late,
    );
    expect(homeView(mixed, late, q({ date: TODAY })).empty).toEqual({
      kind: "nothing",
      message: "Nothing left today.",
      fix: { label: "Show tomorrow?", query: q({ date: day(1) }), href: `/?date=${day(1)}` },
    });
  });

  it("lists what's still to come on any date", () => {
    expect(filmIds(homeView(d, night, q())).sort()).toEqual(["a", "b"]);
  });

  it("keeps tonight's after-midnight showings on today until 06:00", () => {
    const late = listings(cinemas, [film("c", [showing("verdi", TODAY, "01:30")])], night);
    const one = new Date("2026-11-28T01:00:00+01:00");
    expect(filmIds(homeView(late, one, q({ date: TODAY })))).toEqual(["c"]);
    expect(
      homeView(late, one, q({ date: TODAY })).pickers.find((p) => p.name === "date")?.options[1],
    ).toEqual({ value: TODAY, label: "today", selected: true });
  });
});

describe("all stale", () => {
  const allStale = listings(
    [cinema("verdi", stale), cinema("balmes", stale), cinema("empty")],
    films
      .slice(0, 3)
      .map((f) => ({ ...f, showings: f.showings.map((s) => ({ ...s, cinema_id: "verdi" })) })),
  );

  it.each([
    ["the defaults", q()],
    ["any filter", q({ lang: "all", date: day(1), genre: "Drama" })],
  ])("says so for %s, even with a fresh cinema that lists nothing", (_, query) => {
    const view = homeView(allStale, NOW, query);
    expect(view.empty).toEqual({ kind: "stale", message: ALL_STALE });
    expect(view.sections).toEqual([]);
    expect(view.count).toBe(0);
    expect(view).not.toHaveProperty("lead");
  });

  it("isn't the state while one listing cinema is fresh", () => {
    const one = listings([cinema("verdi"), cinema("balmes", stale)], films.slice(0, 2));
    expect(homeView(one, NOW, q()).empty).toBeUndefined();
  });
});

describe("on the fixture", () => {
  // Monday 23 November 2026, 18:00.
  const now = new Date("2026-11-23T18:00:00+01:00");
  const today = cinemaDay(now);
  const fixture = buildFixture(now);

  it("grants Last chance exactly where the fixture says, with its notes", () => {
    const view = homeView(fixture, now, q());
    const lastChance = view.sections.find((s) => s.id === "last-chance");
    const notes = Object.fromEntries(lastChance?.cards.map((c) => [c.film.id, c.note]) ?? []);
    expect(notes).toEqual({
      "900007": "4 showings",
      "900013": "Today 20:45 at Verdi Park",
      "900014": "4 showings, all at Floridablanca",
      "900016": "Today 21:30 at Maldà",
      "900018": "2 showings, all at Girona",
    });
    // Withheld: one a lower bound a day short, one a full-coverage cinema a day short.
    const nowShowing = view.sections
      .find((s) => s.id === "now-showing")
      ?.cards.map((c) => c.film.id);
    expect(nowShowing).toEqual(expect.arrayContaining(["900015", "900017", "900010", "900001"]));
  });

  it("starts The Cartographer and The Ensemble soon", () => {
    const view = homeView(fixture, now, q());
    expect(card(view, "900006")?.note).toBe("From Thu 26");
    expect(card(view, "900012")?.note).toBe("From Tue 24");
  });

  it("keeps non-English films out by default, and a stale cinema's out always", () => {
    const view = homeView(fixture, now, q());
    for (const id of ["900002", "900003", "mirall-trencat", "900019", "900009"]) {
      expect(card(view, id)).toBeUndefined();
    }
    const all = homeView(fixture, now, q({ lang: "all" }));
    expect(card(all, "900019")?.showings.every((s) => s.cinema_id === "espai-texas")).toBe(true);
  });

  it("has nothing in English on its no-English day, and offers any date", () => {
    const date = addDays(today, NO_ENGLISH_DAY);
    expect(homeView(fixture, now, q({ date })).empty).toEqual({
      kind: "nothing",
      message: "Nothing in English on Friday 27.",
      fix: { label: "Show any date?", query: q(), href: "/" },
    });
  });

  it("offers tomorrow late at night", () => {
    const night = buildFixture(LATE_NIGHT_NOW);
    const date = cinemaDay(LATE_NIGHT_NOW);
    expect(homeView(night, LATE_NIGHT_NOW, q({ date })).empty).toMatchObject({
      message: "Nothing left today.",
      fix: { label: "Show tomorrow?", href: `/?date=${addDays(date, 1)}` },
    });
  });

  it("takes a break when every cinema is stale", () => {
    expect(homeView(buildFixture(now, "all-stale"), now, q()).empty).toEqual({
      kind: "stale",
      message: ALL_STALE,
    });
  });
});
