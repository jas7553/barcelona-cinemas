import { describe, expect, it } from "vitest";
import type { Cinema, Showing } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";
import { DUBBED, NOW, TODAY, cinema, day, film, showing } from "../home/test-doc.ts";
import { type Column, type FilmView, filmView, mapsUrl } from "./view.ts";

const HOUR = 3_600_000;
const COLUMNS: readonly Column[] = ["afternoon", "evening", "late"];
const VERDI = cinema("verdi");

interface Placed {
  day: string;
  column: Column;
  time: string;
  cinema: string;
  afterMidnight: boolean;
}

/** Every listed showing, by day, then column, then its place in the column. */
function placed(view: FilmView): Placed[] {
  return view.days.flatMap((d) =>
    COLUMNS.flatMap((column) =>
      d.columns[column].map((s) => ({
        day: d.day,
        column,
        time: s.time,
        cinema: s.cinema.id,
        afterMidnight: s.afterMidnight,
      })),
    ),
  );
}

function viewOf(
  showings: Showing[],
  cinemas: Cinema[] = [VERDI],
  now = NOW,
  lang: Lang = "en",
): FilmView {
  return filmView(film("1", showings), cinemas, now, lang);
}

describe("time of day (brief, Data rules; plan §3 #9): Afternoon <17:00, Evening 17:00–20:59, Late ≥21:00 and after midnight", () => {
  // Tomorrow, so nothing has started. 00:30 and 05:59 are on the next calendar date.
  it.each([
    ["06:00", day(1), "afternoon", false],
    ["16:59", day(1), "afternoon", false],
    ["17:00", day(1), "evening", false],
    ["20:59", day(1), "evening", false],
    ["21:00", day(1), "late", false],
    ["00:30", day(1), "late", true],
    ["05:59", day(1), "late", true],
  ] as const)("%s goes on %s, %s; after midnight: %s", (time, on, column, afterMidnight) => {
    expect(placed(viewOf([showing("verdi", day(1), time)]))).toEqual([
      { day: on, column, time, cinema: "verdi", afterMidnight },
    ]);
  });

  it("after-midnight showings sit last in the previous day's Late column, after its other Late ones", () => {
    const view = viewOf(
      [
        showing("verdi", day(1), "05:59"),
        showing("balmes", day(1), "00:30"),
        showing("verdi", day(1), "23:30"),
        showing("balmes", day(1), "21:00"),
        // 06:00 on the next calendar date starts the next cinema day.
        showing("verdi", day(2), "06:00"),
      ],
      [VERDI, cinema("balmes")],
    );
    expect(view.days.map((d) => d.day)).toEqual([day(1), day(2)]);
    expect(view.days[0]?.columns.late.map((s) => [s.time, s.afterMidnight])).toEqual([
      ["21:00", false],
      ["23:30", false],
      ["00:30", true],
      ["05:59", true],
    ]);
    expect(view.days[1]?.columns.afternoon.map((s) => s.time)).toEqual(["06:00"]);
  });

  it("gives each showing its own starts_at", () => {
    const s = showing("verdi", day(1), "00:30");
    expect(viewOf([s]).days[0]?.columns.late[0]?.startsAt).toBe(s.starts_at);
  });
});

describe("days (brief, Film page: one row per day)", () => {
  it("has a row for each day with a showing, in order, and none for days without", () => {
    const view = viewOf([
      showing("verdi", day(3), "19:00"),
      showing("verdi", day(1), "19:00"),
      showing("verdi", day(1), "16:00"),
    ]);
    expect(view.days.map((d) => d.day)).toEqual([day(1), day(3)]);
    expect(view.days[0]?.columns.afternoon.map((s) => s.time)).toEqual(["16:00"]);
  });
});

describe("today's past showings (brief, Data rules): hidden once the start time has passed", () => {
  // NOW is 12:00 on TODAY.
  it.each([
    ["11:59", false],
    ["12:00", false],
    ["12:01", true],
  ])("today's %s is listed: %s", (time, listed) => {
    expect(placed(viewOf([showing("verdi", TODAY, time)])).length).toBe(listed ? 1 : 0);
  });

  it("at 01:00, tonight's 00:30 is gone and its 05:59 is still today's Late (plan §3 #9)", () => {
    const oneAm = new Date(`${day(1)}T01:00:00+01:00`);
    const view = viewOf(
      [showing("verdi", TODAY, "00:30"), showing("verdi", TODAY, "05:59")],
      [cinema("verdi", {}, oneAm)],
      oneAm,
    );
    expect(placed(view)).toEqual([
      { day: TODAY, column: "late", time: "05:59", cinema: "verdi", afterMidnight: true },
    ]);
  });
});

