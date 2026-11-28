import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { FetchError } from "./errors.ts";
import type { Fetcher, FetchResponse } from "./http.ts";
import type { Logger, LogFields } from "./log.ts";
import { reconcile } from "./reconcile.ts";
import { replayFetcher, stripCredentials } from "./recordings.ts";
import { parseRegistry } from "./registry.ts";
import { liveSources } from "./sources.ts";
import {
  canonicalPython,
  previousFromPython,
  scrapedFromPython,
  toCanonicalPython,
} from "./testing/python.ts";
import { enrich, TMDB_MATCH_VERSION, type EnrichedFilm, type PreviousEnrichment } from "./tmdb.ts";
import type { PipelineContext, ScrapedFilm } from "./types.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const registry = parseRegistry({});

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));
}

function captureLog(): { log: Logger; events: LogFields[]; warnings: LogFields[] } {
  const events: LogFields[] = [];
  const warnings: LogFields[] = [];
  const log: Logger = {
    info: (event, fields = {}) => events.push({ event, ...fields }),
    warn: (event, fields = {}) => warnings.push({ event, ...fields }),
    error: vi.fn(),
  };
  return { log, events, warnings };
}

/** `inner`, keeping each URL asked for, without the API key. */
function tracking(inner: Fetcher): { fetcher: Fetcher; requests: string[] } {
  const requests: string[] = [];
  return {
    requests,
    fetcher: {
      get(url, options) {
        requests.push(stripCredentials(url));
        return inner.get(url, options);
      },
    },
  };
}

interface TmdbCase {
  now: string;
  movies: unknown[];
  cached?: unknown[];
  reconcileFirst?: boolean;
}

interface TmdbGolden {
  collected: unknown[] | null;
  enriched: unknown[];
  reconciled: unknown[];
  stats: unknown;
  requests: string[];
  events: LogFields[];
}

type Match = Record<"title" | "tmdb_id" | "english_title" | "imdb_id" | "year", unknown>;

function match(film: EnrichedFilm): Match {
  return {
    title: film.title,
    tmdb_id: film.tmdb_id ?? null,
    english_title: film.english_title ?? null,
    imdb_id: film.imdb_id ?? null,
    year: film.year ?? null,
  };
}

/** A film without what Python never had: popularity, and the stamp on a miss. */
function withoutTsOnly(film: EnrichedFilm): EnrichedFilm {
  const legacy = { ...film };
  delete legacy.popularity;
  if (legacy.tmdb_id === undefined) {
    delete legacy.enriched_at;
    delete legacy.tmdb_match_version;
  }
  return legacy;
}

/** The match version Python stamps. */
const PYTHON_MATCH_VERSION = 4;

/**
 * A Python film with its match version read as the current one: the goldens hold rules the current
 * version kept, so a match Python made under its rules is current.
 */
function current(raw: unknown): unknown {
  const film = raw as Record<string, unknown>;
  return film["tmdb_match_version"] === PYTHON_MATCH_VERSION
    ? { ...film, tmdb_match_version: TMDB_MATCH_VERSION }
    : film;
}

/** Counts Python never had, zero without a cap or a details refresh. */
const TS_ONLY_STATS = { tmdb_deferred_count: 0, tmdb_details_refreshed_count: 0 };

/** Cases whose rule the port has since changed on purpose, and where the new rule is tested. */
const SUPERSEDED: Readonly<Record<string, string>> = {
  "match-from-older-rules-is-looked-up-again":
    "the source's imdb id now overrules a lone title match (slice 3): 'against the source's imdb id'",
};

