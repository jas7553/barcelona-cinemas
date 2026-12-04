import { describe, expect, it } from "vitest";
import { Listings } from "../shared/listings.ts";
import { madridIso } from "../shared/madrid.ts";
import { buildDocument, type CinemaFacts, type DocumentFilm } from "./document.ts";
import { filmId } from "./film-id.ts";

const VERDI: CinemaFacts = {
  id: "verdi",
  name: "Cines Verdi",
  short_name: "Verdi",
  chain: "Verdi",
  code: "Ve",
  neighborhood: "Gràcia",
  description: "Arthouse",
  lat: 41.4,
  lng: 2.15,
  place_id: "ChIJtestPlaceVe000000000",
  website_url: "https://example.test/",
  coverage: "full",
};

const NOW = new Date("2026-11-24T10:00:00+01:00");
const LATER = new Date("2026-11-27T10:00:00+01:00");

type Built = ReturnType<typeof buildDocument>;

const film = (title: string, date: string, extra: Partial<DocumentFilm> = {}): DocumentFilm => ({
  title,
  showings: [{ cinema: "Verdi", starts_at: madridIso(date, "20:00"), version: "original" }],
  ...extra,
});

function build(now: Date, films: DocumentFilm[], previous?: Built, publishedThrough?: string) {
  const checked_at = now.toISOString();
  return buildDocument({
    now,
    cinemas: new Map([["Verdi", VERDI]]),
    cinemaStatus: new Map([
      [
        "Verdi",
        publishedThrough === undefined
          ? { checked_at }
          : { checked_at, published_through: publishedThrough },
      ],
    ]),
    films,
    ...(previous && { previous }),
  });
}

const idsOf = (built: Built) =>
  Object.fromEntries(built.listings.films.map((f) => [f.id, f.previous_ids ?? []]));

describe("buildDocument published_through", () => {
  it("caps a source's far-off day at the window's end", () => {
    const built = build(NOW, [film("Alien", "2026-11-25")], undefined, "2027-05-10");
    expect(built.listings.cinemas[0]?.published_through).toBe("2026-12-14");
  });
});

