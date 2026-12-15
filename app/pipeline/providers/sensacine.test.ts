import { describe, expect, it } from "vitest";
import { addDays } from "../../shared/madrid.ts";
import type { Fetcher } from "../http.ts";
import { loadRegistry } from "../registry.ts";
import {
  ADMIT_ONE_THEATRES,
  bookingUrl,
  fetchDates,
  parsePage,
  SENSACINE_IDS,
  sensacineProvider,
} from "./sensacine.ts";
import { context, recordingLogger, stubFetcher } from "./testFetcher.ts";

const MOOBY_TEMPLATE =
  "https://moobycinemas-balmes.admit-one.eu/?p=tickets&perfCode=188474&language=%s&theatre=%s";

const showtime = (startsAt: string, tags: string[] = [], urls: unknown[] = []) => ({
  startsAt,
  tags,
  data: { ticketing: urls.length ? [{ provider: "default", urls }] : [] },
});
const entry = (
  title: string,
  languages: string[],
  showtimes: Record<string, unknown[]>,
  type = "FEATURE_FILM",
) => ({
  movie: { title, languages, type },
  showtimes,
});
const showingsOf = (body: unknown) =>
  parsePage(body, "Verdi")?.flatMap(({ film }) => film.showings);

describe("parsePage", () => {
  it("keeps every version, labelled with the source's key", () => {
    const films = parsePage(
      {
        results: [
          entry("Film", ["ENGLISH"], {
            original: [showtime("2026-06-29T16:00:00")],
            original_st: [showtime("2026-06-29T18:00:00")],
            local: [showtime("2026-06-29T20:00:00")],
            dubbed: [],
          }),
        ],
      },
      "Verdi",
    );
    expect(
      films?.[0]?.film.showings.map(({ starts_at, labels }) => [starts_at, labels?.version]),
    ).toEqual([
      ["2026-06-29T16:00+02:00", "original"],
      ["2026-06-29T18:00+02:00", "original_st"],
      ["2026-06-29T20:00+02:00", "local"],
    ]);
  });

  it.each([
    [["Localization.Subtitle.Spanish"], "es"],
    [["Localization.Subtitle.Catalan"], "ca"],
    [["Localization.Subtitle.English"], "en"],
    [["Format.Projection.Digital"], undefined],
  ])("reads the subtitle language from tags %j", (tags, expected) => {
    const films = parsePage(
      { results: [entry("F", ["ENGLISH"], { original: [showtime("2026-06-29T16:00:00", tags)] })] },
      "Verdi",
    );
    expect(films?.[0]?.film.showings[0]?.subtitle_lang).toBe(expected);
  });

  it.each([
    [["Localization.Version.Original", "Format.Projection.Imax"], "imax"],
    [["Format.Projection.Digital"], undefined],
    [["Localization.Subtitle.Spanish"], undefined],
  ])("reads the premium format from tags %j", (tags, expected) => {
    const films = parsePage(
      { results: [entry("F", [], { original: [showtime("2026-06-29T16:00:00", tags)] })] },
      "Verdi",
    );
    expect(films?.[0]?.film.showings[0]?.premium_format).toBe(expected);
  });

  it("marks audio from the film's languages: English, another language, or unknown", () => {
    const audio = (languages: string[]) =>
      showingsOf({
        results: [entry("F", languages, { original: [showtime("2026-06-29T16:00:00")] })],
      })?.[0]?.audio_lang;
    expect([
      audio(["ENGLISH"]),
      audio(["SPANISH"]),
      audio(["ARABIC", "FRENCH"]),
      audio([]),
    ]).toEqual(["en", "other", "other", undefined]);
  });

  // "Tokyo Godfathers" is listed in ENGLISH, JAPANESE and SPANISH: TMDb says it's Japanese.
  it.each([[["ENGLISH", "JAPANESE", "SPANISH"]], [["ENGLISH", "FRENCH"]]])(
    "leaves the audio of an original listed in %j to the film's language",
    (languages) => {
      const showings = showingsOf({
        results: [entry("F", languages, { original: [showtime("2026-06-29T16:00:00")] })],
      });
      expect(showings?.[0]).toMatchObject({ version: "original" });
      expect(showings?.[0]?.audio_lang).toBeUndefined();
    },
  );

  // At the Mooby cinemas: Mooby's own feed lists the same showings as VOSE.
  it.each<[string[], string | undefined]>([
    [["ENGLISH"], "en"],
    [["HINDI"], "other"],
    [["ENGLISH", "KOREAN"], undefined],
  ])(
    "reads a local showtime tagged as the original for a film in %j as the original",
    (languages, audio) => {
      const tags = ["Localization.Language.Spanish", "Localization.Version.Original"];
      const showings = parsePage(
        { results: [entry("F", languages, { local: [showtime("2026-06-29T20:20:00", tags)] })] },
        "Glòries",
      )?.flatMap(({ film }) => film.showings);
      expect(
        showings?.map(({ version, audio_lang, spoken }) => ({ version, audio_lang, spoken })),
      ).toEqual([{ version: "original", audio_lang: audio, spoken: undefined }]);
    },
  );

  it("reads a Spanish film's local showtime tagged as the original as the original, no language left to settle", () => {
    const tags = ["Localization.Language.Spanish", "Localization.Version.Original"];
    const showings = showingsOf({
      results: [entry("Hermanas", ["SPANISH"], { local: [showtime("2026-06-29T20:00:00", tags)] })],
    });
    expect(showings?.[0]).toMatchObject({ version: "original", audio_lang: "other" });
    expect(showings?.[0]?.spoken).toBeUndefined();
  });

  it("reads each version key, keeping an unreadable one unversioned", () => {
    const showings = showingsOf({
      results: [
        entry("Dune", ["ENGLISH"], {
          original: [showtime("2026-06-29T16:00:00")],
          local: [showtime("2026-06-29T18:00:00")],
          multiple: [showtime("2026-06-29T20:00:00")],
        }),
      ],
    });
    expect(showings?.map(({ version, audio_lang }) => [version, audio_lang])).toEqual([
      ["original", "en"],
      ["dubbed", "other"],
      [undefined, undefined],
    ]);
  });

  // "Hechizo" at Arenas is tagged this way; Cinesa files Spanish films under `dubbed`, untagged.
  it.each<[string, string[], string[], string]>([
    ["local", ["SPANISH"], [], "es"],
    ["dubbed", ["SPANISH"], [], "es"],
    ["dubbed", ["CATALAN"], [], "ca"],
    ["dubbed", ["SPANISH"], ["Localization.Language.Catalan"], "ca"],
    ["local", ["SPANISH"], ["Localization.Language.Spanish"], "es"],
    ["dubbed", ["CATALAN", "SPANISH"], ["Localization.Language.Spanish"], "es"],
  ])(
    "names the language heard for a %s showtime of a film in %j tagged %j",
    (key, languages, tags, spoken) => {
      const showings = showingsOf({
        results: [
          entry("El director", languages, { [key]: [showtime("2026-06-29T18:00:00", tags)] }),
        ],
      });
      expect(showings?.[0]?.spoken).toBe(spoken);
      expect(showings?.[0]).not.toHaveProperty("spoken_either");
    },
  );

  // "Sucia: ¿Por qué no hiciste nada?" at Maldà, untagged.
  it("names both languages for a film in Catalan and Spanish that doesn't say which is heard", () => {
    const showings = showingsOf({
      results: [
        entry("Sucia", ["CATALAN", "SPANISH"], { dubbed: [showtime("2026-06-29T18:00:00")] }),
      ],
    });
    expect(showings?.[0]).toMatchObject({ version: "dubbed", spoken_either: ["ca", "es"] });
    expect(showings?.[0]).not.toHaveProperty("spoken");
  });

  it("names no language heard where the version is certain", () => {
    const showings = showingsOf({
      results: [
        entry("El director", ["SPANISH"], { original_st: [showtime("2026-06-29T16:00:00")] }),
        entry("Dune", ["ENGLISH"], { dubbed: [showtime("2026-06-29T18:00:00")] }),
      ],
    });
    expect(showings?.map(({ spoken }) => spoken)).toEqual([undefined, undefined]);
  });

  it("leaves out a special event, keeping the feature films", async () => {
    const page = {
      results: [
        entry(
          "Royal Ballet: El cascanueces",
          [],
          { original: [showtime("2026-03-28T19:15:00")] },
          "SPECIAL_EVENT",
        ),
        entry("Dune", ["ENGLISH"], { original: [showtime("2026-03-28T20:00:00")] }),
      ],
    };
    const { fetcher } = stubFetcher({
      "https://www.sensacine.com/_/showtimes/theater-E0608/d-2026-03-28/": JSON.stringify(page),
    });
    const { films } = await sensacineProvider({ ids: { Verdi: "E0608" }, daysAhead: 1 }).fetch(
      context(fetcher),
    );
    expect(films.map(({ title }) => title)).toEqual(["Dune"]);
  });

  it("keeps the movie type as the item's kind", () => {
    const listed = parsePage(
      { results: [entry("F", [], { original: [showtime("2026-06-29T16:00:00")] })] },
      "Verdi",
    );
    expect(listed?.[0]?.kinds).toEqual(["FEATURE_FILM"]);
  });

  it("is undefined for a body that is not a page, and skips entries without a title", () => {
    expect(parsePage("nope", "Verdi")).toBeUndefined();
    expect(
      parsePage(
        { results: [entry(" ", [], { original: [showtime("2026-06-29T16:00:00")] })] },
        "Verdi",
      ),
    ).toEqual([]);
  });
});