describe("TMDb enrichment parity with Python", () => {
  const recorded = readdirSync(new URL("recorded/inline/tmdb/", FIXTURES)).sort();
  const cases = recorded.filter((name) => !(name in SUPERSEDED));

  it("supersedes only recorded cases", () => {
    for (const name of Object.keys(SUPERSEDED)) expect(recorded).toContain(name);
  });
  const matches = readJson("goldens/inline/tmdb-matches.json") as Record<string, Match[]>;

  it("has a golden for every recorded case, and a case for every golden", () => {
    const goldens = readdirSync(new URL("goldens/inline/tmdb/", FIXTURES))
      .map((file) => file.replace(/\.json$/, ""))
      .sort();
    expect(recorded).toEqual(goldens);
    expect(Object.keys(matches).sort()).toEqual(recorded);
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)("%s", async (name) => {
    const dir = `recorded/inline/tmdb/${name}/`;
    const input = readJson(`${dir}case.json`) as TmdbCase;
    const golden = readJson(`goldens/inline/tmdb/${name}.json`) as TmdbGolden;
    const { fetcher, requests } = tracking(replayFetcher(fileURLToPath(new URL(dir, FIXTURES))));
    // Python's warnings are plain log lines the goldens don't hold; its structured events are info.
    const { log, events } = captureLog();
    const ctx: PipelineContext = { fetcher, now: new Date(input.now), registry, log };

    let films = input.movies.map(scrapedFromPython);
    if (input.reconcileFirst) {
      films = reconcile(films, { stage: "collection", log });
      expect(films.map(toCanonicalPython)).toEqual(golden.collected?.map(canonicalPython));
    } else {
      expect(golden.collected).toBeNull();
    }
    const result = await enrich(films, ctx, {
      apiKey: "parity-test-key",
      previous: (input.cached ?? []).map((raw) => previousFromPython(current(raw))),
      // The goldens were made with Python's HTTP session replaced under its retry adapter.
      retry: { delaysMs: [] },
    });
    const reconciled = reconcile(result.films, { stage: "post_enrichment", log });

    expect(requests).toEqual(golden.requests);
    const legacy = (films: EnrichedFilm[]) => films.map(withoutTsOnly).map(toCanonicalPython);
    const expected = (films: unknown[]) => films.map((raw) => canonicalPython(current(raw)));
    expect(legacy(result.films)).toEqual(expected(golden.enriched));
    expect(legacy(reconciled)).toEqual(expected(golden.reconciled));
    expect(result.stats).toEqual({ ...(golden.stats as object), ...TS_ONLY_STATS });
    expect(events).toEqual(
      golden.events.map((fields) =>
        fields["event"] === "tmdb_enrichment_summary" ? { ...fields, ...TS_ONLY_STATS } : fields,
      ),
    );
    expect(result.films.map(match)).toEqual(matches[name]);
  });
});

const NOW = new Date("2026-10-20T08:00:00Z");

interface Route {
  status: number;
  body?: unknown;
}

/** Answers by path (`/search/movie?query=…` keeps its query); each route's responses in turn. */
function fakeTmdb(routes: Record<string, (Route | "no response")[]>): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    get(url) {
      urls.push(url);
      const parsed = new URL(url);
      const query = parsed.searchParams.get("query");
      const key = parsed.pathname.replace("/3", "") + (query === null ? "" : `?query=${query}`);
      const queue = routes[key] ?? [];
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next === undefined)
        return Promise.resolve({ url, status: 404, contentType: "", text: "{}" });
      if (next === "no response") return Promise.reject(new FetchError("timeout", url));
      const response: FetchResponse = {
        url,
        status: next.status,
        contentType: "application/json",
        text: JSON.stringify(next.body ?? {}),
      };
      return Promise.resolve(response);
    },
  };
}

const ok = (body: unknown): Route => ({ status: 200, body });
const listing = (title: string): ScrapedFilm => ({ title, showings: [] });
const DUNE_ROUTES = {
  "/search/movie?query=Dune": [ok({ results: [{ id: 7, title: "Dune", genre_ids: [] }] })],
  "/movie/7": [ok({ id: 7, title: "Dune", original_language: " FR " })],
};

function context(fetcher: Fetcher, log = captureLog().log): PipelineContext {
  return { fetcher, now: NOW, registry, log };
}

