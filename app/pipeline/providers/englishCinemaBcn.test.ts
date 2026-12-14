import { describe, expect, it } from "vitest";
import { NotConfiguredError } from "../errors.ts";
import { readingKey, ReaderFailedError } from "../reader/daily.ts";
import type { Converse } from "../reader/reader.ts";
import { loadRegistry, buildCinemaAliasLookup, normalizeAlias } from "../registry.ts";
import { englishCinemaBcnProvider } from "./englishCinemaBcn.ts";
import { context, fakeModel, recordingLogger, stubFetcher } from "./testFetcher.ts";

const FEED = "https://listings.example.test/films";
const FILM = "https://listings.example.test/m/alien";
const CARD = '<a class="film-card" data-title="Alien" href="/m/alien"></a>';
const chip = (label: string, tags = ""): string =>
  `<a class="showtime-chip" data-showtime-label="${label}">${label.split(" ").at(-1) ?? ""}${tags}</a>`;
const tag = (text: string): string => `<span class="showtime-tag">${text}</span>`;
const block = (name: string, chips: string): string =>
  `<div class="cinema-block"><h3 class="cinema-block-name"> ${name} </h3>${chips}</div>`;
/** The model's call for a page: each group as `[cinema, date, times]`. */
const reply = (...groups: [string, string, string[]][]) =>
  fakeModel({
    title: "Alien (2026)",
    groups: groups.map(([cinema, date, times]) => ({ cinema, date, times })),
  });

