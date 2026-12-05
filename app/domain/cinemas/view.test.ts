import { describe, expect, it } from "vitest";
import type { Cinema, Film } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";
import { DUBBED, NOW, TODAY, cinema, day, film, listings, showing } from "../home/test-doc.ts";
import { type CinemasView, cinemasView } from "./view.ts";

const HOUR = 3_600_000;
const checkedHoursAgo = (hours: number) => ({
  checked_at: new Date(NOW.getTime() - hours * HOUR).toISOString(),
});

/** Each cinema's id and its films' ids, in page order. */
function entries(view: CinemasView): [string, string[]][] {
  return view.groups.flatMap((g) =>
    g.cinemas.map((e): [string, string[]] => [e.cinema.id, e.films.map((f) => f.id)]),
  );
}

function filmsAt(view: CinemasView, cinemaId: string): string[] | undefined {
  return entries(view).find(([id]) => id === cinemaId)?.[1];
}

function viewOf(cinemas: Cinema[], films: Film[], lang: Lang = "en", now = NOW): CinemasView {
  return cinemasView(listings(cinemas, films, now), now, lang);
}

describe("grouping (brief, Cinemas page: grouped by chain)", () => {
  it("groups every cinema by chain in the schema's order, then by name", () => {
    const view = viewOf(
      [
        cinema("zumzeig", { name: "Zumzeig Cinecooperativa" }),
        cinema("verdi-park", { name: "Verdi Park", chain: "Verdi" }),
        cinema("aribau", { name: "Mooby Aribau", chain: "Mooby" }),
        cinema("filmoteca", { name: "Filmoteca de Catalunya" }),
        cinema("verdi", { name: "Cines Verdi", chain: "Verdi" }),
      ],
      [],
    );
    expect(view.groups.map((g) => [g.chain, g.cinemas.map((e) => e.cinema.id)])).toEqual([
      ["Mooby", ["aribau"]],
      ["Verdi", ["verdi", "verdi-park"]],
      ["Independent", ["filmoteca", "zumzeig"]],
    ]);
  });
});

describe("a cinema's films (brief, Cinemas page: the posters of what it's showing)", () => {
  const verdi = cinema("verdi");
  const balmes = cinema("balmes");

  it("lists a film at each cinema with a showing of it listed, in Home's relevance order", () => {
    const view = viewOf(
      [verdi, balmes],
      [
        film("fair", [showing("verdi", day(1), "19:00")], { rating: { average: 6, votes: 900 } }),
        film("great", [showing("verdi", day(2), "19:00"), showing("balmes", day(1), "19:00")], {
          rating: { average: 8.5, votes: 900 },
        }),
        film("ended", []),
      ],
    );
    expect(filmsAt(view, "verdi")).toEqual(["great", "fair"]);
    expect(filmsAt(view, "balmes")).toEqual(["great"]);
  });

  it("keeps a cinema with nothing listed, with no films (2026-12-04 decision)", () => {
    const view = viewOf(
      [verdi, cinema("sarria")],
      [film("1", [showing("verdi", day(1), "19:00")])],
    );
    expect(filmsAt(view, "sarria")).toEqual([]);
  });
});

// The rules themselves are listedShowings' (home/showings.test.ts).
describe("what's listed (brief, Data rules): no started showing, no stale cinema's, English by default", () => {
  const cinemas = [cinema("verdi"), cinema("balmes", checkedHoursAgo(36))];
  const films = [
    film("english", [showing("verdi", day(1), "19:00")]),
    film("dubbed", [showing("verdi", day(1), "17:00", DUBBED)]),
    // NOW is 12:00 on TODAY.
    film("started", [showing("verdi", TODAY, "12:00")]),
    film("stale", [showing("balmes", day(1), "19:00")]),
  ];

  it.each([
    ["en", ["english"]],
    ["all", ["dubbed", "english"]],
  ] as const)("under %s lists %j", (lang, listed) => {
    const view = viewOf(cinemas, films, lang);
    expect(filmsAt(view, "verdi")?.sort()).toEqual(listed);
    expect(filmsAt(view, "balmes")).toEqual([]);
  });
});

describe("lead line (brief, Cinemas page: how many cinemas are showing films)", () => {
  // English at Verdi, dubbed only at Balmes, nothing at Sarrià.
  const cinemas = [cinema("verdi"), cinema("balmes"), cinema("sarria")];
  const films = [
    film("english", [showing("verdi", day(1), "19:00")]),
    film("dubbed", [showing("balmes", day(1), "17:00", DUBBED)]),
  ];

  it.each([
    ["en", 1],
    ["all", 2],
  ] as const)("under %s counts %i: the cinemas with a film listed in the language", (lang, n) => {
    expect(viewOf(cinemas, films, lang).count).toBe(n);
  });
});

describe("English-only note (2026-12-04 decision): an english_only cinema, under ?lang=all only", () => {
  it.each([
    ["english_only", "all", true],
    ["english_only", "en", false],
    ["full", "all", false],
    ["full", "en", false],
  ] as const)("a %s cinema under %s: %s", (coverage, lang, note) => {
    const view = viewOf(
      [cinema("maquinista", { coverage })],
      [film("1", [showing("maquinista", day(1), "19:00")])],
      lang,
    );
    expect(view.groups[0]?.cinemas[0]?.englishOnly).toBe(note);
  });
});

describe("all stale (brief, States: Showtimes are taking a break)", () => {
  const films = [film("1", [showing("verdi", day(1), "19:00")])];

  it("is all stale when every cinema that lists anything is, and still has every cinema, empty", () => {
    const view = viewOf([cinema("verdi", checkedHoursAgo(40)), cinema("sarria")], films);
    expect(view.allStale).toBe(true);
    expect(view.count).toBe(0);
    expect(entries(view)).toEqual([
      ["sarria", []],
      ["verdi", []],
    ]);
  });

  it("isn't, while one cinema that lists something is fresh", () => {
    const view = viewOf([cinema("verdi"), cinema("balmes", checkedHoursAgo(40))], films);
    expect(view.allStale).toBe(false);
  });
});
