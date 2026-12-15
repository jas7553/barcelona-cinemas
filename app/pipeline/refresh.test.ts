import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Timer } from "./collect.ts";
import type { Logger } from "./log.ts";
import { replay, stubFetcher, testRegistry } from "./providers/testFetcher.ts";
import { collectAndEnrich } from "./refresh.ts";
import { parseRegistry } from "./registry.ts";
import { liveSources, readReplayCase } from "./sources.ts";
import { TMDB_MATCH_VERSION, type PreviousEnrichment } from "./tmdb.ts";
import type { PipelineContext, Provider, ProviderContext, ScrapedFilm } from "./types.ts";

const NOW = new Date("2026-03-27T09:00:00Z");
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

const quiet: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** Retries don't wait. */
const timer: Timer = { now: () => 0, sleep: () => Promise.resolve() };
const DEADLINE_MS = 150_000;

function context(overrides: Partial<PipelineContext> = {}): PipelineContext {
  return {
    fetcher: { get: (url) => Promise.reject(new Error(`unexpected request: ${url}`)) },
    now: NOW,
    registry: parseRegistry({}),
    log: quiet,
    ...overrides,
  };
}

function film(
  title: string,
  startsAt = "2026-03-28T18:00+01:00",
  extra: Partial<ScrapedFilm> = {},
): ScrapedFilm {
  return {
    title,
    showings: [{ cinema: "Verdi", starts_at: startsAt, version: "original" }],
    ...extra,
  };
}

function provider(name: string, films: ScrapedFilm[] | Error): Provider {
  return {
    name,
    fetch: () => (films instanceof Error ? Promise.reject(films) : Promise.resolve({ films })),
  };
}

/** A fresh TMDb match, reused without a request. */
function match(title: string, tmdbId: number, imdbId: string): PreviousEnrichment {
  return {
    title,
    tmdb_id: tmdbId,
    imdb_id: imdbId,
    english_title: "Wuthering Heights",
    enriched_at: NOW.toISOString(),
    tmdb_match_version: TMDB_MATCH_VERSION,
  };
}

