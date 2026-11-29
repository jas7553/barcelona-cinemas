import { expect, it } from "vitest";
import type { Fetcher } from "./http.ts";
import { recordingLogger } from "./providers/testFetcher.ts";
import { parseRegistry } from "./registry.ts";
import { enrich } from "./tmdb.ts";

/** TMDb knows no film: each lookup is one search. */
function emptyTmdb(): Fetcher & { searches: number } {
  const tmdb = {
    searches: 0,
    get(url: string) {
      tmdb.searches++;
      return Promise.resolve({
        url,
        status: 200,
        contentType: "application/json",
        text: JSON.stringify({ results: [] }),
      });
    },
  };
  return tmdb;
}

it("starts no lookup once stopLookups says so, and leaves the rest for a later run", async () => {
  const tmdb = emptyTmdb();
  const { log, events } = recordingLogger();
  const films = ["A", "B", "C", "D"].map((title) => ({ title, showings: [] }));
  const result = await enrich(
    films,
    { fetcher: tmdb, now: new Date("2026-11-24T05:00:00Z"), registry: parseRegistry({}), log },
    { apiKey: "k", stopLookups: () => tmdb.searches >= 2 },
  );

  expect(tmdb.searches).toBe(2);
  expect(result.films.map((film) => film.title)).toEqual(["A", "B", "C", "D"]);
  expect(result.films.filter((film) => film.enriched_at !== undefined)).toHaveLength(2);
  expect(result.stats.tmdb_deferred_count).toBe(2);
  expect(events.filter(({ event }) => event === "tmdb_lookups_stopped")).toEqual([
    { event: "tmdb_lookups_stopped", fields: { lookups_made: 2 } },
  ]);
});
