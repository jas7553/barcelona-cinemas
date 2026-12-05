import { describe, expect, it } from "vitest";
import type { Fetcher, FetchResponse } from "./http.ts";
import { parseRegistry } from "./registry.ts";
import { enrich, TMDB_MATCH_VERSION, type PreviousEnrichment } from "./tmdb.ts";
import type { PipelineContext, ScrapedFilm } from "./types.ts";

const NOW = new Date("2026-11-24T09:00:00Z");
const HOUR = 3_600_000;

/**
 * TMDb knowing the films in `matches` (listed title to TMDb id), each with `detail` merged into its
 * details; every other title finds nothing. Keeps the titles searched in English, one per lookup.
 */
function fakeTmdb(
  matches: ReadonlyMap<string, number>,
  detail: Record<string, unknown> = {},
): Fetcher & { searched: string[] } {
  const searched: string[] = [];
  const titles = new Map([...matches].map(([title, id]) => [id, title]));
  const respond = (url: string, status: number, body: unknown): Promise<FetchResponse> =>
    Promise.resolve({ url, status, contentType: "application/json", text: JSON.stringify(body) });
  return {
    searched,
    get(url) {
      const { pathname, searchParams } = new URL(url);
      const query = searchParams.get("query") ?? "";
      if (pathname === "/3/search/movie") {
        if (searchParams.get("language") === "en-US") searched.push(query);
        const id = matches.get(query);
        const results = id === undefined ? [] : [{ id, title: query, genre_ids: [] }];
        return respond(url, 200, { results });
      }
      const id = Number(/^\/3\/movie\/(\d+)$/.exec(pathname)?.[1]);
      const title = titles.get(id);
      if (title === undefined) return respond(url, 404, {});
      return respond(url, 200, { id, title, runtime: 100, ...detail });
    },
  };
}

const context = (fetcher: Fetcher, now = NOW): PipelineContext => ({
  fetcher,
  now,
  registry: parseRegistry({}),
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
});

const listing = (title: string): ScrapedFilm => ({ title, showings: [] });

const titles = (count: number) => Array.from({ length: count }, (_, i) => `Film ${i + 1}`);
const matchAll = (names: readonly string[]) => new Map(names.map((name, i) => [name, 100 + i]));

describe("enrich once lookups stop", () => {
  it("looks up no more films once stopped, and still returns every film as listed", async () => {
    const names = titles(7);
    const tmdb = fakeTmdb(matchAll(names));
    const result = await enrich(names.map(listing), context(tmdb), {
      apiKey: "k",
      stopLookups: (made) => made >= 3,
    });

    expect(new Set(tmdb.searched).size).toBeLessThanOrEqual(3);
    expect(result.films.map((film) => film.title)).toEqual(names);
  });

  it("converges from a cold cache within ceil(films / lookups per run) runs, matched or not", async () => {
    const names = titles(7);
    // Every other title is one TMDb doesn't know.
    const tmdb = fakeTmdb(matchAll(names.filter((_, i) => i % 2 === 0)));
    const lookedUp = new Set<string>();
    let previous: PreviousEnrichment[] = [];
    let latest: PreviousEnrichment[] = [];

    for (let run = 0; run < 3; run++) {
      tmdb.searched.length = 0;
      const result = await enrich(
        names.map(listing),
        context(tmdb, new Date(NOW.getTime() + run * 6 * HOUR)),
        {
          apiKey: "k",
          previous,
          stopLookups: (made) => made >= 3,
        },
      );
      expect(new Set(tmdb.searched).size).toBeLessThanOrEqual(3);
      tmdb.searched.forEach((title) => lookedUp.add(title));
      // The films a run returns are the next run's previous results.
      previous = result.films;
      latest = result.films;
    }

    expect([...lookedUp].sort()).toEqual([...names].sort());
    const matched = latest.filter((film) => film.tmdb_id !== undefined).map((film) => film.title);
    expect(matched).toEqual(names.filter((_, i) => i % 2 === 0));
  });

  it("doesn't look up a film matched within the TTL, nor count it as a lookup", async () => {
    const cachedNames = titles(4);
    const newNames = ["New 1", "New 2"];
    const tmdb = fakeTmdb(matchAll([...cachedNames, ...newNames]));
    const cached: PreviousEnrichment[] = cachedNames.map((title, i) => ({
      title,
      tmdb_id: 900 + i,
      english_title: title,
      enriched_at: new Date(NOW.getTime() - 24 * HOUR).toISOString(),
      tmdb_match_version: TMDB_MATCH_VERSION,
    }));

    const result = await enrich([...cachedNames, ...newNames].map(listing), context(tmdb), {
      apiKey: "k",
      previous: cached,
      stopLookups: (made) => made >= 2,
    });

    expect([...tmdb.searched].sort()).toEqual(newNames);
    expect(result.films.map((film) => film.tmdb_id)).toEqual([900, 901, 902, 903, 104, 105]);
  });
});

describe("enrich's sort data", () => {
  it("keeps TMDb's popularity, rating and vote count", async () => {
    const tmdb = fakeTmdb(new Map([["Dune", 438631]]), {
      popularity: 85.5,
      vote_average: 7.8,
      vote_count: 1234,
    });
    const [film] = (await enrich([listing("Dune")], context(tmdb), { apiKey: "k" })).films;
    expect(film).toMatchObject({ popularity: 85.5, rating: 7.8, vote_count: 1234 });
  });

  it("leaves them out when TMDb has none", async () => {
    const tmdb = fakeTmdb(new Map([["Dune", 438631]]));
    const [film] = (await enrich([listing("Dune")], context(tmdb), { apiKey: "k" })).films;
    expect(film?.tmdb_id).toBe(438631);
    for (const key of ["popularity", "rating", "vote_count"]) expect(film).not.toHaveProperty(key);
  });
});