describe("bookingUrl", () => {
  const entries = (...list: [string, string][]) =>
    list.map(([provider, url]) => ({ provider, urls: [url] }));

  it("prefers the default provider, else the first relay, else nothing", () => {
    expect(
      bookingUrl(entries(["relay", "https://r.test/x"], ["default", "https://d.test/y"])),
    ).toBe("https://d.test/y");
    expect(bookingUrl(entries(["relay", "https://r.test/x"]))).toBe("https://r.test/x");
    expect(bookingUrl([])).toBeUndefined();
  });

  it("fills an Admit One template in English for the cinema's theatre", () => {
    expect(bookingUrl(entries(["default", MOOBY_TEMPLATE]), "BAL-BALMES")).toBe(
      "https://moobycinemas-balmes.admit-one.eu/?p=tickets&perfCode=188474&language=ENG&theatre=BAL-BALMES",
    );
  });

  it("skips a template it can't fill and falls back to the relay", () => {
    const both = entries(["relay", "https://r.test/x"], ["default", MOOBY_TEMPLATE]);
    expect(bookingUrl(both)).toBe("https://r.test/x");
    expect(bookingUrl(both.slice(1))).toBeUndefined();
  });
});

describe("fetchDates", () => {
  it("starts on the cinema day, which runs to 06:00 Madrid", () => {
    expect(fetchDates(new Date("2026-07-14T22:30:00Z"), 2)).toEqual(["2026-07-14", "2026-07-15"]);
    expect(fetchDates(new Date("2026-07-15T04:00:00Z"), 2)).toEqual(["2026-07-15", "2026-07-16"]);
  });

  it("starts on the UTC day away from midnight", () => {
    expect(fetchDates(new Date("2026-07-14T12:00:00Z"), 2)).toEqual(["2026-07-14", "2026-07-15"]);
  });
});

