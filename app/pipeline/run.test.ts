import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Listings } from "../shared/listings.ts";
import { CollectionError, type ProviderReport, type Timer } from "./collect.ts";
import type { Diagnose } from "./diagnostics.ts";
import { runArchive, unpackBundle, type UploadArchive } from "./archive.ts";
import { buildDocument } from "./document.ts";
import { reportPartialFailure } from "./errors.ts";
import type { Fetcher } from "./http.ts";
import { emfMetrics } from "./metrics.ts";
import { filmsOnly, sourceCinemas } from "./providers/support.ts";
import { englishCinemaBcnProvider } from "./providers/englishCinemaBcn.ts";
import { fakeModel, recordingLogger } from "./providers/testFetcher.ts";
import { collectAndEnrich, type Refreshed } from "./refresh.ts";
import { parseRegistry } from "./registry.ts";
import {
  ARCHIVE_RESERVE_MS,
  COLLECTION_RESERVE_MS,
  DocumentInvalidError,
  LOOKUP_RESERVE_MS,
  runRefresh,
  type RunInput,
} from "./run.ts";
import { readState } from "./state.ts";
import { DOCUMENT_KEY, STATE_KEY, type Store } from "./store.ts";
import { TMDB_MATCH_VERSION, type EnrichedFilm } from "./tmdb.ts";
import type { Provider } from "./types.ts";

const NOW = new Date("2026-11-24T05:00:00Z");
const HOUR = 3_600_000;

const info = (id: string, name: string, code: string) => ({
  id,
  name,
  short_name: name,
  chain: "Independent",
  code,
  neighborhood: "Gràcia",
  description: "Test cinema",
  address: `${name} street`,
  website_url: "https://example.test/",
  coverage: "full",
  maps_url: "https://example.test/maps",
  lat: 41.4,
  lng: 2.15,
  place_id: `ChIJ_test_place_${code}_0000`,
});

const registry = parseRegistry({
  Verdi: info("verdi", "Cines Verdi", "Ve"),
  Malda: info("malda", "Cinema Maldà", "Ma"),
});

const alien = (cinemas = ["Verdi"]): EnrichedFilm => ({
  title: "Alien",
  tmdb_id: 348,
  english_title: "Alien",
  original_lang: "en",
  enriched_at: NOW.toISOString(),
  tmdb_match_version: TMDB_MATCH_VERSION,
  showings: cinemas.map((cinema) => ({
    cinema,
    starts_at: "2026-11-25T20:00+01:00",
    version: "original",
    audio_lang: "en",
  })),
});

const fresh = (provider: string): ProviderReport => ({
  provider,
  source: "fresh",
  attempts: 1,
  duration_ms: 10,
  film_count: 1,
  showing_count: 1,
});

/** What collection and enrichment give at `now`: every registry cinema answered. */
function refreshed(now: Date, films: EnrichedFilm[]): Refreshed {
  const status = { checked_at: now.toISOString(), published_through: "2026-12-14" };
  return {
    films,
    providers: [fresh("verdi")],
    cinemaStatus: new Map([...registry.keys()].map((key) => [key, status])),
    stats: {
      provider_success_count: 1,
      provider_failure_count: 0,
      provider_fallback_count: 0,
      raw_movie_count: films.length,
      collection_merged_count: 0,
      collected_movie_count: films.length,
      unresolved_movie_count: 0,
    },
    snapshots: { verdi: { fetched_at: now.toISOString(), films } },
    enriched: films.map(({ title, tmdb_id, enriched_at }) => ({
      title,
      ...(tmdb_id !== undefined && { tmdb_id }),
      ...(enriched_at !== undefined && { enriched_at }),
      tmdb_match_version: TMDB_MATCH_VERSION,
    })),
  };
}

const noRequests: Fetcher = {
  get: (url) => Promise.reject(new Error(`unexpected request: ${url}`)),
};
const instant: Timer = { now: () => 0, sleep: () => Promise.resolve() };

interface Options {
  files?: Record<string, string>;
  collect?: typeof collectAndEnrich;
  build?: typeof buildDocument;
  /** `null`: none configured. */
  tmdbApiKey?: string | null;
  providers?: readonly Provider[];
  fetcher?: Fetcher;
  /** A write to a key in it fails, once. */
  failWrites?: Set<string>;
  archive?: RunInput["archive"];
}

