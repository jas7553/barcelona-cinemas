import { describe, expect, it } from "vitest";
import { HttpError, PartialFetchError } from "../errors.ts";
import type { ScrapedFilm } from "../types.ts";
import {
  context,
  fakeModel,
  recordingLogger,
  stubFetcher,
  TIMEOUT,
  type Page,
} from "./testFetcher.ts";
import { extractFilmMeta, parseSessions, salaMapFromFilms, slots, verdiProvider } from "./verdi.ts";

const SEATS = "https://verdibcn.admit-one.eu/seats";
const FILM_BASE = "https://barcelona.cines-verdi.com";

const ldJson = (sameAs: unknown = "https://www.imdb.com/title/tt12345678", name = "Obsession") =>
  `<script type="application/ld+json">${JSON.stringify({
    "@graph": [
      { "@type": "MovieTheater", name: "Cinemes Verdi" },
      { "@type": "Movie", name, sameAs },
    ],
  })}</script>`;

const button = (id: number, day: number, time: string, label = "V.O. SUB. CASTELLÀ") =>
  `<a href="${SEATS}/${id}/" x-show="!isPast(&#039;202606${String(day).padStart(2, "0")}${time.replace(":", "")}00&#039;)" x-cloak><time>${time}</time><small>${label}</small></a>`;

describe("extractFilmMeta", () => {
  it("reads the title and IMDb id", () => {
    expect(extractFilmMeta(ldJson())).toEqual({ title: "Obsession", imdbId: "tt12345678" });
  });

  it("reads sameAs as a list of URLs", () => {
    expect(
      extractFilmMeta(ldJson(["https://x.test/", "https://www.imdb.com/title/tt99/"]))?.imdbId,
    ).toBe("tt99");
  });

  it("has no IMDb id when sameAs is another kind of value", () => {
    expect(extractFilmMeta(ldJson(7))).toEqual({ title: "Obsession", imdbId: undefined });
  });

  it("is undefined without JSON-LD, with an array root, or with invalid JSON", () => {
    expect(extractFilmMeta("<html></html>")).toBeUndefined();
    expect(
      extractFilmMeta('<script type="application/ld+json">[{"@type":"Movie","name":"X"}]</script>'),
    ).toBeUndefined();
    expect(extractFilmMeta('<script type="application/ld+json">{oops</script>')).toBeUndefined();
  });
});

describe("parseSessions", () => {
  it("reads every session, dubbed ones too, with the button's own label", () => {
    expect(
      parseSessions(button(100001, 28, "18:30") + button(100003, 28, "16:00", " CASTELLÀ ")),
    ).toEqual([
      {
        date: "2026-06-28",
        time: "18:30",
        id: "100001",
        bookingUrl: `${SEATS}/100001/`,
        label: "V.O. SUB. CASTELLÀ",
      },
      {
        date: "2026-06-28",
        time: "16:00",
        id: "100003",
        bookingUrl: `${SEATS}/100003/`,
        label: "CASTELLÀ",
      },
    ]);
  });
});

describe("slots", () => {
  it("groups session ids by time, latest date first", () => {
    const sessions = parseSessions(
      button(1, 26, "20:00") +
        button(2, 28, "20:00") +
        button(3, 27, "20:00") +
        button(4, 26, "18:00"),
    );
    expect(slots({ title: "T", imdbId: undefined, sessions })).toEqual([["2", "3", "1"], ["4"]]);
  });
});

describe("salaMapFromFilms", () => {
  const film = (showings: { cinema: string; booking_url?: string }[]): ScrapedFilm => ({
    title: "T",
    showings: showings.map((s) => ({
      starts_at: "2026-07-28T20:00+02:00",
      version: "original",
      ...s,
    })),
  });

  it("reads session ids from Verdi and Verdi Park booking URLs", () => {
    expect(
      salaMapFromFilms([
        film([
          { cinema: "Verdi", booking_url: `${SEATS}/500001/` },
          { cinema: "VP", booking_url: `${SEATS}/500002/` },
        ]),
      ]),
    ).toEqual(
      new Map([
        ["500001", "Verdi"],
        ["500002", "VP"],
      ]),
    );
  });

  it("ignores other cinemas, foreign URLs and showings without one", () => {
    expect(
      salaMapFromFilms([
        film([
          { cinema: "Renoir", booking_url: `${SEATS}/600001/` },
          { cinema: "Verdi", booking_url: "https://example.com/seats/600002/" },
          { cinema: "Verdi" },
        ]),
      ]).size,
    ).toBe(0);
  });

  it("is empty on a cold start", () => {
    expect(salaMapFromFilms([]).size).toBe(0);
  });
});