describe("stale data (plan §3 #3): a cinema no source has answered for 36 h is hidden", () => {
  const stale = (hours: number) =>
    cinema("balmes", { checked_at: new Date(NOW.getTime() - hours * HOUR).toISOString() });

  it.each([
    [35, true],
    [36, false],
  ])("checked %s h ago: listed %s", (hours, listed) => {
    const view = viewOf([showing("balmes", day(1), "19:00")], [stale(hours)]);
    expect(placed(view).length).toBe(listed ? 1 : 0);
    expect(view.showingAt.length).toBe(listed ? 1 : 0);
  });

  it("hides a showing at a cinema the document doesn't have", () => {
    expect(placed(viewOf([showing("nowhere", day(1), "19:00")]))).toEqual([]);
  });
});

describe("language (brief, Data rules; plan §3 #10): English is the original version with English audio", () => {
  const showings = [
    showing("verdi", day(1), "16:00"),
    showing("verdi", day(1), "17:00", DUBBED),
    showing("verdi", day(1), "18:00", { audio: "other" }),
    showing("verdi", day(1), "19:00", { audio: "unknown" }),
    // Neither started nor stale ones count as hidden by language.
    showing("verdi", TODAY, "10:00", DUBBED),
    showing("balmes", day(1), "20:00", DUBBED),
  ];
  const cinemas = [VERDI, cinema("balmes", { checked_at: "2026-11-20T12:00:00Z" })];

  it.each([
    ["en", ["16:00"], 3],
    ["all", ["16:00", "17:00", "18:00", "19:00"], 0],
  ] as const)("lang=%s lists %j and counts %s hidden by language", (lang, times, hidden) => {
    const view = filmView(film("1", showings), cinemas, NOW, lang);
    expect(placed(view).map((s) => s.time)).toEqual(times);
    expect(view.hiddenByLanguage).toBe(hidden);
  });

  it("marks the dubbed showings, not the original-version ones in another language", () => {
    const view = filmView(film("1", showings), cinemas, NOW, "all");
    expect(view.days[0]?.columns.afternoon.map((s) => s.dubbed)).toEqual([false]);
    expect(view.days[0]?.columns.evening.map((s) => [s.time, s.dubbed])).toEqual([
      ["17:00", true],
      ["18:00", false],
      ["19:00", false],
    ]);
  });

  it("a film with only other-language showings left lists none under lang=en, and isn't ended", () => {
    const view = viewOf([showing("verdi", day(1), "19:00", DUBBED)]);
    expect(view.days).toEqual([]);
    expect(view.hiddenByLanguage).toBe(1);
    expect(view.ended).toBe(false);
  });
});

describe("partly published days (brief, Data rules; plan §3 #2, #13)", () => {
  const showings = [
    showing("verdi", day(2), "19:00"),
    showing("verdi", day(3), "19:00"),
    showing("verdi", day(4), "19:00"),
  ];
  const flags = (cinemas: Cinema[]) =>
    viewOf(showings, cinemas).days.map((d) => [d.day, d.partlyPublished]);

  it("flags a day after a full-coverage cinema's published_through, not the day itself", () => {
    expect(flags([cinema("verdi", { published_through: day(3) })])).toEqual([
      [day(2), false],
      [day(3), false],
      [day(4), true],
    ]);
  });

  it("all cinemas count: one not showing the film, or stale, still flags the days after its own", () => {
    const other = (over: Partial<Cinema>) =>
      cinema("other", { published_through: day(2), ...over });
    const expected = [
      [day(2), false],
      [day(3), true],
      [day(4), true],
    ];
    expect(flags([VERDI, other({})])).toEqual(expected);
    expect(flags([VERDI, other({ checked_at: "2026-11-20T12:00:00Z" })])).toEqual(expected);
  });

  it("ignores an English-feed-only cinema's published_through", () => {
    const englishOnly = cinema("filmoteca", {
      coverage: "english_only",
      published_through: day(2),
    });
    expect(flags([VERDI, englishOnly]).every(([, flagged]) => flagged === false)).toBe(true);
  });

  it("ignores a cinema with no published_through: it lists nothing at all", () => {
    const nothingListed = cinema("sarria");
    delete nothingListed.published_through;
    expect(flags([VERDI, nothingListed]).every(([, flagged]) => flagged === false)).toBe(true);
  });
});

