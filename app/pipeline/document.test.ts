import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Listings, type Film, type Showing } from "../shared/listings.ts";
import { addDays, cinemaDay, madridIso, madridWallClock } from "../shared/madrid.ts";
import {
  buildDocument,
  type CinemaFacts,
  type CinemaStatus,
  type DocumentFilm,
  stateFromDocument,
} from "./document.ts";
import type { AudioLang, VersionAudio } from "./types.ts";

type Built = ReturnType<typeof buildDocument>;
type ListedShowing = DocumentFilm["showings"][number];

const MINUTE = 60_000;
const DAY = 86_400_000;

const facts = (
  id: string,
  name: string,
  code: string,
  coverage: CinemaFacts["coverage"],
): CinemaFacts => ({
  id,
  name,
  short_name: name,
  chain: "Independent",
  code,
  neighborhood: "Gràcia",
  description: "Arthouse",
  lat: 41.4,
  lng: 2.15,
  place_id: `ChIJtestPlace${code}000000000`,
  website_url: "https://example.test/",
  coverage,
});

/** Registry keys to cinemas, in registry order. */
const CINEMAS: ReadonlyMap<string, CinemaFacts> = new Map([
  ["Verdi", facts("verdi", "Cines Verdi", "Ve", "full")],
  ["Maquinista", facts("la-maquinista", "Yelmo La Maquinista", "Mq", "english_only")],
  ["Malda", facts("malda", "Cinema Maldà", "Ma", "full")],
]);
const CINEMA_IDS = [...CINEMAS.values()].map((c) => c.id);

/** Every cinema's sources answered two minutes before `now`. */
function answered(now: Date, publishedThrough?: string): Map<string, CinemaStatus> {
  const checked_at = new Date(now.getTime() - 2 * MINUTE).toISOString();
  const status: CinemaStatus =
    publishedThrough === undefined
      ? { checked_at }
      : { checked_at, published_through: publishedThrough };
  return new Map([...CINEMAS.keys()].map((key) => [key, status]));
}

const showing = (
  cinema: string,
  date: string,
  time: string,
  extra: Partial<VersionAudio> & { booking_url?: string; sold_out?: true } = {},
): ListedShowing => ({ cinema, starts_at: madridIso(date, time), version: "original", ...extra });

const film = (
  title: string,
  showings: ListedShowing[],
  extra: Partial<Omit<DocumentFilm, "title" | "showings">> = {},
): DocumentFilm => ({ title, showings, ...extra });

function build(
  now: Date,
  films: DocumentFilm[],
  options: { previous?: Built; status?: Map<string, CinemaStatus> } = {},
): Built {
  const { previous, status = answered(now) } = options;
  return buildDocument({
    now,
    cinemas: CINEMAS,
    cinemaStatus: status,
    films,
    ...(previous && { previous }),
  });
}

function only<T>(items: readonly T[], what: string): T {
  if (items.length !== 1) throw new Error(`expected one ${what}, got ${items.length}`);
  const [item] = items;
  if (item === undefined) throw new Error(`no ${what}`);
  return item;
}

const filmTitled = (built: Built, title: string): Film =>
  only(
    built.listings.films.filter((f) => f.title === title),
    `film titled ${title}`,
  );
const cinemaOf = (built: Built, id: string) =>
  only(
    built.listings.cinemas.filter((c) => c.id === id),
    `cinema ${id}`,
  );
const allShowings = (built: Built): Showing[] => built.listings.films.flatMap((f) => f.showings);

const NOW = new Date("2026-11-24T10:00:00+01:00");