describe("buildDocument film ids", () => {
  it("follows a matched film to a new TMDb id by its listed title", () => {
    const first = build(NOW, [
      film("Cómo robar un banco", "2026-11-28", {
        tmdb_id: 1001,
        english_title: "How to Rob a Bank",
      }),
    ]);
    const second = build(
      LATER,
      [film("Cómo robar un banco", "2026-11-28", { tmdb_id: 2002 })],
      first,
    );
    expect(idsOf(second)).toEqual({ "2002": ["1001"] });
  });

  it("keeps a same-titled film that ended as its own film", () => {
    const first = build(NOW, [
      film("Dune", "2026-11-25", { tmdb_id: 841 }),
      film("Dune", "2026-11-25", { tmdb_id: 438631 }),
    ]);
    const second = build(LATER, [film("Dune", "2026-11-28", { tmdb_id: 438631 })], first);
    expect(idsOf(second)).toEqual({ "841": [], "438631": [] });
    expect(second.listings.films.find((f) => f.id === "841")?.showings).toEqual([]);
  });

  // Frankenstein (2025) has ended; a week later a screening of the 1931 film appears.
  it("gives a same-titled film another TMDb id than an ended one's, and leaves the ended one be", () => {
    const first = build(NOW, [film("Frankenstein", "2026-11-25", { tmdb_id: 1062722 })]);
    const ended = build(LATER, [], first);
    const second = build(
      new Date("2026-12-04T10:00:00+01:00"),
      [film("Frankenstein", "2026-12-05", { tmdb_id: 3035 })],
      ended,
    );
    expect(idsOf(second)).toEqual({ "1062722": [], "3035": [] });
    expect(second.listings.films.find((f) => f.id === "1062722")?.showings).toEqual([]);
  });

  it("doesn't follow a matched film whose showings have all passed to a same-titled one", () => {
    const first = build(NOW, [film("Frankenstein", "2026-11-25", { tmdb_id: 1062722 })]);
    const second = build(LATER, [film("Frankenstein", "2026-11-28", { tmdb_id: 3035 })], first);
    expect(idsOf(second)).toEqual({ "1062722": [], "3035": [] });
  });

  it("gives a matched namesake of an ended unmatched film its own id", () => {
    const first = build(NOW, [film("Frankenstein", "2026-11-25")]);
    const ended = build(LATER, [], first);
    const second = build(
      new Date("2026-12-04T10:00:00+01:00"),
      [film("Frankenstein", "2026-12-05", { tmdb_id: 3035 })],
      ended,
    );
    expect(idsOf(second)).toEqual({ frankenstein: [], "3035": [] });
    expect(second.listings.films.find((f) => f.id === "frankenstein")?.showings).toEqual([]);
  });

  it("doesn't follow an unmatched film whose showings have all passed to a same-titled match", () => {
    const first = build(NOW, [film("Frankenstein", "2026-11-25")]);
    const second = build(LATER, [film("Frankenstein", "2026-11-28", { tmdb_id: 3035 })], first);
    expect(idsOf(second)).toEqual({ frankenstein: [], "3035": [] });
  });

  // "Mirall trencat", unmatched, missing from one run's sources.
  it.each([
    ["an unmatched", {}, "mirall-trencat"],
    ["a matched", { tmdb_id: 4321 }, "4321"],
  ])("gives %s film that comes back after a run without it its id", (_, extra, id) => {
    const first = build(NOW, [film("Mirall trencat", "2026-11-25", extra)]);
    const ended = build(LATER, [], first);
    const back = build(
      new Date("2026-11-28T10:00:00+01:00"),
      [film("Mirall trencat", "2026-11-29", extra)],
      ended,
    );
    expect(idsOf(back)).toEqual({ [id]: [] });
    expect(back.listings.films[0]?.showings).toHaveLength(1);
  });

  it("gives a film whose title slugs to an ended film's id that id", () => {
    const first = build(NOW, [film("Ca va", "2026-11-25")]);
    const second = build(LATER, [film("Ça va", "2026-11-28")], first);
    expect(idsOf(second)).toEqual({ "ca-va": [] });
    expect(Listings.safeParse(second.listings).error).toBeUndefined();
  });

  it("records each film's listed titles and last showing for the next run", () => {
    const built = build(NOW, [film("Cómo robar un banco", "2026-11-25", { tmdb_id: 1001 })]);
    expect(built.state).toEqual({
      last_showing: { "1001": madridIso("2026-11-25", "20:00") },
      listed_titles: { "1001": ["Cómo robar un banco"] },
    });
  });
});

describe("buildDocument audio", () => {
  it("leaves the audio of a showing with no dialogue unknown, whatever the film's language", () => {
    const built = build(NOW, [
      {
        title: "La oveja Shaun: Misión calabaza",
        tmdb_id: 1477104,
        original_lang: "en",
        showings: [
          {
            cinema: "Verdi",
            starts_at: madridIso("2026-11-25", "20:00"),
            version: "original",
            audio_lang: "none",
          },
        ],
      },
    ]);
    expect(built.listings.films[0]?.showings[0]?.audio).toBe("unknown");
  });

  it("hears the spoken language of a showing whose source named only that", () => {
    const built = build(NOW, [
      {
        title: "Alien",
        showings: [
          {
            cinema: "Verdi",
            starts_at: madridIso("2026-11-25", "20:00"),
            version: "dubbed",
            spoken: "es",
          },
        ],
      },
    ]);
    expect(built.listings.films[0]?.showings[0]?.audio).toBe("other");
  });
});

describe("filmId spelling", () => {
  it.each([
    ["Col·lecció", "colleccio"],
    ["Straße", "strasse"],
    ["Søren", "soren"],
  ])("slugs %j as %j", (title, slug) => {
    expect(filmId({ title })).toBe(slug);
  });
});