function harness(options: Options = {}) {
  const files = new Map(Object.entries(options.files ?? {}));
  const reads: string[] = [];
  const writes: string[] = [];
  const store: Store = {
    read: (key) => {
      reads.push(key);
      return Promise.resolve(files.get(key));
    },
    write: (key, body) => {
      if (options.failWrites?.delete(key) === true) {
        return Promise.reject(new Error(`write to ${key} failed`));
      }
      writes.push(key);
      files.set(key, body);
      return Promise.resolve();
    },
  };
  const { log, events } = recordingLogger();
  const lines: string[] = [];
  const metrics = emfMetrics({ Trigger: "test" }, { write: (line) => lines.push(line) });
  const collect = vi.fn(
    options.collect ?? ((ctx) => Promise.resolve(refreshed(ctx.now, [alien()]))),
  );
  const build = vi.fn(options.build ?? buildDocument);
  const diagnose = vi.fn<Diagnose>((hosts) =>
    Promise.resolve({
      egress_ip: "203.0.113.7",
      host_ips: Object.fromEntries(hosts.map((host) => [host, ["198.51.100.1"]])),
    }),
  );
  let remainingMs = 300_000;
  const run = (now = NOW) =>
    runRefresh({
      store,
      log,
      metrics,
      fetcher: options.fetcher ?? noRequests,
      now,
      registry,
      config: () =>
        Promise.resolve(
          options.tmdbApiKey === null ? {} : { tmdbApiKey: options.tmdbApiKey ?? "k" },
        ),
      providers: () => options.providers ?? [],
      remainingMs: () => remainingMs,
      diagnose,
      collect,
      build,
      timer: instant,
      ...(options.archive && { archive: options.archive }),
    });
  return {
    files,
    reads,
    writes,
    collect,
    build,
    diagnose,
    run,
    setRemainingMs: (ms: number) => {
      remainingMs = ms;
    },
    /** Each run's metrics. */
    metrics: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
    event: (name: string) => events.findLast(({ event }) => event === name)?.fields,
  };
}