describe("englishCinemaBcnProvider", () => {
  const fetchFilm = async (page: string, converse: Converse, log = recordingLogger().log) => {
    const { fetcher } = stubFetcher({ [FEED]: CARD, [FILM]: `<h1>Alien (2026)</h1>${page}` });
    return englishCinemaBcnProvider({ feedUrl: FEED, converse }).fetch(context(fetcher, { log }));
  };

  it.each([
    [tag("IMAX"), "18:05 IMAX", "imax"],
    ["", "18:05", undefined],
    [tag("VOSE"), "18:05 VOSE", undefined],
    [tag("VOSE") + tag("IMAX"), "18:05 VOSE IMAX", "imax"],
  ])("reads the premium format of %s", async (tags, time, expected) => {
    const { films } = await fetchFilm(
      block("Verdi", chip("Sun 29 Mar 18:05", tags)),
      reply(["Verdi", "Sun 29 Mar", [time]]),
    );
    expect(films[0]?.showings[0]?.premium_format).toBe(expected);
  });

  it("publishes the model's showings under the card's title, original at Madrid's offset", async () => {
    const { films, readings } = await fetchFilm(
      block("Verdi", chip("Sun 29 Mar 18:05", tag("VOSE") + tag("IMAX"))),
      reply(["Verdi", "Sun 29 Mar", ["18:05 VOSE IMAX"]]),
    );
    expect(films).toEqual([
      {
        title: "Alien",
        showings: [
          {
            cinema: "Verdi",
            starts_at: "2026-03-29T18:05+02:00",
            version: "original",
            premium_format: "imax",
            labels: { format: "IMAX" },
          },
        ],
      },
    ]);
    expect(Object.keys(readings ?? {})).toEqual([readingKey(FILM)]);
  });

  it("reports each cinema it read showings for and the last cinema day it lists there", async () => {
    const { cinemas } = await fetchFilm(
      block("Verdi", chip("Sun 29 Mar 18:00") + chip("Tue 31 Mar 01:30")) +
        block("Nowhere", chip("Sun 5 Apr 18:00")),
      reply(
        ["Verdi", "Sun 29 Mar", ["18:00"]],
        ["Verdi", "Tue 31 Mar", ["01:30"]],
        ["Nowhere", "Sun 5 Apr", ["18:00"]],
      ),
    );
    // 01:30 belongs to the cinema day before.
    expect(cinemas).toEqual({ Verdi: { published_through: "2026-03-30" } });
  });

  it("drops an unknown cinema's showings and says which names it did not know", async () => {
    const { log, events } = recordingLogger();
    const { films } = await fetchFilm(
      block("Nowhere", chip("Sun 29 Mar 18:00")),
      reply(["Nowhere", "Sun 29 Mar", ["18:00"]]),
      log,
    );
    expect(films).toEqual([]);
    expect(events).toContainEqual({
      event: "unrecognized_cinema_names",
      fields: { provider: "english_cinema_bcn", names: ["Nowhere"] },
    });
  });

  it("skips a deliberately dropped cinema quietly but still names an unknown one", async () => {
    const { log, events } = recordingLogger();
    await fetchFilm(
      block("Cines Filmax Gran Vía", chip("Sun 29 Mar 18:00")) +
        block("Nowhere", chip("Sun 29 Mar 20:00")),
      reply(
        ["Cines Filmax Gran Vía", "Sun 29 Mar", ["18:00"]],
        ["Nowhere", "Sun 29 Mar", ["20:00"]],
      ),
      log,
    );
    expect(events.find(({ event }) => event === "unrecognized_cinema_names")?.fields).toEqual({
      provider: "english_cinema_bcn",
      names: ["Nowhere"],
    });
  });

  it("logs the reader's summary", async () => {
    const { log, events } = recordingLogger();
    await fetchFilm(
      block("Verdi", chip("Sun 29 Mar 18:00")),
      reply(["Verdi", "Sun 29 Mar", ["18:00"]]),
      log,
    );
    expect(events.find(({ event }) => event === "reader_summary")?.fields).toMatchObject({
      provider: "english_cinema_bcn",
      read: 1,
      failed: false,
    });
  });

  it("fails when the model can't read the pages, so the last snapshot stands", async () => {
    await expect(
      fetchFilm(block("Verdi", chip("Sun 29 Mar 18:00")), () =>
        Promise.reject(new Error("throttled")),
      ),
    ).rejects.toThrow(ReaderFailedError);
  });

  it("asks for the configured feed, with the entry page kept for diagnostics", async () => {
    const { fetcher, requests } = stubFetcher({
      "https://example.com/films": '<a class="film-card" data-title="A" href="/m/a"></a>',
      "https://example.com/m/a": block("Verdi", chip("Sun 29 Mar 18:00")),
    });
    const result = await englishCinemaBcnProvider({
      feedUrl: "https://example.com/films",
      converse: reply(["Verdi", "Sun 29 Mar", ["18:00"]]),
    }).fetch(context(fetcher));
    expect(requests.map(({ url, timeoutMs }) => [url, timeoutMs])).toEqual([
      ["https://example.com/films", 15_000],
      ["https://example.com/m/a", 15_000],
    ]);
    expect(result.entry).toMatchObject({ url: "https://example.com/films", status: 200 });
  });

  it("fails without a feed URL or a model", async () => {
    const { fetcher } = stubFetcher({});
    await expect(
      englishCinemaBcnProvider({ feedUrl: undefined, converse: reply() }).fetch(context(fetcher)),
    ).rejects.toThrow("LISTINGS_FEED_URL");
    await expect(
      englishCinemaBcnProvider({ feedUrl: FEED, converse: undefined }).fetch(context(fetcher)),
    ).rejects.toThrow(NotConfiguredError);
  });
});

describe("the real registry's english_cinema_bcn aliases", () => {
  it.each([
    ["Arenas de Barcelona Multicines", "Arenas"],
    ["Cinemes Verdi", "Verdi"],
    ["Mooby Gran Sarrià", "Sarrià"],
    ["Zumzeig Cinema", "Zumzeig"],
  ])("%s resolves to %s", (siteName, key) => {
    const lookup = buildCinemaAliasLookup(loadRegistry(), "english_cinema_bcn");
    expect(lookup.get(normalizeAlias(siteName))).toBe(key);
  });
});