describe("the theatre tables", () => {
  const registry = loadRegistry();

  it("keep the Admit One cinemas among the SensaCine cinemas, all in the registry", () => {
    for (const key of Object.keys(ADMIT_ONE_THEATRES)) {
      expect(SENSACINE_IDS).toHaveProperty(key);
      expect(registry.has(key)).toBe(true);
    }
  });

  it("leave out Méliès, which SensaCine doesn't list", () => {
    expect(SENSACINE_IDS).not.toHaveProperty("Méliès");
  });
});

describe("sensacineProvider", () => {
  const url = (id: string, date: string) =>
    `https://www.sensacine.com/_/showtimes/theater-${id}/d-${date}/`;
  const english = JSON.stringify({
    results: [entry("Film", ["ENGLISH"], { original: [showtime("2026-03-28T16:00:00")] })],
  });
  const ids = { Verdi: "E1", Missing: "E2" };

  it("warns of a key the registry lacks, asks for the rest, and reports nothing when all answer", async () => {
    const { fetcher, requests } = stubFetcher({ [url("E1", "2026-03-28")]: english });
    const { log, events } = recordingLogger();
    const { films } = await sensacineProvider({ ids, daysAhead: 1 }).fetch(
      context(fetcher, { log }),
    );
    expect(films).toHaveLength(1);
    expect(requests).toEqual([{ url: url("E1", "2026-03-28"), timeoutMs: 15_000 }]);
    expect(events.map(({ event }) => event)).toEqual(["sensacine_keys_not_in_registry"]);
  });

  it("keeps the rest and reports the pages it lost", async () => {
    const onDay = (date: string): string =>
      JSON.stringify({
        results: [entry("Film", ["ENGLISH"], { original: [showtime(`${date}T16:00:00`)] })],
      });
    const { fetcher } = stubFetcher({
      [url("E1", "2026-03-28")]: onDay("2026-03-28"),
      [url("E1", "2026-03-29")]: onDay("2026-03-29"),
      [url("E1", "2026-03-30")]: onDay("2026-03-30"),
      [url("E1", "2026-03-31")]: { status: 500 },
    });
    const { log, events } = recordingLogger();
    const { films } = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 4 }).fetch(
      context(fetcher, { log }),
    );
    expect(films.flatMap(({ showings }) => showings.map(({ starts_at }) => starts_at))).toEqual([
      "2026-03-28T16:00+01:00",
      "2026-03-29T16:00+02:00",
      "2026-03-30T16:00+02:00",
    ]);
    expect(events.find(({ event }) => event === "provider_partial_failure")?.fields).toEqual({
      provider: "sensacine",
      kind: "pages",
      failed_count: 1,
      total_count: 4,
    });
  });

  it("reports each cinema it answered for and its last listed day, unread showings included", async () => {
    const empty = JSON.stringify({ results: [] });
    const { fetcher } = stubFetcher({
      [url("E1", "2026-03-28")]: english,
      [url("E1", "2026-03-29")]: JSON.stringify({
        results: [entry("Film", ["ENGLISH"], { multiple: [showtime("2026-03-29T16:00:00")] })],
      }),
      [url("E1", "2026-03-30")]: empty,
      [url("E2", "2026-03-28")]: empty,
      [url("E2", "2026-03-29")]: empty,
      [url("E2", "2026-03-30")]: empty,
    });
    const { log, events } = recordingLogger();
    const result = await sensacineProvider({
      ids: { Verdi: "E1", Balmes: "E2" },
      daysAhead: 3,
    }).fetch(context(fetcher, { log }));
    expect(result.cinemas).toEqual({ Verdi: { published_through: "2026-03-29" }, Balmes: {} });
    expect(result.films.flatMap(({ showings }) => showings.map((s) => s.starts_at))).toEqual([
      "2026-03-28T16:00+01:00",
    ]);
    expect(events.find(({ event }) => event === "version_unknown")?.fields).toEqual({
      provider: "sensacine",
      showing_count: 1,
      labels: { '{"version":"multiple","audio":"ENGLISH"}': 1 },
    });
  });

  it("keeps asking past a lost page, which says nothing about the listings running out", async () => {
    const empty = JSON.stringify({ results: [] });
    const { fetcher, requests } = stubFetcher({
      [url("E1", "2026-03-28")]: empty,
      [url("E1", "2026-03-29")]: { status: 500 },
      [url("E1", "2026-03-30")]: empty,
      [url("E1", "2026-03-31")]: english,
      [url("E1", "2026-04-01")]: empty,
      [url("E1", "2026-04-02")]: empty,
    });
    await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 21 }).fetch(context(fetcher));
    expect(requests.map((r) => /d-([\d-]+)/.exec(r.url)?.[1])).toEqual([
      "2026-03-28",
      "2026-03-29",
      "2026-03-30",
      "2026-03-31",
      "2026-04-01",
      "2026-04-02",
    ]);
  });

  it("reports a cinema published only through the day before a lost page", async () => {
    const at = (date: string) =>
      JSON.stringify({
        results: [entry("Film", ["ENGLISH"], { original: [showtime(`${date}T20:00:00`)] })],
      });
    const { fetcher } = stubFetcher({
      [url("E1", "2026-03-28")]: at("2026-03-28"),
      [url("E1", "2026-03-29")]: { status: 500 },
      [url("E1", "2026-03-30")]: at("2026-03-30"),
      [url("E1", "2026-03-31")]: at("2026-03-31"),
    });
    const result = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 4 }).fetch(
      context(fetcher),
    );
    expect(result.cinemas).toEqual({
      Verdi: { published_through: "2026-03-28", lost_from: "2026-03-29" },
    });
    expect(result.films.flatMap(({ showings }) => showings)).toHaveLength(3);
  });

  describe("pages", () => {
    const at = (title: string, totalPages?: number) =>
      JSON.stringify({
        results: [entry(title, ["ENGLISH"], { original: [showtime("2026-03-28T20:00:00")] })],
        ...(totalPages !== undefined && {
          pagination: { page: 1, totalPages, itemsPerPage: 10, totalItems: 10 * totalPages },
        }),
      });
    const titles = (films: readonly { title: string }[]) => films.map(({ title }) => title);

    it("reads every page a theatre-day says it has", async () => {
      const { fetcher, requests } = stubFetcher({
        [url("E1", "2026-03-28")]: at("One", 3),
        [`${url("E1", "2026-03-28")}p-2/`]: at("Two", 3),
        [`${url("E1", "2026-03-28")}p-3/`]: at("Three", 3),
      });
      const { log, events } = recordingLogger();
      const { films } = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 1 }).fetch(
        context(fetcher, { log }),
      );
      expect(titles(films)).toEqual(["One", "Two", "Three"]);
      expect(requests).toHaveLength(3);
      expect(events).toEqual([]);
    });

    it("asks for no more than its cap", async () => {
      const pages = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [
          `${url("E1", "2026-03-28")}${i === 0 ? "" : `p-${String(i + 1)}/`}`,
          at(`Film ${String(i + 1)}`, 1000),
        ]),
      );
      const { fetcher, requests } = stubFetcher(pages);
      const { films } = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 1 }).fetch(
        context(fetcher),
      );
      expect(requests).toHaveLength(10);
      expect(films).toHaveLength(10);
      const narrowed = stubFetcher(pages);
      await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 1, pagesPerDay: 1 }).fetch(
        context(narrowed.fetcher),
      );
      expect(narrowed.requests).toHaveLength(1);
    });

    it("keeps a day's read pages past a lost one, and reports the day lost", async () => {
      const { fetcher } = stubFetcher({
        [url("E1", "2026-03-28")]: at("One", 2),
        [`${url("E1", "2026-03-28")}p-2/`]: { status: 500 },
        [url("E1", "2026-03-29")]: at("Next"),
        [url("E1", "2026-03-30")]: at("Last"),
      });
      const { log, events } = recordingLogger();
      const result = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 3 }).fetch(
        context(fetcher, { log }),
      );
      expect(titles(result.films)).toEqual(["One", "Next", "Last"]);
      expect(result.cinemas).toEqual({ Verdi: { lost_from: "2026-03-28" } });
      expect(events.find(({ event }) => event === "sensacine_page_failed")?.fields).toMatchObject({
        date: "2026-03-28",
        error: `HttpError: HTTP 500 from ${url("E1", "2026-03-28")}p-2/`,
      });
      expect(events.find(({ event }) => event === "provider_partial_failure")?.fields).toEqual({
        provider: "sensacine",
        kind: "pages",
        failed_count: 1,
        total_count: 4,
      });
    });
  });

  it("winding down, stops asking and reports a cinema only through the day before the first unread", async () => {
    const at = (date: string) =>
      JSON.stringify({
        results: [entry("Film", ["ENGLISH"], { original: [showtime(`${date}T20:00:00`)] })],
      });
    const windDown = new AbortController();
    const stub = stubFetcher({
      [url("E1", "2026-03-28")]: at("2026-03-28"),
      [url("E1", "2026-03-29")]: at("2026-03-29"),
      [url("E1", "2026-03-30")]: at("2026-03-30"),
    });
    const fetcher: Fetcher = {
      get: (target, options) => {
        if (target.includes("d-2026-03-29")) windDown.abort();
        return stub.fetcher.get(target, options);
      },
    };
    const { log, events } = recordingLogger();
    const result = await sensacineProvider({ ids: { Verdi: "E1" }, daysAhead: 3 }).fetch(
      context(fetcher, { log, windDown: windDown.signal }),
    );
    expect(stub.requests).toHaveLength(2);
    expect(result.films.flatMap(({ showings }) => showings)).toHaveLength(2);
    expect(result.cinemas).toEqual({
      Verdi: { published_through: "2026-03-29", lost_from: "2026-03-30" },
    });
    expect(events.find(({ event }) => event === "sensacine_wound_down")?.fields).toEqual({
      provider: "sensacine",
      cinemas: ["Verdi"],
    });
  });
});