describe("runRefresh", () => {
  it("writes the state, then the document, which is valid", async () => {
    const h = harness();
    const summary = await h.run();

    expect(h.writes).toEqual([STATE_KEY, DOCUMENT_KEY]);
    const document = Listings.parse(JSON.parse(h.files.get(DOCUMENT_KEY) ?? ""));
    expect(document.films.map((film) => film.id)).toEqual(["348"]);
    const state = readState(h.files.get(STATE_KEY), recordingLogger().log);
    expect(state?.snapshots["verdi"]?.films.map((film) => film.title)).toEqual(["Alien"]);
    expect(state?.enrichment.map((film) => film.tmdb_id)).toEqual([348]);
    expect(state?.document.last_showing).toEqual({ "348": "2026-11-25T20:00+01:00" });
    expect(summary).toMatchObject({ film_count: 1, showing_count: 1 });
  });

  it("meters the model reader's summaries, and nothing of it without one", async () => {
    const feed = "https://listings.example.test/films";
    const page = "https://listings.example.test/m/alien";
    const fetcher: Fetcher = {
      get: (url) =>
        Promise.resolve({
          url,
          status: 200,
          contentType: url.startsWith(feed) ? "text/html" : "application/json",
          text:
            url === feed
              ? '<a class="film-card" data-title="Alien" href="/m/alien"></a>'
              : url === page
                ? "<h1>Alien</h1><h3>Cines Verdi</h3><a data-label='Wed 25 Nov 20:00'>20:00</a>"
                : '{"results":[]}',
        }),
    };
    const converse = fakeModel({
      title: "Alien",
      groups: [{ cinema: "Cines Verdi", date: "Wed 25 Nov", times: ["20:00"] }],
    });
    const english = englishCinemaBcnProvider({ feedUrl: feed, converse });
    const h = harness({ collect: collectAndEnrich, providers: [english], fetcher });
    await h.run();
    expect(converse.calls).toBe(1);
    expect(h.metrics()[0]).toMatchObject({
      ReaderPagesRead: 1,
      ReaderPagesRetried: 0,
      ReaderPagesUnresolved: 0,
      ReaderInputTokens: 100,
      ReaderOutputTokens: 10,
    });
    const without = harness();
    await without.run();
    expect(without.metrics()[0]).not.toHaveProperty("ReaderPagesRead");
  });

  it("meters the run", async () => {
    const h = harness();
    await h.run();
    expect(h.metrics()).toEqual([
      expect.objectContaining({
        Trigger: "test",
        RefreshSuccess: 1,
        FilmsPublished: 1,
        ShowingsPublished: 1,
        UnmatchedFilms: 0,
        ProviderDegraded: 0,
        ProviderPartialFailure: 0,
        CinemasEmptied: 0,
        TmdbIdChanged: 0,
        RefreshDurationMs: 0,
      }),
    ]);
    expect(h.metrics()[0]).not.toHaveProperty("RefreshFailure");
  });

  it("continues from the previous run's state and document", async () => {
    const h = harness();
    await h.run();
    const first = h.files.get(STATE_KEY);
    h.reads.length = 0;
    await h.run(new Date(NOW.getTime() + 6 * HOUR));

    const [, input] = h.collect.mock.calls[1] ?? [];
    const state = readState(first, recordingLogger().log);
    expect(input?.previousSnapshots).toEqual(state?.snapshots);
    expect(input?.previousEnrichment).toEqual(state?.enrichment);
    expect(h.build.mock.calls[1]?.[0].previous?.listings.generated_at).toBe(NOW.toISOString());
    expect(h.event("data_diff")).toMatchObject({ baseline: true, films_added: [] });
  });

  it("on a cold start, enriches from an empty cache and reads nothing outside v2/", async () => {
    const h = harness({ files: { "listings.json": "{}" } });
    await h.run();

    const [, input] = h.collect.mock.calls[0] ?? [];
    expect(input?.previousSnapshots).toBeUndefined();
    expect(input?.previousEnrichment).toEqual([]);
    expect(h.event("state_cold_start")).toEqual({ reason: "missing" });
    expect([...h.reads].sort()).toEqual([DOCUMENT_KEY, STATE_KEY]);
  });

  it("reads an invalid state as a cold start, and still carries the previous document", async () => {
    const h = harness();
    await h.run();
    h.files.set(STATE_KEY, "{ not json");
    await h.run(new Date(NOW.getTime() + 6 * HOUR));

    expect(h.event("state_cold_start")).toMatchObject({ reason: "invalid" });
    const [, input] = h.collect.mock.calls[1] ?? [];
    expect(input?.previousSnapshots).toBeUndefined();
    expect(h.build.mock.calls[1]?.[0].previous?.state).toEqual({
      last_showing: { "348": "2026-11-25T20:00+01:00" },
      listed_titles: { "348": ["Alien"] },
    });
    expect(h.writes).toEqual([STATE_KEY, DOCUMENT_KEY, STATE_KEY, DOCUMENT_KEY]);
  });

  it("after a failed document write, continues from the document it has", async () => {
    const cat = (tmdbId?: number): EnrichedFilm => ({
      title: "The Cat in the Hat",
      ...(tmdbId !== undefined && { tmdb_id: tmdbId, original_lang: "en" }),
      showings: [{ cinema: "Verdi", starts_at: "2026-11-27T20:00+01:00", version: "original" }],
    });
    const failWrites = new Set<string>();
    const h = harness({
      collect: (ctx) =>
        Promise.resolve(refreshed(ctx.now, [cat(ctx.now === NOW ? undefined : 1234)])),
      failWrites,
    });
    await h.run();
    failWrites.add(DOCUMENT_KEY);
    await expect(h.run(new Date(NOW.getTime() + 6 * HOUR))).rejects.toThrow();
    const ahead = readState(h.files.get(STATE_KEY), recordingLogger().log);
    await h.run(new Date(NOW.getTime() + 12 * HOUR));

    const [, input] = h.collect.mock.calls[2] ?? [];
    expect(input?.previousSnapshots).toEqual(ahead?.snapshots);
    expect(input?.previousEnrichment).toEqual(ahead?.enrichment);
    const document = Listings.parse(JSON.parse(h.files.get(DOCUMENT_KEY) ?? ""));
    expect(document.films.map(({ id, previous_ids }) => ({ id, previous_ids }))).toEqual([
      { id: "1234", previous_ids: ["the-cat-in-the-hat"] },
    ]);
  });

  it("writes nothing and fails, metered, when the document isn't valid", async () => {
    const h = harness({
      build: (input) => {
        const built = buildDocument(input);
        const [film] = built.listings.films;
        return { ...built, listings: { ...built.listings, films: [film, film] } } as never;
      },
    });
    await expect(h.run()).rejects.toThrow(DocumentInvalidError);

    expect(h.writes).toEqual([]);
    expect(JSON.stringify(h.event("document_invalid"))).toMatch(/duplicate film id/);
    expect(h.metrics()).toEqual([expect.objectContaining({ RefreshFailure: 1 })]);
    expect(h.metrics()[0]).not.toHaveProperty("RefreshSuccess");
  });

  it("writes nothing when the document stage throws", async () => {
    const h = harness({
      collect: (ctx) =>
        Promise.resolve({ ...refreshed(ctx.now, [alien()]), cinemaStatus: new Map() }),
    });
    await expect(h.run()).rejects.toThrow(DocumentInvalidError);
    expect(h.writes).toEqual([]);
    expect(h.metrics()).toEqual([expect.objectContaining({ RefreshFailure: 1 })]);
  });

  it("ends collection with the collection reserve left of the run's time", async () => {
    const h = harness();
    h.setRemainingMs(298_000);
    await h.run();
    expect(h.collect.mock.calls[0]?.[1].collectionDeadlineMs).toBe(298_000 - COLLECTION_RESERVE_MS);
  });

  it("stops starting TMDb lookups with less than the reserve left", async () => {
    const h = harness();
    await h.run();
    const stopLookups = h.collect.mock.calls[0]?.[1].stopLookups;
    h.setRemainingMs(LOOKUP_RESERVE_MS + 1000);
    expect(stopLookups?.()).toBe(false);
    h.setRemainingMs(LOOKUP_RESERVE_MS - 1000);
    expect(stopLookups?.()).toBe(true);
  });

  it("logs the data diff, and meters an emptied cinema and a changed TMDb id", async () => {
    const h = harness({
      collect: (ctx) =>
        Promise.resolve(
          ctx.now.getTime() === NOW.getTime()
            ? refreshed(ctx.now, [alien(["Verdi", "Malda"])])
            : refreshed(ctx.now, [{ ...alien(), tmdb_id: 126889 }]),
        ),
    });
    await h.run();
    await h.run(new Date(NOW.getTime() + 6 * HOUR));

    expect(h.event("data_diff")).toMatchObject({
      films_added: [],
      films_removed: [],
      showings_by_cinema: { verdi: [1, 1], malda: [1, 0] },
      cinemas_emptied: ["malda"],
      tmdb_id_changed: [{ title: "Alien", from: "348", to: "126889" }],
    });
    expect(h.metrics()[1]).toMatchObject({ CinemasEmptied: 1, TmdbIdChanged: 1 });
  });

  it("on a collection failure, logs the upstream diagnostics, meters it and writes nothing", async () => {
    const reports: ProviderReport[] = [
      { ...fresh("verdi"), source: "none", film_count: 0, showing_count: 0 },
      { ...fresh("secondary"), source: "none", film_count: 0, showing_count: 0 },
    ];
    const h = harness({
      collect: (ctx) => {
        ctx.log.warn("collection_failure", { provider: "verdi", host: "verdi.example.test" });
        ctx.log.warn("collection_failure", { provider: "secondary" });
        return Promise.reject(new CollectionError("All providers failed", reports));
      },
    });
    await expect(h.run()).rejects.toThrow(CollectionError);

    expect(h.diagnose).toHaveBeenCalledWith(["verdi.example.test"]);
    expect(h.event("upstream_diagnostics")).toEqual({
      providers: ["verdi", "secondary"],
      egress_ip: "203.0.113.7",
      host_ips: { "verdi.example.test": ["198.51.100.1"] },
    });
    expect(h.metrics()).toEqual([
      expect.objectContaining({ ProviderDegraded: 2, RefreshFailure: 1 }),
    ]);
    expect(h.writes).toEqual([]);
  });

  it("refuses to run without a TMDb key", async () => {
    const h = harness({ tmdbApiKey: null });
    await expect(h.run()).rejects.toThrow(/TMDb/);
    expect(h.collect).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });

  it("meters the providers' partial failures and lists their events, through the real stages", async () => {
    const verdi: Provider = {
      name: "verdi",
      fetch: (ctx) => {
        reportPartialFailure(ctx.log, "verdi", "pages", { failed: 2, total: 10 });
        const listed = [
          { film: alien(), kinds: [] },
          { film: { ...alien(), title: "The Royal Opera: Tosca" }, kinds: ["Opera y Ballet"] },
        ].map(({ film: { title, showings }, kinds }) => ({ film: { title, showings }, kinds }));
        const films = filmsOnly(listed, "verdi", ctx.log);
        return Promise.resolve({ films, cinemas: sourceCinemas(["Verdi"], listed, ctx.now) });
      },
    };
    const emptyTmdb: Fetcher = {
      get: (url) =>
        Promise.resolve({
          url,
          status: 200,
          contentType: "application/json",
          text: '{"results":[]}',
        }),
    };
    const h = harness({ collect: collectAndEnrich, providers: [verdi], fetcher: emptyTmdb });
    await h.run();

    expect(h.event("data_diff")).toMatchObject({
      unmatched_titles: ["Alien"],
      events_excluded: ["The Royal Opera: Tosca"],
    });
    expect(h.metrics()[0]).toMatchObject({ ProviderPartialFailure: 2, UnmatchedFilms: 1 });
    expect(h.writes).toEqual([STATE_KEY, DOCUMENT_KEY]);
  });

  describe("archive", () => {
    const PAGE = "https://cinema.example.test/film/alien";
    const verdi: Provider = {
      name: "verdi",
      fetch: async (ctx) => {
        const page = await ctx.fetcher.get(PAGE, { timeoutMs: 1 });
        ctx.archive?.page({ provider: "verdi", url: page.url, showtimes: [], outcome: "skipped" });
        const film = { title: "Alien", showings: alien().showings };
        return { films: [film], cinemas: sourceCinemas(["Verdi"], [{ film, kinds: [] }], ctx.now) };
      },
    };
    const fetcher: Fetcher = {
      get: (url) =>
        Promise.resolve(
          url.startsWith(PAGE)
            ? { url, status: 200, contentType: "text/html", text: "<h1>Alien</h1>" }
            : { url, status: 200, contentType: "application/json", text: '{"results":[]}' },
        ),
    };
    const archived = (options: Partial<Options> = {}) => {
      const upload = vi.fn<UploadArchive>(() => Promise.resolve());
      const h = harness({
        collect: collectAndEnrich,
        providers: [verdi],
        fetcher,
        archive: {
          start: (config) =>
            runArchive(fetcher, config, { runId: "run-1", trigger: "schedule", now: NOW }),
          upload,
        },
        ...options,
      });
      const unpacked = (): string => {
        const [key, body] = upload.mock.calls[0] ?? [];
        expect(key).toBe("runs/2026-11-24/0600-run-1.json.gz");
        const dir = mkdtempSync(join(tmpdir(), "archive-"));
        unpackBundle(body ?? new Uint8Array(), dir);
        return dir;
      };
      return { h, upload, unpacked };
    };

    it("uploads the providers' requests, not TMDb's, with each page", async () => {
      const { h, unpacked } = archived();
      await h.run();
      const dir = unpacked();
      const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
        url: string;
      }[];
      expect(manifest.map(({ url }) => url)).toEqual([PAGE]);
      const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as Record<
        string,
        unknown
      >;
      expect(run).toMatchObject({
        run_id: "run-1",
        trigger: "schedule",
        pages: [{ provider: "verdi", url: PAGE, outcome: "skipped" }],
      });
      expect(run).not.toHaveProperty("films");
      expect(h.event("archive_written")).toMatchObject({ pages: 1 });
    });

    it("uploads a failed run's archive too", async () => {
      const { h, upload } = archived({
        build: () => {
          throw new Error("broken");
        },
      });
      await expect(h.run()).rejects.toThrow(DocumentInvalidError);
      expect(upload).toHaveBeenCalledOnce();
    });

    it("logs a failed upload without failing the run", async () => {
      const { h, upload } = archived();
      upload.mockRejectedValueOnce(new Error("AccessDenied"));
      await expect(h.run()).resolves.toMatchObject({ film_count: 1 });
      expect(h.event("archive_failed")).toMatchObject({ error: "AccessDenied" });
    });

    it("is skipped with too little time left", async () => {
      const { h, upload } = archived();
      h.setRemainingMs(ARCHIVE_RESERVE_MS - 1);
      await h.run();
      expect(upload).not.toHaveBeenCalled();
      expect(h.event("archive_skipped")).toBeDefined();
    });
  });
});