describe("buildDocument", () => {
  describe("cinemas", () => {
    it("lists every registry cinema, with or without showings", () => {
      const built = build(NOW, [film("Alien", [showing("Verdi", "2026-11-25", "20:00")])]);
      expect(built.listings.cinemas.map((c) => c.id).sort()).toEqual([...CINEMA_IDS].sort());
    });

    it("leaves out showings at a cinema the registry doesn't have", () => {
      const built = build(NOW, [
        film("Alien", [
          showing("Filmax", "2026-11-25", "18:00"),
          showing("Verdi", "2026-11-25", "20:00"),
        ]),
      ]);
      expect(allShowings(built).map((s) => s.cinema_id)).toEqual(["verdi"]);
      expect(Listings.safeParse(built.listings).error).toBeUndefined();
    });

    it("takes published_through and checked_at from the cinema's sources", () => {
      const status = answered(NOW, "2026-12-10");
      const built = build(NOW, [film("Alien", [showing("Verdi", "2026-11-26", "20:00")])], {
        status,
      });
      expect(cinemaOf(built, "verdi")).toMatchObject({
        coverage: "full",
        published_through: "2026-12-10",
        checked_at: status.get("Verdi")?.checked_at,
      });
    });

    it.each([
      ["an earlier day", "2026-11-25", "2026-11-25"],
      ["no day", undefined, "2026-11-23"],
    ])(
      "keeps a presale after published_through listed, given %s",
      (_, publishedThrough, expected) => {
        const built = build(
          NOW,
          // 01:30 on the 28th is the 27th's last showing.
          [film("Alien", [showing("Verdi", "2026-11-28", "01:30")])],
          { status: answered(NOW, publishedThrough) },
        );
        expect(cinemaOf(built, "verdi").published_through).toBe(expected);
        expect(allShowings(built)).toHaveLength(1);
      },
    );

    it("keeps an English-feed-only cinema's coverage, so its published_through is a lower bound", () => {
      const built = build(NOW, [film("Alien", [showing("Maquinista", "2026-11-25", "20:00")])], {
        status: answered(NOW, "2026-11-30"),
      });
      expect(cinemaOf(built, "la-maquinista")).toMatchObject({
        coverage: "english_only",
        published_through: "2026-11-30",
      });
    });

    it("gives a cinema whose sources answered with nothing a checked_at and no published_through", () => {
      const built = build(NOW, [film("Alien", [showing("Verdi", "2026-11-25", "20:00")])]);
      const malda = cinemaOf(built, "malda");
      expect(malda.checked_at).toBe(answered(NOW).get("Malda")?.checked_at);
      expect(malda).not.toHaveProperty("published_through");
    });

    it("gives a cinema no source answered for neither", () => {
      const status = answered(NOW);
      status.delete("Malda");
      const built = build(NOW, [film("Alien", [showing("Verdi", "2026-11-25", "20:00")])], {
        status,
      });
      const malda = cinemaOf(built, "malda");
      expect(malda).not.toHaveProperty("published_through");
      expect(malda).not.toHaveProperty("checked_at");
    });
  });

  describe("the 21-day window", () => {
    const listed = (now: Date, date: string, time: string): boolean => {
      const built = build(now, [film("Alien", [showing("Verdi", date, time)])], {
        status: answered(now, "2026-12-31"),
      });
      return allShowings(built).length > 0;
    };

    it.each([
      ["started", false, "2026-11-24", "21:59"],
      ["starting at now", false, "2026-11-24", "22:00"],
      ["a minute away", true, "2026-11-24", "22:01"],
      ["on the 20th day after today", true, "2026-12-14", "23:00"],
      ["after midnight, still the 20th day's", true, "2026-12-15", "05:59"],
      ["on the 21st day after today", false, "2026-12-15", "06:00"],
      ["weeks away", false, "2026-12-20", "20:00"],
    ])("at 22:00 on the 24th, a showing %s is listed: %s", (_, expected, date, time) => {
      expect(listed(new Date("2026-11-24T22:00:00+01:00"), date, time)).toBe(expected);
    });

    // At 01:00 the cinema day is still the 24th.
    it.each([
      ["that started at 00:30", false, "2026-11-25", "00:30"],
      ["at 01:30", true, "2026-11-25", "01:30"],
      ["late on the 20th day after the 24th", true, "2026-12-15", "05:59"],
      ["on the 21st day after the 24th", false, "2026-12-15", "06:00"],
    ])("at 01:00 on the 25th, a showing %s is listed: %s", (_, expected, date, time) => {
      expect(listed(new Date("2026-11-25T01:00:00+01:00"), date, time)).toBe(expected);
    });
  });

  describe("versions and audio", () => {
    const audioOf = (
      version: VersionAudio["version"],
      audio: AudioLang | undefined,
      originalLang: string | undefined,
    ): Showing["audio"] | undefined => {
      const extra = audio === undefined ? { version } : { version, audio_lang: audio };
      const built = build(NOW, [
        film(
          "Alien",
          [showing("Verdi", "2026-11-25", "20:00", extra)],
          originalLang === undefined ? {} : { original_lang: originalLang },
        ),
      ]);
      return allShowings(built)[0]?.audio;
    };

    it("never publishes a sold-out showing, though another source lists it", () => {
      const built = build(NOW, [
        film("Alien", [
          showing("Verdi", "2026-11-25", "18:00", { sold_out: true }),
          showing("Verdi", "2026-11-25", "18:00"),
          showing("Verdi", "2026-11-25", "20:00"),
        ]),
      ]);
      expect(allShowings(built).map((s) => s.starts_at)).toEqual([
        madridIso("2026-11-25", "20:00"),
      ]);
    });

    it("never publishes a showing whose version is unknown", () => {
      const unlabelled: ListedShowing = {
        cinema: "Verdi",
        starts_at: madridIso("2026-11-25", "18:00"),
      };
      const built = build(NOW, [
        film("Alien", [unlabelled, showing("Verdi", "2026-11-25", "20:00")]),
      ]);
      expect(allShowings(built).map((s) => s.starts_at)).toEqual([
        madridIso("2026-11-25", "20:00"),
      ]);
    });

    it.each<[VersionAudio["version"], AudioLang | undefined, string | undefined, Showing["audio"]]>(
      [
        ["original", "en", "fr", "en"],
        ["original", "other", "en", "other"],
        ["original", undefined, "en", "en"],
        ["original", undefined, "fr", "other"],
        ["original", undefined, undefined, "unknown"],
        ["dubbed", "other", "en", "other"],
      ],
    )(
      "%s version, source audio %s, film's language %s: %s",
      (version, audio, originalLang, expected) => {
        expect(audioOf(version, audio, originalLang)).toBe(expected);
      },
    );

    it.each([["en"], [undefined]])(
      "never takes a dub's audio from the film's language (%s)",
      (originalLang) => {
        const audio = audioOf("dubbed", undefined, originalLang);
        expect(audio).toBeDefined();
        expect(audio).not.toBe("en");
      },
    );

    it("lists two rooms showing one version at one time once, and each version", () => {
      const at = (version: VersionAudio["version"]) =>
        showing("Verdi", "2026-11-25", "20:00", { version });
      const built = build(NOW, [film("Alien", [at("original"), at("original"), at("dubbed")])]);
      expect(
        allShowings(built)
          .map((s) => s.version)
          .sort(),
      ).toEqual(["dubbed", "original"]);
    });
  });

  describe("films", () => {
    const tonight = () => [showing("Verdi", "2026-11-25", "20:00")];

    it("titles a matched film with TMDb's English title, an unmatched one as listed", () => {
      const built = build(NOW, [
        film("Cómo robar un banco", tonight(), {
          tmdb_id: 1001,
          english_title: "How to Rob a Bank",
        }),
        film("Mirall trencat", tonight()),
      ]);
      expect(built.listings.films.map((f) => f.title).sort()).toEqual([
        "How to Rob a Bank",
        "Mirall trencat",
      ]);
    });

    it("lists an unmatched film, with a slug for its id and nothing from TMDb", () => {
      const listed = filmTitled(build(NOW, [film("Mirall trencat", tonight())]), "Mirall trencat");
      expect(listed.id).toBe("mirall-trencat");
      expect(listed.showings).toHaveLength(1);
      for (const key of ["tmdb_id", "poster_path", "rating", "popularity"]) {
        expect(listed).not.toHaveProperty(key);
      }
    });

    it("gives a matched film its TMDb id", () => {
      const listed = only(
        build(NOW, [film("Dune", tonight(), { tmdb_id: 438631 })]).listings.films,
        "film",
      );
      expect(listed).toMatchObject({ id: "438631", tmdb_id: 438631 });
    });

    it("carries TMDb's popularity and rating with its vote count", () => {
      const listed = only(
        build(NOW, [
          film("Dune", tonight(), {
            tmdb_id: 438631,
            rating: 7.8,
            vote_count: 1234,
            popularity: 85.5,
          }),
        ]).listings.films,
        "film",
      );
      expect(listed).toMatchObject({ rating: { average: 7.8, votes: 1234 }, popularity: 85.5 });
    });

    it.each<[string, Partial<DocumentFilm>]>([
      ["no rating or popularity", {}],
      ["a rating without votes", { rating: 0, vote_count: 0 }],
      ["a rating and no vote count", { rating: 6.5 }],
    ])("leaves rating and popularity out when TMDb has %s", (_, extra) => {
      const listed = only(
        build(NOW, [film("Dune", tonight(), { tmdb_id: 438631, ...extra })]).listings.films,
        "film",
      );
      expect(listed).not.toHaveProperty("rating");
      expect(listed).not.toHaveProperty("popularity");
    });

    it("stores TMDb's poster, trailer and credits the way the document does", () => {
      const listed = only(
        build(NOW, [
          film("Fargo", tonight(), {
            tmdb_id: 275,
            imdb_id: "tt0116282",
            year: 1996,
            runtime_mins: 98,
            genres: ["Crime", "Drama"],
            director: "Joel Coen, Ethan Coen",
            cast: ["Frances McDormand", "William H. Macy"],
            synopsis: "A car salesman hires two criminals.",
            tagline: "A lot can happen in the middle of nowhere.",
            poster_url: "https://image.tmdb.org/t/p/w342/rt7cpEr1uP6RTZykBFhBTcRaKvG.jpg",
            trailer_url: "https://www.youtube.com/watch?v=h2tY82z3xXU",
          }),
        ]).listings.films,
        "film",
      );
      expect(listed).toMatchObject({
        imdb_id: "tt0116282",
        year: 1996,
        runtime_minutes: 98,
        genres: ["Crime", "Drama"],
        directors: ["Joel Coen", "Ethan Coen"],
        cast: ["Frances McDormand", "William H. Macy"],
        synopsis: "A car salesman hires two criminals.",
        tagline: "A lot can happen in the middle of nowhere.",
        poster_path: "/rt7cpEr1uP6RTZykBFhBTcRaKvG.jpg",
        trailer_youtube_key: "h2tY82z3xXU",
      });
    });

    it("makes two listings matched to one TMDb film one film with both's showings", () => {
      const built = build(NOW, [
        film("Cómo robar un banco", [showing("Verdi", "2026-11-25", "20:00")], { tmdb_id: 1001 }),
        film("How to Rob a Bank", [showing("Malda", "2026-11-26", "18:00")], { tmdb_id: 1001 }),
      ]);
      const listed = only(built.listings.films, "film");
      expect(listed.id).toBe("1001");
      expect(listed.showings.map((s) => s.cinema_id).sort()).toEqual(["malda", "verdi"]);
    });

    it.each([
      ["first", false],
      ["second", true],
    ])(
      "joins an unmatched listing to the match of one with its imdb id, its language too, the match %s",
      (_, reversed) => {
        const films = [
          film("Cumbres borrascosas", [showing("Verdi", "2026-11-25", "20:00")], {
            imdb_id: "tt32897959",
            tmdb_id: 1001,
            original_lang: "en",
          }),
          film("Wuthering Heights", [showing("Malda", "2026-11-26", "18:00")], {
            imdb_id: "tt32897959",
          }),
        ];
        const built = build(NOW, reversed ? films.reverse() : films);
        const listed = only(built.listings.films, "film");
        expect(listed.id).toBe("1001");
        expect(listed.showings.map((s) => [s.cinema_id, s.audio])).toEqual([
          ["verdi", "en"],
          ["malda", "en"],
        ]);
      },
    );

    it("keeps unmatched listings with different imdb ids apart, titles alike but for punctuation", () => {
      const built = build(NOW, [
        film('"Wuthering Heights"', tonight(), { imdb_id: "tt32897959" }),
        film("Wuthering Heights", tonight(), { imdb_id: "tt0104181" }),
      ]);
      expect(built.listings.films).toHaveLength(2);
    });

    it("keeps a booking link only a later copy of a showing has", () => {
      const url = "https://example.test/book/1";
      const built = build(NOW, [
        film("Alien", tonight(), { tmdb_id: 1001 }),
        film(
          "Alien: el octavo pasajero",
          [showing("Verdi", "2026-11-25", "20:00", { booking_url: url })],
          {
            tmdb_id: 1001,
          },
        ),
      ]);
      expect(allShowings(built).map((s) => s.booking_url)).toEqual([url]);
    });
  });

  describe("film ids", () => {
    const at = (days: number) => new Date(NOW.getTime() + days * DAY);
    /** A showing the day after `now`. */
    const soon = (now: Date) => [showing("Verdi", addDays(madridWallClock(now).date, 1), "20:00")];

    it("records the slug a film had before it was matched", () => {
      const first = build(NOW, [film("The Cat in the Hat", soon(NOW))]);
      expect(filmTitled(first, "The Cat in the Hat").id).toBe("the-cat-in-the-hat");

      const second = build(at(1), [film("The Cat in the Hat", soon(at(1)), { tmdb_id: 1234 })], {
        previous: first,
      });
      const listed = only(second.listings.films, "film");
      expect(listed.id).toBe("1234");
      expect(listed.previous_ids).toEqual(["the-cat-in-the-hat"]);
    });

    it("accumulates previous ids across runs, never twice", () => {
      const listing = (now: Date, tmdbId?: number) =>
        film("Mirall trencat", soon(now), tmdbId === undefined ? {} : { tmdb_id: tmdbId });
      const first = build(NOW, [listing(NOW)]);
      const second = build(at(1), [listing(at(1), 111)], { previous: first });
      const third = build(at(2), [listing(at(2), 222)], { previous: second });
      const fourth = build(at(3), [listing(at(3), 222)], { previous: third });

      for (const built of [third, fourth]) {
        const listed = only(built.listings.films, "film");
        expect(listed.id).toBe("222");
        expect([...(listed.previous_ids ?? [])].sort()).toEqual(["111", "mirall-trencat"]);
      }
    });

    it("never gives two films one id, even when their titles slug alike", () => {
      const titles = ["東京物語", "七人の侍", "Ça va", "Ca va", "1917", "1984"];
      const built = build(
        NOW,
        titles.map((title) => film(title, soon(NOW))),
      );
      const ids = built.listings.films.map((f) => f.id);
      expect(ids).toHaveLength(titles.length);
      expect(new Set(ids).size).toBe(titles.length);
    });

    it("keeps each film's id from run to run, whatever order the films come in", () => {
      const titles = ["東京物語", "七人の侍", "Ça va", "Ca va"];
      const idsOf = (built: Built) =>
        Object.fromEntries(built.listings.films.map((f) => [f.title, f.id]));
      const first = build(
        NOW,
        titles.map((title) => film(title, soon(NOW))),
      );
      const second = build(
        at(1),
        [...titles].reverse().map((title) => film(title, soon(at(1)))),
        { previous: first },
      );
      expect(idsOf(second)).toEqual(idsOf(first));
    });
  });

  describe("ended films", () => {
    const showingOn25th = () =>
      film("Mirall trencat", [showing("Verdi", "2026-11-25", "20:00")], { tmdb_id: 4321 });
    const madrid = (iso: string) => new Date(`${iso}:00+01:00`);

    it("keeps a film for 30 days after its last showing, then drops it", () => {
      const first = build(NOW, [showingOn25th()]);
      const ended = build(madrid("2026-11-27T10:00"), [], { previous: first });
      const later = build(madrid("2026-12-24T10:00"), [], { previous: ended });
      const gone = build(madrid("2026-12-27T10:00"), [], { previous: later });

      for (const built of [ended, later]) {
        const kept = only(built.listings.films, "film");
        expect(kept).toMatchObject({ id: "4321", tmdb_id: 4321, showings: [] });
        expect(Listings.safeParse(built.listings).error).toBeUndefined();
      }
      expect(gone.listings.films).toEqual([]);
    });

    it("gives a film that comes back its showings", () => {
      const first = build(NOW, [showingOn25th()]);
      const ended = build(madrid("2026-11-27T10:00"), [], { previous: first });
      const back = build(
        madrid("2026-12-01T10:00"),
        [film("Mirall trencat", [showing("Malda", "2026-12-03", "19:00")], { tmdb_id: 4321 })],
        { previous: ended },
      );
      const listed = only(back.listings.films, "film");
      expect(listed.id).toBe("4321");
      expect(listed.showings.map((s) => s.cinema_id)).toEqual(["malda"]);
    });
  });
});