describe("sensacineProvider's window", () => {
  // `context`'s now is 2026-03-28 10:00 Madrid: the 21 days run to 2026-04-17.
  const TODAY = "2026-03-28";
  const LAST_DAY = addDays(TODAY, 20);
  const pageUrl = (date: string) =>
    `https://www.sensacine.com/_/showtimes/theater-E0608/d-${date}/`;
  const page = (date: string) =>
    JSON.stringify({
      results: [
        {
          movie: { title: "Alien", languages: ["ENGLISH"] },
          showtimes: { original: [{ startsAt: `${date}T20:00:00`, tags: [] }] },
        },
      ],
    });
  const fetchWith = async (listedDays: number) => {
    const pages: Record<string, string> = {};
    for (let i = -1; i < 30; i++) {
      const date = addDays(TODAY, i);
      pages[pageUrl(date)] =
        i >= 0 && i < listedDays ? page(date) : JSON.stringify({ results: [] });
    }
    const { fetcher, requests } = stubFetcher(pages);
    const { films } = await sensacineProvider({ ids: { Verdi: "E0608" } }).fetch(context(fetcher));
    const asked = requests.map(({ url }) => /\/d-(\d{4}-\d{2}-\d{2})\//.exec(url)?.[1] ?? url);
    return { films, asked };
  };

  it("asks for today through the 20th day after it, and lists the last of them", async () => {
    const { films, asked } = await fetchWith(30);
    expect(asked.every((date) => date >= TODAY && date <= LAST_DAY)).toBe(true);
    expect(asked).toContain(LAST_DAY);
    const days = films.flatMap((film) => film.showings.map((s) => s.starts_at.slice(0, 10)));
    expect(days).toContain(LAST_DAY);
  });

  it("stops asking once the cinema's listings run out", async () => {
    const { asked } = await fetchWith(3);
    expect(asked.length).toBeLessThan(21);
  });
});