describe("collectAndEnrich", () => {
  it("cuts collection off at the deadline it's given", async () => {
    vi.useFakeTimers();
    try {
      const stuck: Provider = { name: "stuck", fetch: () => new Promise(() => undefined) };
      const refreshing = collectAndEnrich(context(), {
        providers: [stuck, provider("one", [film("Project Hail Mary")])],
        timer,
        collectionDeadlineMs: 1_000,
      });
      await vi.advanceTimersByTimeAsync(1_000);
      const { providers } = await refreshing;
      expect(providers[0]?.failure?.outcome).toBe("deadline");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconciles on title before enrichment", async () => {
    const { films, stats } = await collectAndEnrich(context(), {
      providers: [
        provider("one", [film("Project Hail Mary")]),
        provider("two", [
          film("Project Hail Mary", "2026-03-29T20:00+01:00", { imdb_id: "tt12042730" }),
        ]),
      ],
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(stats).toMatchObject({
      raw_movie_count: 2,
      collection_merged_count: 1,
      collected_movie_count: 1,
    });
    expect(films).toHaveLength(1);
    expect(films[0]?.imdb_id).toBe("tt12042730");
    expect(films[0]?.showings).toHaveLength(2);
  });

  it("names every provider that listed a showing in the copy it keeps", async () => {
    const { films } = await collectAndEnrich(context(), {
      providers: [provider("one", [film("Aftersun")]), provider("two", [film("Aftersun")])],
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(films[0]?.showings.map(({ sources }) => sources)).toEqual([["one", "two"]]);
  });

  it("keeps same-title films with different imdb ids apart", async () => {
    const { films, stats } = await collectAndEnrich(context(), {
      providers: [
        provider("one", [film('"Wuthering Heights"', undefined, { imdb_id: "tt32897959" })]),
        provider("two", [film("Wuthering Heights", undefined, { imdb_id: "tt0104181" })]),
      ],
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(films.map(({ imdb_id }) => imdb_id)).toEqual(["tt32897959", "tt0104181"]);
    expect(stats.collection_merged_count).toBe(0);
  });

  it("leaves titles TMDb gave one film for the document to group, handing on both", async () => {
    const { films, stats, enriched } = await collectAndEnrich(context(), {
      providers: [
        provider("one", [film("Wuthering Heights")]),
        provider("two", [film("Cumbres Borrascosas", "2026-03-29T20:00+01:00")]),
      ],
      previousEnrichment: [
        match("Wuthering Heights", 1, "tt32897959"),
        match("Cumbres Borrascosas", 1, "tt32897959"),
      ],
      tmdbApiKey: "key",
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(stats).toMatchObject({
      collected_movie_count: 2,
      tmdb_cache_hit_count: 2,
      tmdb_enriched_count: 0,
    });
    expect(films.map(({ tmdb_id }) => tmdb_id)).toEqual([1, 1]);
    // Both titles, so either finds its match next time; neither with showings.
    expect(enriched).toEqual([
      expect.objectContaining({ title: "Wuthering Heights", showings: [] }),
      expect.objectContaining({ title: "Cumbres Borrascosas", showings: [] }),
    ]);
  });

  it("settles a showing heard in the film's language after enrichment, and passes on each cinema's status", async () => {
    const heard = (title: string): ScrapedFilm => ({
      title,
      showings: [
        {
          cinema: "Verdi",
          starts_at: "2026-03-28T18:00+01:00",
          version: "original",
          audio_lang: "other",
          spoken: "es",
        },
      ],
    });
    const { films, stats, cinemaStatus } = await collectAndEnrich(context(), {
      providers: [
        {
          name: "one",
          fullProgramme: true,
          fetch: () =>
            Promise.resolve({
              films: [heard("El mal padre"), heard("Unmatched")],
              cinemas: { Verdi: { published_through: "2026-03-28" } },
            }),
        },
      ],
      previousEnrichment: [
        { ...match("El mal padre", 1, "tt1"), original_lang: "es" },
        {
          title: "Unmatched",
          enriched_at: NOW.toISOString(),
          tmdb_match_version: TMDB_MATCH_VERSION,
        },
      ],
      tmdbApiKey: "key",
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(films.map(({ showings }) => showings.map(({ version }) => version))).toEqual([
      ["original"],
    ]);
    expect(stats.unresolved_movie_count).toBe(1);
    expect(cinemaStatus).toEqual(
      new Map([["Verdi", { checked_at: NOW.toISOString(), published_through: "2026-03-28" }]]),
    );
  });

  it("hands a miss on to the next refresh, as it does a match", async () => {
    const miss = {
      title: "Aftersun",
      enriched_at: NOW.toISOString(),
      tmdb_match_version: TMDB_MATCH_VERSION,
    };
    const { films, enriched } = await collectAndEnrich(context(), {
      providers: [provider("one", [film("Aftersun")])],
      previousEnrichment: [miss],
      tmdbApiKey: "key",
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    const listed = film("Aftersun");
    const showings = listed.showings.map((showing) => ({ ...showing, sources: ["one"] }));
    expect(films).toEqual([{ ...listed, ...miss, showings }]);
    expect(enriched).toEqual([{ ...miss, showings: [] }]);
  });

  it("skips enrichment without a TMDb key", async () => {
    const warnings: string[] = [];
    const { films, stats, enriched } = await collectAndEnrich(
      context({ log: { ...quiet, warn: (event) => warnings.push(event) } }),
      {
        providers: [provider("one", [film("Aftersun")])],
        timer,
        collectionDeadlineMs: DEADLINE_MS,
      },
    );

    expect(films.map(({ title }) => title)).toEqual(["Aftersun"]);
    expect(stats.tmdb_enriched_count).toBeUndefined();
    expect(enriched).toEqual([]);
    expect(warnings).toContain("tmdb_enrichment_skipped");
  });

  it("reconciles a fallback's films with the fresh ones before enrichment", async () => {
    const { films, stats, providers } = await collectAndEnrich(context(), {
      providers: [provider("verdi", new Error("down")), provider("other", [film("Aftersun")])],
      previousSnapshots: {
        verdi: {
          fetched_at: "2026-03-27T03:00:00Z",
          films: [film("Aftersun", "2026-03-28T21:00+01:00")],
        },
      },
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(providers.map(({ source }) => source)).toEqual(["fallback", "fresh"]);
    expect(stats).toMatchObject({
      provider_success_count: 1,
      provider_failure_count: 1,
      provider_fallback_count: 1,
      collected_movie_count: 1,
    });
    expect(films[0]?.showings.map(({ starts_at }) => starts_at)).toEqual([
      "2026-03-28T18:00+01:00",
      "2026-03-28T21:00+01:00",
    ]);
  });

  it("counts a provider with zero films as answering", async () => {
    const { stats } = await collectAndEnrich(context(), {
      providers: [
        provider("one", [film("Dune: Part Two")]),
        provider("two", new Error("down")),
        provider("three", []),
      ],
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(stats).toMatchObject({ provider_success_count: 2, provider_failure_count: 1 });
  });

  it("hands every provider the previous snapshots' films", async () => {
    const seen: string[][] = [];
    const spy: Provider = {
      name: "verdi",
      fetch: (ctx: ProviderContext) => {
        seen.push(ctx.previousFilms.map(({ title }) => title));
        return Promise.resolve({ films: [film("Fresh")] });
      },
    };

    const { snapshots } = await collectAndEnrich(context(), {
      providers: [spy],
      previousSnapshots: {
        verdi: { fetched_at: NOW.toISOString(), films: [film("Old Verdi")] },
        sensacine: { fetched_at: NOW.toISOString(), films: [film("Old SensaCine")] },
      },
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });

    expect(seen).toEqual([["Old Verdi", "Old SensaCine"]]);
    // A provider that isn't run this time leaves its snapshot behind.
    expect(Object.keys(snapshots)).toEqual(["verdi"]);
  });
});

describe("collectAndEnrich without Verdi's own listings", () => {
  const SEATS = "https://verdibcn.admit-one.eu/seats";
  const at = (code: string, cinema = "Verdi", booking_url = `${SEATS}/${code}`) => ({
    cinema,
    starts_at: "2026-03-28T20:00+01:00",
    version: "original" as const,
    booking_url,
  });

  it("moves the Verdi Park sessions SensaCine files under Verdi to Verdi Park", async () => {
    const { fetcher } = stubFetcher({
      [`${SEATS}/201/`]: "<p>Cines Verdi Barcelona | Sala B V.Park</p>",
      [`${SEATS}/202/`]: "<p>Cines Verdi Barcelona | Sala 2</p>",
    });
    const { films, snapshots } = await collectAndEnrich(
      context({ fetcher, registry: testRegistry }),
      {
        providers: [
          provider("verdi", new Error("bot challenge")),
          provider("sensacine", [
            { title: "Hamnet", showings: ["200", "201", "202"].map((c) => at(c)) },
          ]),
        ],
        previousSnapshots: {
          verdi: {
            fetched_at: "2026-03-25T09:00:00Z",
            films: [{ title: "Hamnet", showings: [at("200", "VP", `${SEATS}/200/`)] }],
          },
        },
        timer,
        collectionDeadlineMs: DEADLINE_MS,
      },
    );

    expect(films.flatMap(({ showings }) => showings.map((s) => [s.cinema, s.booking_url]))).toEqual(
      [
        ["VP", `${SEATS}/200/`],
        ["VP", `${SEATS}/201/`],
        ["Verdi", `${SEATS}/202/`],
      ],
    );
    expect(snapshots["verdi"]).toBeUndefined();
    expect(snapshots["sensacine"]?.films[0]?.showings.map(({ cinema }) => cinema)).toEqual([
      "VP",
      "VP",
      "Verdi",
    ]);
  });
});

describe("collectAndEnrich: the live recording", () => {
  const dir = `${FIXTURES}recorded/live-2026-11-24`;

  it("collects and reconciles the recorded sources", async () => {
    const { now, config } = readReplayCase(dir);
    const registry = parseRegistry(JSON.parse(readFileSync(`${FIXTURES}cinemas.json`, "utf8")));

    const { fetcher, unrecorded } = replay(dir);
    const { films, providers } = await collectAndEnrich(context({ fetcher, now, registry }), {
      providers: liveSources.providers.map((build) => build(config)),
      timer,
      collectionDeadlineMs: DEADLINE_MS,
    });
    expect(unrecorded).toEqual([]);

    const sources = providers.map(({ provider, source }) => [provider, source]);
    await expect(`${JSON.stringify({ sources, films }, null, 2)}\n`).toMatchFileSnapshot(
      `${FIXTURES}snapshots/live-2026-11-24/collected.json`,
    );
  });
});