describe("columns (brief, Film page): only columns with showings are drawn", () => {
  it.each([
    [
      ["15:00", "21:30"],
      ["afternoon", "late"],
    ],
    [["22:00", "00:30"], ["late"]],
    [
      ["16:59", "17:00", "21:00"],
      ["afternoon", "evening", "late"],
    ],
  ])("showings at %j draw %j", (times, columns) => {
    const view = viewOf(times.map((time, i) => showing("verdi", day(1 + i), time)));
    expect(view.columns).toEqual(columns);
  });

  it("keeps a drawn column on a day that has nothing in it", () => {
    const view = viewOf([showing("verdi", day(1), "15:00"), showing("verdi", day(2), "21:30")]);
    expect(view.days[0]?.columns.late).toEqual([]);
    expect(view.days[1]?.columns.afternoon).toEqual([]);
  });
});

describe("Showing at (brief, Film page): grouped by chain, then alphabetical", () => {
  const chains: [string, Cinema["chain"]][] = [
    ["zeta", "Mooby"],
    ["alpha", "Independent"],
    ["beta", "Mooby"],
    ["gamma", "Renoir"],
    ["delta", "Cinesa"],
    ["epsilon", "Verdi"],
    ["eta", "Yelmo"],
    ["theta", "Independent"],
  ];
  const cinemas = chains.map(([id, chain]) => cinema(id, { chain }));

  it("groups by chain in the schema's order, then by name", () => {
    const view = viewOf(
      cinemas.map((c) => showing(c.id, day(1), "19:00")),
      cinemas,
    );
    expect(view.showingAt.map((g) => [g.chain, g.cinemas.map((c) => c.id)])).toEqual([
      ["Mooby", ["beta", "zeta"]],
      ["Cinesa", ["delta"]],
      ["Yelmo", ["eta"]],
      ["Verdi", ["epsilon"]],
      ["Renoir", ["gamma"]],
      ["Independent", ["alpha", "theta"]],
    ]);
  });

  it("names only cinemas with a showing listed", () => {
    const view = viewOf(
      [
        showing("alpha", day(1), "19:00"),
        showing("beta", day(1), "19:00", DUBBED),
        showing("gamma", TODAY, "10:00"),
      ],
      cinemas,
    );
    expect(view.showingAt.flatMap((g) => g.cinemas.map((c) => c.id))).toEqual(["alpha"]);
  });
});

describe("booking link (brief, Data rules): the booking URL, else the cinema's site", () => {
  it.each([
    ["with a booking URL", { booking_url: "https://verdi.example.com/book/1" }, true],
    ["without one", {}, false],
  ] as const)("%s", (_, over, booking) => {
    const [s] = viewOf([showing("verdi", day(1), "19:00", over)]).days[0]?.columns.evening ?? [];
    expect(s?.booking).toBe(booking);
    expect(s?.href).toBe(booking ? "https://verdi.example.com/book/1" : VERDI.website_url);
  });
});

describe("maps link (brief, Film page; plan §3 #11): the cinema's Google Maps place page", () => {
  it("searches for the name, pinned to the place id", () => {
    const url = mapsUrl({ name: "Cinema Maldà & Co", place_id: "ChIJtestmalda00000000000" });
    const [base, query = ""] = url.split("?");
    const params = query
      .split("&")
      .map((pair) => pair.split("=").map((part) => decodeURIComponent(part.replaceAll("+", " "))));
    expect(base).toBe("https://www.google.com/maps/search/");
    expect(Object.fromEntries(params)).toEqual({
      api: "1",
      query: "Cinema Maldà & Co",
      query_place_id: "ChIJtestmalda00000000000",
    });
  });
});

describe("ended (brief, decided earlier): kept 30 days, with no showings in the document", () => {
  it("is ended with no showings at all", () => {
    const view = viewOf([]);
    expect(view).toMatchObject({ ended: true, days: [], columns: [], showingAt: [] });
  });

  it("isn't ended while it has showings, though none is left to list", () => {
    const stale = cinema("balmes", { checked_at: "2026-11-20T12:00:00Z" });
    const view = viewOf(
      [showing("verdi", TODAY, "10:00"), showing("balmes", day(1), "19:00")],
      [VERDI, stale],
    );
    expect(view).toMatchObject({ ended: false, days: [] });
  });
});