describe("enrich", () => {
  it("retries a 5xx or no response twice, waiting as urllib3 would", async () => {
    const fetcher = fakeTmdb({
      ...DUNE_ROUTES,
      "/search/movie?query=Dune": [
        { status: 503 },
        "no response",
        ...DUNE_ROUTES["/search/movie?query=Dune"],
      ],
    });
    const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());

    const { films, stats } = await enrich([listing("Dune")], context(fetcher), {
      apiKey: "k",
      retry: { delaysMs: [0, 2000], sleep },
    });

    expect(sleep.mock.calls).toEqual([[0], [2000]]);
    expect(films[0]?.tmdb_id).toBe(7);
    expect(stats.tmdb_failure_count).toBe(0);
  });

  it("fails the lookup once retries run out, and never retries a 4xx", async () => {
    const down = fakeTmdb({ "/search/movie?query=Dune": [{ status: 500 }] });
    const sleep = vi.fn(() => Promise.resolve());
    const { log, warnings } = captureLog();

    const { films, stats } = await enrich([listing("Dune")], context(down, log), {
      apiKey: "secret",
      retry: { delaysMs: [0, 2000], sleep },
    });

    expect(down.urls).toHaveLength(3);
    expect(films).toEqual([listing("Dune")]);
    expect(stats.tmdb_failure_count).toBe(1);
    expect(warnings).toEqual([{ event: "tmdb_lookup_failed", title: "Dune", error: "HTTP 500" }]);
    expect(JSON.stringify(warnings)).not.toContain("secret");

    const missing = fakeTmdb({ "/search/movie?query=Dune": [{ status: 404 }] });
    await enrich([listing("Dune")], context(missing), {
      apiKey: "k",
      retry: { delaysMs: [0], sleep },
    });
    expect(missing.urls).toHaveLength(1);
  });

  it("sends the API key, and stamps the match with the refresh's instant", async () => {
    const fetcher = fakeTmdb(DUNE_ROUTES);
    const { films } = await enrich([listing("Dune")], context(fetcher), { apiKey: "k3y" });

    expect(fetcher.urls.every((url) => new URL(url).searchParams.get("api_key") === "k3y")).toBe(
      true,
    );
    expect(films[0]).toMatchObject({
      enriched_at: NOW.toISOString(),
      tmdb_match_version: TMDB_MATCH_VERSION,
      original_lang: "fr",
    });
  });

  it("treats a JSON body that isn't an object as a failed lookup", async () => {
    const fetcher = fakeTmdb({ "/search/movie?query=Dune": [ok(["not", "an", "object"])] });
    const { stats } = await enrich([listing("Dune")], context(fetcher), { apiKey: "k" });
    expect(stats.tmdb_failure_count).toBe(1);
  });

  describe("reusing a previous match", () => {
    const previous = (enriched_at: string): PreviousEnrichment => ({
      title: "Dune",
      tmdb_id: 7,
      enriched_at,
      tmdb_match_version: TMDB_MATCH_VERSION,
    });

    it.each([
      ["exactly the TTL ago", "2026-10-13T08:00:00Z", 0],
      ["an offset-less instant, read as UTC", "2026-10-13T08:00:00", 0],
      ["a millisecond past the TTL", "2026-10-13T07:59:59.999Z", 1],
      ["an unreadable instant", "last week", 1],
    ])("%s", async (_, enrichedAt, lookups) => {
      const fetcher = fakeTmdb(DUNE_ROUTES);
      const { stats } = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [previous(enrichedAt)],
      });
      expect(stats.tmdb_reenriched_count).toBe(lookups);
      expect(stats.tmdb_cache_hit_count).toBe(1 - lookups);
    });

    it("honours a shorter TTL", async () => {
      const fetcher = fakeTmdb(DUNE_ROUTES);
      const { stats } = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [previous("2026-10-19T08:00:00Z")],
        ttlDays: 0.5,
      });
      expect(stats.tmdb_reenriched_count).toBe(1);
    });

    it("finds it under a title that differs only in case and spacing", async () => {
      const fetcher = fakeTmdb({});
      const { films, stats } = await enrich([listing("DUNE:  part two")], context(fetcher), {
        apiKey: "k",
        previous: [{ ...previous(NOW.toISOString()), title: "Dune: Part Two" }],
      });
      expect(fetcher.urls).toEqual([]);
      expect(stats.tmdb_cache_hit_count).toBe(1);
      expect(films[0]?.tmdb_id).toBe(7);
    });
  });

  describe("a match", () => {
    const routes = (detail: Record<string, unknown>) => ({
      "/search/movie?query=Dune": [
        ok({ results: [{ id: 7, title: "Dune", release_date: "2021-09-15", genre_ids: [] }] }),
      ],
      "/movie/7": [ok({ id: 7, title: "Dune", runtime: 155, ...detail })],
    });
    const listed: ScrapedFilm = { ...listing("Dune"), imdb_id: "tt0000001", year: 2021 };

    it("keeps the source's imdb id and year when TMDb has none", async () => {
      const { films } = await enrich([listed], context(fakeTmdb(routes({}))), { apiKey: "k" });
      expect(films[0]).toMatchObject({ tmdb_id: 7, imdb_id: "tt0000001", year: 2021 });
    });

    it("takes TMDb's imdb id, and its year over the source's", async () => {
      const fetcher = fakeTmdb(routes({ imdb_id: "tt1160419", release_date: "2020-09-03" }));
      const { films } = await enrich([{ ...listing("Dune"), year: 2021 }], context(fetcher), {
        apiKey: "k",
      });
      expect(films[0]).toMatchObject({ tmdb_id: 7, imdb_id: "tt1160419", year: 2020 });
    });

    it.each([[-1], ["high"], [null]])("leaves out a popularity of %j", async (popularity) => {
      const { films } = await enrich([listed], context(fakeTmdb(routes({ popularity }))), {
        apiKey: "k",
      });
      expect(films[0]?.tmdb_id).toBe(7);
      expect(films[0]).not.toHaveProperty("popularity");
    });
  });

  describe("a pick the title doesn't settle", () => {
    const result = (id: number, title: string, release_date: string) => ({
      id,
      title,
      release_date,
      genre_ids: [],
    });
    const inSpanishCinemas = {
      release_dates: {
        results: [{ iso_3166_1: "ES", release_dates: [{ type: 3, release_date: "2026-10-09" }] }],
      },
    };
    const lookUp = (film: ScrapedFilm, routes: Record<string, Route[]>) =>
      enrich([film], context(fakeTmdb(routes)), { apiKey: "k" });

    it.each([
      ["a short", "1913-10-25", { runtime: 39 }],
      ["a new release with no Spanish one", "2026-09-30", { runtime: 85 }],
    ])("isn't stood in for a title no film has by %s", async (_, release_date, detail) => {
      const { films } = await lookUp(listing("La pelota negra"), {
        "/search/movie?query=La pelota negra": [
          ok({ results: [result(7, "The Black Ball", release_date)] }),
        ],
        "/movie/7": [ok({ id: 7, ...detail })],
      });
      expect(films[0]?.tmdb_id).toBeUndefined();
    });

    it("is stood in by a new release in its Spanish first run", async () => {
      const { films } = await lookUp(listing("La pelota negra"), {
        "/search/movie?query=La pelota negra": [
          ok({ results: [result(7, "The Black Ball", "2026-09-30")] }),
        ],
        "/movie/7": [ok({ id: 7, runtime: 159, ...inSpanishCinemas })],
      });
      expect(films[0]?.tmdb_id).toBe(7);
    });

    describe("against the source's imdb id", () => {
      const dune = (imdb_id: string): ScrapedFilm => ({ ...listing("Dune"), imdb_id });
      const namesakes = {
        "/search/movie?query=Dune": [
          ok({ results: [result(1, "Dune", "2021-09-15"), result(2, "Dune", "1984-12-14")] }),
        ],
        "/movie/1": [ok({ id: 1, runtime: 155, imdb_id: "tt1160419" })],
      };

      const noFilm = (imdbId: string) => ({ [`/find/${imdbId}`]: [ok({ movie_results: [] })] });

      it("loses: the most popular of several films of the title isn't the source's", async () => {
        const { films } = await lookUp(dune("tt0087182"), { ...namesakes, ...noFilm("tt0087182") });
        expect(films[0]).toMatchObject({ imdb_id: "tt0087182" });
        expect(films[0]?.tmdb_id).toBeUndefined();
      });

      it("stands when they agree", async () => {
        const { films } = await lookUp(dune("tt1160419"), namesakes);
        expect(films[0]?.tmdb_id).toBe(1);
      });

      it("loses as a stand-in for a title no film has", async () => {
        const { films } = await lookUp(
          { ...listing("Ebenezer: A Christmas Carol"), imdb_id: "tt38773219" },
          {
            "/search/movie?query=Ebenezer: A Christmas Carol": [
              ok({ results: [result(7, "Scrooge", "1951-10-31")] }),
            ],
            "/movie/7": [ok({ id: 7, runtime: 86, imdb_id: "tt0044008" })],
            ...noFilm("tt38773219"),
          },
        );
        expect(films[0]?.tmdb_id).toBeUndefined();
      });

      describe("over the only film of the title", () => {
        const invite = { ...listing("La invitación"), imdb_id: "tt14173636" };
        const namesake = {
          "/search/movie?query=La invitación": [
            ok({ results: [result(3, "La invitación", "1982-05-13")] }),
          ],
          "/movie/3": [ok({ id: 3, runtime: 95, imdb_id: "tt0181353" })],
        };

        it("loses", async () => {
          const { films } = await lookUp(invite, { ...namesake, ...noFilm("tt14173636") });
          expect(films[0]?.tmdb_id).toBeUndefined();
        });

        it("stands as a first run: a remake's preview may carry the original's id", async () => {
          const preview = { ...listing("Sense and Sensibility"), imdb_id: "tt0114388" };
          const { films } = await lookUp(preview, {
            "/search/movie?query=Sense and Sensibility": [
              ok({
                results: [
                  result(2, "Sense and Sensibility", "1995-12-13"),
                  result(1, "Sense and Sensibility", "2026-09-20"),
                ],
              }),
            ],
            "/movie/1": [ok({ id: 1, runtime: 166, imdb_id: "tt13609648", ...inSpanishCinemas })],
          });
          expect(films[0]?.tmdb_id).toBe(1);
        });
      });
    });

    describe("without one it trusts, the film TMDb has for the source's imdb id", () => {
      const invite: ScrapedFilm = { ...listing("La invitación"), imdb_id: "tt14173636" };
      const search = {
        "/search/movie?query=La invitación": [
          ok({ results: [result(3, "La invitación", "1982-05-13")] }),
        ],
        "/movie/3": [ok({ id: 3, runtime: 95, imdb_id: "tt0181353" })],
      };
      const searchFindingIt = {
        ...search,
        "/search/movie?query=La invitación": [
          ok({
            results: [result(3, "La invitación", "1982-05-13"), result(950028, "The Invite", "")],
          }),
        ],
      };
      const theInvite = {
        "/movie/950028": [
          ok({ id: 950028, title: "The Invite", runtime: 105, imdb_id: "tt14173636" }),
        ],
        "/movie/950028/credits": [ok({ crew: [{ name: "Olivia Wilde", job: "Director" }] })],
      };
      const found = (...ids: number[]) => ({
        "/find/tt14173636": [ok({ movie_results: ids.map((id) => ({ id })) })],
      });
      const paths = (fetcher: { urls: string[] }) =>
        fetcher.urls.map((url) => {
          const { pathname, searchParams } = new URL(url);
          return pathname === "/3/find/tt14173636"
            ? `${pathname}?external_source=${searchParams.get("external_source") ?? ""}`
            : pathname;
        });

      it("is the match, with its details, in one more request", async () => {
        const fetcher = fakeTmdb({ ...searchFindingIt, ...found(950028), ...theInvite });
        const { films, stats } = await enrich([invite], context(fetcher), { apiKey: "k" });
        expect(films[0]).toMatchObject({
          tmdb_id: 950028,
          english_title: "The Invite",
          imdb_id: "tt14173636",
          director: "Olivia Wilde",
        });
        expect(stats.tmdb_enriched_count).toBe(1);
        expect(paths(fetcher)).toEqual([
          "/3/search/movie",
          "/3/movie/3",
          "/3/find/tt14173636?external_source=imdb_id",
          "/3/movie/950028",
          "/3/movie/950028/videos",
          "/3/movie/950028/credits",
        ]);
      });

      it("is the match when the search finds nothing but it's titled as listed", async () => {
        const amy: ScrapedFilm = {
          ...listing("Amy (La chica de trás del nombre)"),
          imdb_id: "tt2870648",
        };
        const { films } = await lookUp(amy, {
          "/search/movie?query=Amy (La chica de trás del nombre)": [ok({ results: [] })],
          "/find/tt2870648": [ok({ movie_results: [{ id: 331781 }] })],
          "/movie/331781": [ok({ id: 331781, title: "Amy", runtime: 128, imdb_id: "tt2870648" })],
        });
        expect(films[0]?.tmdb_id).toBe(331781);
      });

      it("is the match by the source's year, whatever its title", async () => {
        const { films } = await lookUp(
          { ...invite, year: 2026 },
          {
            ...search,
            ...found(950028),
            "/movie/950028": [
              ok({ id: 950028, runtime: 105, imdb_id: "tt14173636", release_date: "2026-06-25" }),
            ],
          },
        );
        expect(films[0]?.tmdb_id).toBe(950028);
      });

      // Paris, Texas listed with a typo'd imdb id: another film's.
      it("isn't the match when nothing ties it to the listing, nor is the title's film", async () => {
        const { films } = await lookUp(
          { ...listing("Paris, Texas"), imdb_id: "tt0087883" },
          {
            "/search/movie?query=Paris, Texas": [
              ok({ results: [result(655, "Paris, Texas", "1984-05-19")] }),
            ],
            "/movie/655": [ok({ id: 655, runtime: 147, imdb_id: "tt0087884" })],
            "/find/tt0087883": [ok({ movie_results: [{ id: 9 }] })],
            "/movie/9": [
              ok({ id: 9, title: "Babes in Toyland", runtime: 99, release_date: "1986-12-19" }),
            ],
          },
        );
        expect(films[0]?.tmdb_id).toBeUndefined();
      });

      it.each([
        ["none", found()],
        ["several", found(950028, 950029)],
      ])("isn't looked for further when TMDb has %s", async (_, find) => {
        const fetcher = fakeTmdb({ ...search, ...find, ...theInvite });
        const { films } = await enrich([invite], context(fetcher), { apiKey: "k" });
        expect(films[0]).toEqual({
          ...invite,
          enriched_at: NOW.toISOString(),
          tmdb_match_version: TMDB_MATCH_VERSION,
        });
        expect(paths(fetcher)).not.toContain("/3/movie/950028");
      });

      it("isn't taken when its details give another imdb id", async () => {
        const fetcher = fakeTmdb({
          ...search,
          ...found(950028),
          "/movie/950028": [ok({ id: 950028, runtime: 105, imdb_id: "tt0000002" })],
        });
        const { films } = await enrich([invite], context(fetcher), { apiKey: "k" });
        expect(films[0]?.tmdb_id).toBeUndefined();
      });

      it("isn't asked for when the search settles it, or the source gives no imdb id", async () => {
        const agreed = fakeTmdb({
          ...search,
          "/movie/3": [ok({ id: 3, runtime: 95, imdb_id: "tt14173636" })],
        });
        const unnamed = fakeTmdb(search);
        await enrich([invite], context(agreed), { apiKey: "k" });
        await enrich([listing("La invitación")], context(unnamed), { apiKey: "k" });
        for (const fetcher of [agreed, unnamed]) {
          expect(paths(fetcher).some((path) => path.startsWith("/3/find/"))).toBe(false);
        }
      });

      it("fails the lookup when the request fails, keeping a stale match", async () => {
        const stale: PreviousEnrichment = {
          title: "La invitación",
          tmdb_id: 950028,
          enriched_at: "2026-01-01T00:00:00Z",
          tmdb_match_version: TMDB_MATCH_VERSION,
        };
        const fetcher = fakeTmdb({ ...search, "/find/tt14173636": [{ status: 500 }] });
        const { films, stats } = await enrich([invite], context(fetcher), {
          apiKey: "k",
          previous: [stale],
          retry: { delaysMs: [] },
        });
        expect(films[0]).toEqual({ ...stale, showings: [] });
        expect(stats.tmdb_failure_count).toBe(1);
      });
    });
  });

  describe("a miss", () => {
    const routes = { "/search/movie?query=Mirall trencat": [ok({ results: [] })] };
    const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

    it("is stamped, reused for a day without a request, then looked up again", async () => {
      const fetcher = fakeTmdb(routes);
      const first = await enrich([listing("Mirall trencat")], context(fetcher), { apiKey: "k" });
      const stamp = { enriched_at: NOW.toISOString(), tmdb_match_version: TMDB_MATCH_VERSION };
      expect(first.films).toEqual([{ ...listing("Mirall trencat"), ...stamp }]);
      const requests = fetcher.urls.length;

      const next = (hours: number) =>
        enrich(
          [listing("Mirall trencat")],
          { ...context(fetcher), now: at(hours) },
          {
            apiKey: "k",
            previous: first.films,
          },
        );
      const reused = await next(24);
      expect(fetcher.urls).toHaveLength(requests);
      expect(reused.stats.tmdb_cache_hit_count).toBe(1);
      expect(reused.films).toEqual(first.films);

      await next(24.001);
      expect(fetcher.urls).toHaveLength(2 * requests);
    });

    it("gives way to a match under the same title", async () => {
      const miss = {
        title: "Dune",
        enriched_at: NOW.toISOString(),
        tmdb_match_version: TMDB_MATCH_VERSION,
      };
      const match = { ...miss, tmdb_id: 7 };
      for (const previous of [
        [miss, match],
        [match, miss],
      ]) {
        const { films } = await enrich([listing("Dune")], context(fakeTmdb({})), {
          apiKey: "k",
          previous,
        });
        expect(films[0]?.tmdb_id).toBe(7);
      }
    });
  });

  describe("a stale match looked up again", () => {
    const stale: PreviousEnrichment = {
      title: "Dune",
      tmdb_id: 7,
      english_title: "Dune",
      enriched_at: "2026-01-01T00:00:00Z",
      tmdb_match_version: TMDB_MATCH_VERSION - 1,
    };
    const nothing = { "/search/movie?query=Dune": [ok({ results: [] })] };

    it("gives way to a miss when the lookup finds nothing, which the next run reuses", async () => {
      const fetcher = fakeTmdb(nothing);
      const first = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [stale],
      });
      expect(first.films).toEqual([
        {
          ...listing("Dune"),
          enriched_at: NOW.toISOString(),
          tmdb_match_version: TMDB_MATCH_VERSION,
        },
      ]);

      const requests = fetcher.urls.length;
      const next = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: first.films,
      });
      expect(fetcher.urls).toHaveLength(requests);
      expect(next.stats.tmdb_cache_hit_count).toBe(1);
    });

    it("is kept, as it was, when the lookup fails", async () => {
      const down = fakeTmdb({ "/search/movie?query=Dune": [{ status: 500 }] });
      const { films, stats } = await enrich([listing("Dune")], context(down), {
        apiKey: "k",
        previous: [stale],
        retry: { delaysMs: [] },
      });
      expect(films).toEqual([{ ...stale, showings: [] }]);
      expect(stats.tmdb_failure_count).toBe(1);
    });

    describe("because it clashes with another film's", () => {
      const fresh: PreviousEnrichment = {
        ...stale,
        enriched_at: NOW.toISOString(),
        tmdb_match_version: TMDB_MATCH_VERSION,
      };
      const remake = {
        "/search/movie?query=Duna": [ok({ results: [{ id: 8, title: "Duna", genre_ids: [] }] })],
        "/movie/8": [ok({ id: 8, title: "Dune", runtime: 155 })],
      };
      const run = (routes: Record<string, Route[]>) =>
        enrich([listing("Dune"), listing("Duna")], context(fakeTmdb(routes)), {
          apiKey: "k",
          previous: [fresh],
          retry: { delaysMs: [] },
        });

      it("gives way to a miss when the lookup finds nothing", async () => {
        const { films } = await run({ ...remake, ...nothing });
        expect(films[0]).toEqual({
          ...listing("Dune"),
          enriched_at: NOW.toISOString(),
          tmdb_match_version: TMDB_MATCH_VERSION,
        });
      });

      it("waits unmatched when the lookup fails", async () => {
        const { films } = await run({ ...remake, "/search/movie?query=Dune": [{ status: 500 }] });
        expect(films[0]).toEqual(listing("Dune"));
      });
    });
  });

  describe("the default cap", () => {
    const knowsNothing = (): Fetcher & { searches: number } => {
      const fetcher = {
        searches: 0,
        get(url: string) {
          fetcher.searches++;
          const text = JSON.stringify({ results: [] });
          return Promise.resolve({ url, status: 200, contentType: "application/json", text });
        },
      };
      return fetcher;
    };
    const films = Array.from({ length: 300 }, (_, i) => listing(`Film ${i + 1}`));
    const other: PreviousEnrichment = {
      title: "Another film",
      enriched_at: NOW.toISOString(),
      tmdb_match_version: TMDB_MATCH_VERSION,
    };

    it.each([
      ["250 with no earlier results", [], 250],
      ["100 with some", [other], 100],
    ])("is %s", async (_, previous, lookups) => {
      const fetcher = knowsNothing();
      const { stats } = await enrich(films, context(fetcher), { apiKey: "k", previous });
      expect(fetcher.searches).toBe(lookups);
      expect(stats.tmdb_deferred_count).toBe(films.length - lookups);
    });

    it("still gives way to stopLookups on a cold start", async () => {
      const fetcher = knowsNothing();
      const { stats } = await enrich(films, context(fetcher), {
        apiKey: "k",
        stopLookups: () => fetcher.searches >= 120,
      });
      expect(fetcher.searches).toBe(120);
      expect(stats.tmdb_deferred_count).toBe(180);
    });
  });

  describe("over maxLookups", () => {
    it("keeps a stale match rather than dropping it", async () => {
      const fetcher = fakeTmdb(DUNE_ROUTES);
      const stale = { title: "Dune", tmdb_id: 7, enriched_at: "2026-01-01T00:00:00Z" };
      const { films, stats } = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [{ ...stale, tmdb_match_version: TMDB_MATCH_VERSION }],
        maxLookups: 0,
      });
      expect(fetcher.urls).toEqual([]);
      expect(films[0]).toMatchObject(stale);
      expect(stats.tmdb_deferred_count).toBe(1);
    });

    it("leaves a reused match that clashes unmatched until it can be looked up", async () => {
      const fetcher = fakeTmdb({
        "/search/movie?query=Cumbres borrascosas": [
          ok({ results: [{ id: 2, title: "Cumbres borrascosas", genre_ids: [] }] }),
        ],
        "/movie/2": [ok({ id: 2, title: "Wuthering Heights", runtime: 136 })],
      });
      const cached: PreviousEnrichment = {
        title: "Wuthering Heights",
        tmdb_id: 1,
        english_title: "Wuthering Heights",
        enriched_at: NOW.toISOString(),
        tmdb_match_version: TMDB_MATCH_VERSION,
      };
      const { films, stats } = await enrich(
        [listing("Wuthering Heights"), listing("Cumbres borrascosas")],
        context(fetcher),
        { apiKey: "k", previous: [cached], maxLookups: 1 },
      );
      expect(films.map((film) => film.tmdb_id)).toEqual([undefined, 2]);
      expect(films[0]).toEqual(listing("Wuthering Heights"));
      expect(stats).toMatchObject({ tmdb_deferred_count: 1, tmdb_cache_hit_count: 0 });
    });
  });

  describe("a match's details", () => {
    const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
    const lookedUp: PreviousEnrichment = {
      title: "Dune",
      tmdb_id: 7,
      director: "Denis Villeneuve",
      popularity: 12.5,
      enriched_at: hoursAgo(72),
      tmdb_match_version: TMDB_MATCH_VERSION,
    };
    const due = { ...lookedUp, details_at: hoursAgo(21) };
    const detail = { "/movie/7": [ok({ id: 7, title: "Dune", popularity: 85.5, vote_count: 12 })] };

    it("are refreshed with one request once 20 hours old, keeping the rest of the match", async () => {
      const fetcher = fakeTmdb(detail);
      const { films, stats } = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [due],
      });
      expect(fetcher.urls.map((url) => new URL(url).pathname)).toEqual(["/3/movie/7"]);
      expect(films).toEqual([
        {
          ...due,
          english_title: "Dune",
          popularity: 85.5,
          vote_count: 12,
          details_at: NOW.toISOString(),
          showings: [],
        },
      ]);
      expect(stats).toMatchObject({ tmdb_cache_hit_count: 1, tmdb_details_refreshed_count: 1 });
    });

    it.each([
      ["a refresh", { ...lookedUp, details_at: hoursAgo(19) }],
      ["the lookup, without a refresh since", { ...lookedUp, enriched_at: hoursAgo(19) }],
    ])("aren't refreshed within 20 hours of %s", async (_, previous) => {
      const fetcher = fakeTmdb(detail);
      const { films } = await enrich([listing("Dune")], context(fetcher), {
        apiKey: "k",
        previous: [previous],
      });
      expect(fetcher.urls).toEqual([]);
      expect(films).toEqual([{ ...previous, showings: [] }]);
    });

    it("wait until new films have been looked up", async () => {
      const fetcher = fakeTmdb({ ...detail, "/search/movie?query=Arrival": [ok({ results: [] })] });
      const { films } = await enrich([listing("Dune"), listing("Arrival")], context(fetcher), {
        apiKey: "k",
        previous: [due],
        maxLookups: 1,
      });
      expect(fetcher.urls.map((url) => new URL(url).pathname)).toEqual(["/3/search/movie"]);
      expect(films[0]).toEqual({ ...due, showings: [] });
    });

    it("stay due when the cap is spent or the request fails", async () => {
      const down = fakeTmdb({ "/movie/7": [{ status: 500 }] });
      for (const [fetcher, maxLookups] of [
        [fakeTmdb({}), 0],
        [down, 1],
      ] as const) {
        const { films } = await enrich([listing("Dune")], context(fetcher), {
          apiKey: "k",
          previous: [due],
          maxLookups,
          retry: { delaysMs: [] },
        });
        expect(films).toEqual([{ ...due, showings: [] }]);
      }
      expect(down.urls).toHaveLength(1);
    });
  });
});

describe("liveSources.enrich", () => {
  it("leaves the films as they are without an API key", async () => {
    const fetcher = fakeTmdb(DUNE_ROUTES);
    const { log, warnings } = captureLog();
    const films = [listing("Dune")];

    await expect(liveSources.enrich?.(films, context(fetcher, log), {})).resolves.toBe(films);

    expect(fetcher.urls).toEqual([]);
    expect(warnings).toEqual([{ event: "tmdb_enrichment_skipped", reason: "no TMDB_API_KEY" }]);
  });

  it("passes the lookup cap on", async () => {
    const fetcher = fakeTmdb(DUNE_ROUTES);
    await liveSources.enrich?.(
      [listing("Dune")],
      context(fetcher),
      { tmdbApiKey: "k" },
      {
        maxLookups: 0,
      },
    );
    expect(fetcher.urls).toEqual([]);
  });

  it("enriches with the configured key", async () => {
    const fetcher = fakeTmdb(DUNE_ROUTES);
    await liveSources.enrich?.([listing("Dune")], context(fetcher), { tmdbApiKey: "k" });
    expect(fetcher.urls.length).toBeGreaterThan(0);
  });
});
