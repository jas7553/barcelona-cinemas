import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Fetcher } from "./http.ts";
import { parseRegistry } from "./registry.ts";
import { enrich, TMDB_MATCH_VERSION } from "./tmdb.ts";
import { seedFromPython } from "./tmdb-seed.ts";

type PythonCache = Record<string, unknown>;

const pythonCache = JSON.parse(
  readFileSync(new URL("./fixtures/python-cache.json", import.meta.url), "utf8"),
) as PythonCache;

/** The match version Python stamps. */
const PYTHON_MATCH_VERSION = 4;

/** `pythonCache` as if Python's rules were the current ones. */
const currentCache: PythonCache = Object.fromEntries(
  Object.entries(pythonCache).map(([key, value]) => [
    key,
    Array.isArray(value)
      ? value.map((film: Record<string, unknown>) =>
          film["tmdb_match_version"] === PYTHON_MATCH_VERSION
            ? { ...film, tmdb_match_version: TMDB_MATCH_VERSION }
            : film,
        )
      : value,
  ]),
);

describe("seedFromPython", () => {
  const seeded = seedFromPython(currentCache);

  it("keeps nothing once the matching rules have moved past Python's", () => {
    expect(seedFromPython(pythonCache)).toEqual([]);
  });

  it("keeps the current match version's matches: ended, listed, then enriched", () => {
    expect(seeded.map((film) => film.title)).toEqual([
      "The Brutalist",
      "Dune: Part Two",
      "Conclave",
      "Dune: Parte Dos",
    ]);
  });

  it("carries a match's metadata, without its showings, due a details refresh", () => {
    expect(seeded[1]).toEqual({
      title: "Dune: Part Two",
      tmdb_id: 693134,
      imdb_id: "tt15239678",
      year: 2024,
      poster_url: "https://image.tmdb.org/t/p/w342/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
      backdrop_url: "https://image.tmdb.org/t/p/w1280/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg",
      trailer_url: "https://www.youtube.com/watch?v=Way9Dexny3w",
      tagline: "Long live the fighters.",
      synopsis: "Follow the mythic journey of Paul Atreides.",
      rating: 8.1,
      vote_count: 6500,
      runtime_mins: 167,
      genres: ["Science Fiction", "Adventure"],
      english_title: "Dune: Part Two",
      original_lang: "en",
      director: "Denis Villeneuve",
      cast: ["Timothée Chalamet", "Zendaya"],
      enriched_at: "2026-11-23T04:00:33.123456+00:00",
      tmdb_match_version: TMDB_MATCH_VERSION,
      details_due: true,
    });
  });

  it("drops a null or malformed field, not the film", () => {
    expect(seeded[2]).toEqual({
      title: "Conclave",
      tmdb_id: 974576,
      year: 2024,
      english_title: "Conclave",
      original_lang: "en",
      enriched_at: "2026-11-20T16:00:34.000000+00:00",
      tmdb_match_version: TMDB_MATCH_VERSION,
      details_due: true,
    });
  });

  it.each([null, "listings", [], { movies: "none" }])("finds nothing in %j", (raw) => {
    expect(seedFromPython(raw)).toEqual([]);
  });
});

describe("a seeded cache", () => {
  it("is reused within its TTL, its details refreshed with one request each", async () => {
    const requested: string[] = [];
    const fetcher: Fetcher = {
      get(url) {
        requested.push(new URL(url).pathname);
        const text = JSON.stringify({ id: 693134, title: "Dune: Part Two", popularity: 85.5 });
        return Promise.resolve({ url, status: 200, contentType: "application/json", text });
      },
    };
    const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
    const ctx = {
      fetcher,
      now: new Date("2026-11-24T09:00:00Z"),
      registry: parseRegistry({}),
      log,
    };

    const { films, stats } = await enrich([{ title: "Dune: Parte Dos", showings: [] }], ctx, {
      apiKey: "k",
      previous: seedFromPython(currentCache),
    });

    expect(requested).toEqual(["/3/movie/693134"]);
    expect(stats).toMatchObject({ tmdb_cache_hit_count: 1, tmdb_details_refreshed_count: 1 });
    expect(films[0]).toMatchObject({ tmdb_id: 693134, popularity: 85.5 });
    expect(films[0]).not.toHaveProperty("details_due");
  });
});