describe("verdiProvider", () => {
  const cartellera = (...slugs: string[]) =>
    slugs.map((s) => `<a href="${s}" class="group"></a>`).join("");
  const SEAT_VERDI = "<p>Cines Verdi Barcelona | Sala 3</p>";

  const pages = (extra: Record<string, Page> = {}) => ({
    [`${FILM_BASE}/cartellera`]: cartellera("/obsession"),
    [`${FILM_BASE}/obsession`]:
      ldJson() + button(100001, 28, "18:30") + button(100002, 28, "20:30"),
    ...extra,
  });

  it("in shadow, places the model's sessions at the salas and compares them with the parser's", async () => {
    const { fetcher, requests } = stubFetcher(
      pages({ [`${SEATS}/100001/`]: SEAT_VERDI, [`${SEATS}/100002/`]: SEAT_VERDI }),
    );
    const model = fakeModel({
      title: "Obsession",
      groups: [
        { cinema: "", date: "20260628183000", times: ["18:30 L0 V.O. SUB. CASTELLÀ"] },
        { cinema: "", date: "20260628203000", times: ["20:30 L1 V.O. SUB. CASTELLÀ"] },
      ],
    });
    const { log, events } = recordingLogger();
    const result = await verdiProvider({ converse: model }).fetch(context(fetcher, { log }));
    expect(result.films[0]?.showings).toHaveLength(2);
    expect(Object.keys(result.readings ?? {})).toHaveLength(1);
    expect(events.find(({ event }) => event === "reader_summary")?.fields).toMatchObject({
      read: 1,
      differences: 0,
    });
    // Every session's sala was known from the parser's lookups.
    expect(requests.filter(({ url }) => url.startsWith(SEATS))).toHaveLength(2);
  });

  it("looks up the sala with the 3 s timeout, one request per time slot", async () => {
    const { fetcher, requests } = stubFetcher(
      pages({ [`${SEATS}/100001/`]: SEAT_VERDI, [`${SEATS}/100002/`]: SEAT_VERDI }),
    );
    const { films } = await verdiProvider().fetch(context(fetcher));
    expect(films[0]?.showings.map(({ cinema }) => cinema)).toEqual(["Verdi", "Verdi"]);
    expect(
      requests.filter(({ url }) => url.startsWith(SEATS)).map(({ timeoutMs }) => timeoutMs),
    ).toEqual([3000, 3000]);
  });

  it("keeps the raw label and resolves Verdi Park from a letter sala", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${SEATS}/100001/`]: "Cines Verdi Barcelona | Sala D V.Park",
        [`${SEATS}/100002/`]: "Sala D V.Park",
      }),
    );
    const { films } = await verdiProvider().fetch(context(fetcher));
    expect(films[0]?.showings[0]).toMatchObject({
      cinema: "VP",
      subtitle_lang: "es",
      booking_url: `${SEATS}/100001/`,
      labels: { version: "V.O. SUB. CASTELLÀ" },
    });
  });

  it("lists every language, naming the language heard and no subtitles for a Spanish label", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]:
          ldJson() + button(100001, 28, "18:30") + button(100009, 28, "16:00", "CASTELLÀ"),
        [`${SEATS}/100001/`]: SEAT_VERDI,
        [`${SEATS}/100009/`]: SEAT_VERDI,
      }),
    );
    const { films } = await verdiProvider().fetch(context(fetcher));
    expect(
      films[0]?.showings.map(({ version, audio_lang, spoken, subtitle_lang }) => ({
        version,
        audio_lang,
        spoken,
        subtitle_lang,
      })),
    ).toEqual([
      { version: "original", audio_lang: undefined, spoken: undefined, subtitle_lang: "es" },
      { version: "original", audio_lang: "other", spoken: "es", subtitle_lang: undefined },
    ]);
  });

  it("reads the Spanish spelling and no-dialogue labels, and leaves opera out", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]:
          ldJson() +
          button(100001, 28, "16:00", "CATALÁN") +
          button(100002, 28, "17:00", "Castellano") +
          button(100003, 28, "18:00", "SENSE DIÀLEGS") +
          button(100004, 28, "19:00", "OPERA"),
        ...Object.fromEntries([1, 2, 3, 4].map((n) => [`${SEATS}/10000${n}/`, SEAT_VERDI])),
      }),
    );
    const { log, events } = recordingLogger();
    const { films } = await verdiProvider().fetch(context(fetcher, { log }));
    expect(
      films[0]?.showings.map(({ version, audio_lang, spoken }) => ({
        version,
        audio_lang,
        spoken,
      })),
    ).toEqual([
      { version: "original", audio_lang: "other", spoken: "ca" },
      { version: "original", audio_lang: "other", spoken: "es" },
      { version: "original", audio_lang: "none", spoken: undefined },
    ]);
    expect(events.map(({ event }) => event)).not.toContain("version_unknown");
  });

  it("drops a film whose sessions are all opera, and says so", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]: ldJson() + button(100001, 28, "18:30", "OPERA"),
        [`${SEATS}/100001/`]: SEAT_VERDI,
      }),
    );
    const { log, events } = recordingLogger();
    const { films } = await verdiProvider().fetch(context(fetcher, { log }));
    expect(films).toEqual([]);
    expect(events.map(({ event }) => event)).toContain("events_excluded");
  });

  it("leaves out a session whose label it can't read, but counts it as listed", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]:
          ldJson() + button(100001, 28, "18:30") + button(100009, 29, "16:00", "3D"),
        [`${SEATS}/100001/`]: SEAT_VERDI,
        [`${SEATS}/100009/`]: "Sala D V.Park",
      }),
    );
    const result = await verdiProvider().fetch(
      context(fetcher, { now: new Date("2026-06-28T10:00:00+02:00") }),
    );
    expect(result.films[0]?.showings.map(({ booking_url }) => booking_url)).toEqual([
      `${SEATS}/100001/`,
    ]);
    expect(result.cinemas).toEqual({
      Verdi: { published_through: "2026-06-28" },
      VP: { published_through: "2026-06-29" },
    });
  });

  it("leaves out sessions with no sala, whether the page errors or names none", async () => {
    const { fetcher } = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]:
          ldJson() +
          button(1, 28, "14:00") +
          button(2, 28, "16:00") +
          button(3, 28, "18:00") +
          button(4, 28, "20:00") +
          button(5, 28, "22:00"),
        [`${SEATS}/1/`]: SEAT_VERDI,
        [`${SEATS}/2/`]: SEAT_VERDI,
        [`${SEATS}/3/`]: SEAT_VERDI,
        [`${SEATS}/4/`]: SEAT_VERDI,
        [`${SEATS}/5/`]: "<p>session expired</p>",
      }),
    );
    const { log, events } = recordingLogger();
    const { films } = await verdiProvider().fetch(context(fetcher, { log }));
    expect(films[0]?.showings).toHaveLength(4);
    expect(events.find(({ event }) => event === "provider_partial_failure")?.fields).toMatchObject({
      kind: "showtimes without a sala",
      failed_count: 1,
      total_count: 5,
    });
  });

  it("repeats only the failed lookups when the same provider fetches again", async () => {
    const stub = stubFetcher(
      pages({
        [`${FILM_BASE}/obsession`]:
          ldJson() +
          button(1, 28, "14:00") +
          button(2, 28, "16:00") +
          button(3, 28, "18:00") +
          button(4, 28, "20:00") +
          button(5, 28, "22:00"),
        [`${SEATS}/1/`]: SEAT_VERDI,
        [`${SEATS}/2/`]: SEAT_VERDI,
        [`${SEATS}/3/`]: SEAT_VERDI,
        [`${SEATS}/4/`]: SEAT_VERDI,
        [`${SEATS}/5/`]: TIMEOUT,
      }),
    );
    const provider = verdiProvider();
    await provider.fetch(context(stub.fetcher));
    stub.requests.length = 0;
    await provider.fetch(context(stub.fetcher));
    expect(stub.requests.map(({ url }) => url).filter((url) => url.startsWith(SEATS))).toEqual([
      `${SEATS}/5/`,
    ]);
  });

  it("takes a session's sala from the previous films and looks up only the rest", async () => {
    const { fetcher, requests } = stubFetcher(pages({ [`${SEATS}/100002/`]: SEAT_VERDI }));
    const previousFilms: ScrapedFilm[] = [
      {
        title: "T",
        showings: [
          {
            cinema: "VP",
            starts_at: "2026-06-27T18:30+02:00",
            version: "original",
            booking_url: `${SEATS}/100001/`,
          },
        ],
      },
    ];
    const { films } = await verdiProvider().fetch(context(fetcher, { previousFilms }));
    expect(films[0]?.showings.map(({ cinema }) => cinema)).toEqual(["VP", "Verdi"]);
    expect(requests.map(({ url }) => url).filter((url) => url.startsWith(SEATS))).toEqual([
      `${SEATS}/100002/`,
    ]);
  });

  it("fails when the cartellera does", async () => {
    const { fetcher } = stubFetcher({ [`${FILM_BASE}/cartellera`]: { status: 503 } });
    await expect(verdiProvider().fetch(context(fetcher))).rejects.toBeInstanceOf(HttpError);
  });

  it("fails when every film page does, the share lost being past the limit", async () => {
    const { fetcher } = stubFetcher({
      [`${FILM_BASE}/cartellera`]: cartellera("/obsession"),
      [`${FILM_BASE}/obsession`]: TIMEOUT,
    });
    await expect(verdiProvider().fetch(context(fetcher))).rejects.toBeInstanceOf(PartialFetchError);
  });

  it("keeps the cartellera as the entry page for diagnostics", async () => {
    const { fetcher } = stubFetcher({ [`${FILM_BASE}/cartellera`]: "" });
    const result = await verdiProvider().fetch(context(fetcher));
    expect(result).toMatchObject({
      films: [],
      entry: { url: `${FILM_BASE}/cartellera`, status: 200 },
    });
  });

  describe("published through", () => {
    const now = new Date("2026-06-28T10:00:00+02:00");
    // Four film pages, so one lost stays under the share that fails the fetch.
    const films = (other: Page) => ({
      [`${FILM_BASE}/cartellera`]: cartellera("/obsession", "/other", "/alpha", "/beta"),
      [`${FILM_BASE}/alpha`]: ldJson(undefined, "Alpha"),
      [`${FILM_BASE}/beta`]: ldJson(undefined, "Beta"),
      [`${FILM_BASE}/obsession`]:
        ldJson() + button(1, 28, "18:30") + button(2, 29, "18:30") + button(3, 30, "18:30"),
      [`${FILM_BASE}/other`]: other,
      [`${SEATS}/3/`]: SEAT_VERDI,
    });

    it("is nothing at either cinema when a film page is lost, which could list any day", async () => {
      const { fetcher } = stubFetcher(films({ status: 500 }));
      const result = await verdiProvider().fetch(context(fetcher, { now }));
      expect(result.films[0]?.showings).toHaveLength(3);
      expect(result.cinemas).toEqual({
        Verdi: { lost_from: "2026-06-28" },
        VP: { lost_from: "2026-06-28" },
      });
    });

    it("stops both cinemas the day before a session yet to start whose sala is unknown", async () => {
      const { fetcher } = stubFetcher(films(ldJson(undefined, "Other") + button(9, 30, "16:00")));
      const result = await verdiProvider().fetch(context(fetcher, { now }));
      expect(result.cinemas).toEqual({
        Verdi: { published_through: "2026-06-29", lost_from: "2026-06-30" },
        VP: { lost_from: "2026-06-30" },
      });
    });

    it("isn't cut by a started session Admit One no longer names a sala for", async () => {
      const { fetcher } = stubFetcher(films(ldJson(undefined, "Other") + button(9, 28, "09:00")));
      const result = await verdiProvider().fetch(context(fetcher, { now }));
      expect(result.cinemas).toEqual({
        Verdi: { published_through: "2026-06-30" },
        VP: {},
      });
    });
  });
});