describe("stateFromDocument", () => {
  const ENDED_AT = new Date("2026-11-27T10:00:00+01:00");
  /** "Mirall trencat" (4321) ended; "Alien" (348) still showing. */
  const built = () => {
    const first = build(NOW, [
      film("Mirall trencat", [showing("Verdi", "2026-11-25", "20:00")], { tmdb_id: 4321 }),
      film("Alien", [showing("Malda", "2026-11-28", "19:00")], { tmdb_id: 348 }),
    ]);
    return build(
      ENDED_AT,
      [film("Alien", [showing("Malda", "2026-11-28", "19:00")], { tmdb_id: 348 })],
      { previous: first },
    );
  };

  it("gives back the stored state of the document it was written with", () => {
    const { listings, state } = built();
    expect(state.last_showing["4321"]).toBe(madridIso("2026-11-25", "20:00"));
    expect(stateFromDocument(listings, state)).toEqual(state);
  });

  it("takes a film's titles from the stored state, an empty list included", () => {
    const { listings, state } = built();
    const stored = {
      ...state,
      listed_titles: { "348": ["Alien: el octavo pasajero"], "4321": [] },
    };
    expect(stateFromDocument(listings, stored).listed_titles).toEqual({
      "348": ["Alien: el octavo pasajero"],
      "4321": [],
    });
  });

  it("without a stored state, lists each film under its title, and an ended one ended now", () => {
    const { listings } = built();
    expect(stateFromDocument(listings)).toEqual({
      last_showing: { "348": madridIso("2026-11-28", "19:00"), "4321": listings.generated_at },
      listed_titles: { "348": ["Alien"], "4321": ["Mirall trencat"] },
    });
  });
});

describe("buildDocument, for any valid input", () => {
  const titles = fc.oneof(
    fc.constantFrom(
      "Mirall trencat",
      "The Cat in the Hat",
      "1917",
      "東京物語",
      "Ça va",
      "Ca va",
      "Dune",
    ),
    fc
      .string({ unit: "grapheme", minLength: 1 })
      .map((s) => s.trim())
      .filter((s) => s !== ""),
  );
  const text = fc
    .string({ unit: "grapheme", minLength: 1 })
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const posterPath = fc.oneof(
    fc.stringMatching(/^\/[\w-]{5,30}\.(?:jpg|png)$/),
    fc
      .string({ minLength: 1 })
      .map((s) => `/${s.replace(/[?#\s]/g, "")}`)
      .filter((s) => s.length > 1),
  );
  const youtubeKey = fc.oneof(fc.stringMatching(/^[\w-]{11}$/), fc.stringMatching(/^[\w-]{1,20}$/));

  const showingAt = (now: Date) =>
    fc
      .record(
        {
          cinema: fc.constantFrom(...CINEMAS.keys(), "Filmax"),
          minutes: fc.integer({ min: -2 * 24 * 60, max: 25 * 24 * 60 }),
          version: fc.constantFrom("original" as const, "dubbed" as const),
          audio_lang: fc.constantFrom("en" as const, "other" as const),
          booking_url: fc.oneof(
            fc.constant("https://verdibcn.admit-one.eu/seats/217082/"),
            fc.webUrl(),
          ),
        },
        { requiredKeys: ["cinema", "minutes"] },
      )
      .map(({ minutes, ...rest }): ListedShowing => {
        const { date, time } = madridWallClock(new Date(now.getTime() + minutes * MINUTE));
        return { ...rest, starts_at: madridIso(date, time) };
      });

  const filmAt = (now: Date) =>
    fc.record(
      {
        title: titles,
        showings: fc.array(showingAt(now), { maxLength: 6 }),
        tmdb_id: fc.integer({ min: 1, max: 6 }),
        imdb_id: fc.stringMatching(/^tt\d{1,9}$/),
        year: fc.integer({ min: 1850, max: 2150 }),
        english_title: text,
        original_lang: fc.constantFrom("en", "fr", "es", "ja"),
        rating: fc.double({ min: 0, max: 10, noNaN: true }),
        vote_count: fc.integer({ min: 0, max: 5000 }),
        popularity: fc.double({ min: 0, max: 1000, noNaN: true }),
        runtime_mins: fc.integer({ min: 1, max: 400 }),
        genres: fc.array(text, { minLength: 1, maxLength: 3 }),
        director: fc.array(text, { minLength: 1, maxLength: 3 }).map((names) => names.join(", ")),
        cast: fc.array(text, { minLength: 1, maxLength: 5 }),
        synopsis: text,
        tagline: text,
        poster_url: posterPath.map((path) => `https://image.tmdb.org/t/p/w342${path}`),
        trailer_url: youtubeKey.map((key) => `https://www.youtube.com/watch?v=${key}`),
      },
      { requiredKeys: ["title", "showings"] },
    );

  const statusAt = (now: Date) =>
    fc
      .tuple(
        ...[...CINEMAS.keys()].map((key) =>
          fc
            .record(
              {
                minutesAgo: fc.integer({ min: 0, max: 3 * 24 * 60 }),
                daysAhead: fc.integer({ min: -2, max: 25 }),
              },
              { requiredKeys: ["minutesAgo"] },
            )
            .map(({ minutesAgo, daysAhead }): [string, CinemaStatus] => {
              const checked_at = new Date(now.getTime() - minutesAgo * MINUTE).toISOString();
              return [
                key,
                daysAhead === undefined
                  ? { checked_at }
                  : { checked_at, published_through: addDays(cinemaDay(now), daysAhead) },
              ];
            }),
        ),
      )
      .map((entries) => new Map(entries));

  const runAt = (now: Date) =>
    fc.record({ films: fc.array(filmAt(now), { maxLength: 6 }), status: statusAt(now) });

  const nows = fc.date({
    min: new Date("2026-01-01T00:00:00Z"),
    max: new Date("2028-12-31T23:59:59Z"),
    noInvalidDate: true,
  });

  /** Two runs: the second up to 40 days after the first, reading its output. */
  const twoRuns = nows.chain((firstNow) =>
    fc.integer({ min: 0, max: 40 * 24 * 60 }).chain((minutes) => {
      const secondNow = new Date(firstNow.getTime() + minutes * MINUTE);
      return fc.record({
        first: runAt(firstNow).map((run) => ({ ...run, now: firstNow })),
        second: runAt(secondNow).map((run) => ({ ...run, now: secondNow })),
      });
    }),
  );

  interface Run {
    now: Date;
    films: DocumentFilm[];
    status: Map<string, CinemaStatus>;
  }
  const run = ({ now, films, status }: Run, previous?: Built): Built =>
    build(now, films, { status, ...(previous && { previous }) });

  const check = (input: Run, built: Built): void => {
    const { now } = input;
    const today = cinemaDay(now);
    const lastDay = addDays(today, 20);
    const doc = built.listings;

    expect(Listings.safeParse(doc).error?.issues).toBeUndefined();
    expect(doc.cinemas.map((c) => c.id).sort()).toEqual([...CINEMA_IDS].sort());

    for (const s of doc.films.flatMap((f) => f.showings)) {
      const start = new Date(s.starts_at);
      expect(start.getTime()).toBeGreaterThan(now.getTime());
      expect(cinemaDay(start) >= today && cinemaDay(start) <= lastDay).toBe(true);
    }

    // published_through is the sources' full programme, capped at the window's end: a showing
    // after it is a presale, listed all the same (below).
    for (const [key, facts] of CINEMAS) {
      const reported = input.status.get(key)?.published_through;
      const listing = doc.films.some((f) => f.showings.some((s) => s.cinema_id === facts.id));
      const through = doc.cinemas.find((c) => c.id === facts.id)?.published_through;
      if (reported !== undefined) {
        expect(through).toBe(reported > lastDay ? lastDay : reported);
      } else {
        expect(through).toBe(listing ? addDays(today, -1) : undefined);
      }
    }

    // Nothing listable goes missing: every labelled showing at a registry cinema in the window.
    const listedKeys = new Set(
      doc.films.flatMap((f) => f.showings.map((s) => `${s.cinema_id} ${s.starts_at} ${s.version}`)),
    );
    for (const s of input.films.flatMap((f) => f.showings)) {
      const cinema = CINEMAS.get(s.cinema);
      const start = new Date(s.starts_at);
      const day = cinemaDay(start);
      if (
        cinema === undefined ||
        s.version === undefined ||
        start.getTime() <= now.getTime() ||
        day > lastDay
      )
        continue;
      const key = `${cinema.id} ${s.starts_at} ${s.version}`;
      expect(listedKeys.has(key), key).toBe(true);
    }
  };

  it("builds a valid document of the window's showings, every listable one included", () => {
    fc.assert(
      fc.property(twoRuns, ({ first, second }) => {
        const firstBuilt = run(first);
        check(first, firstBuilt);
        check(second, run(second, firstBuilt));
      }),
      { numRuns: 200 },
    );
  });
});
