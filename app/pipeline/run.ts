/**
 * One production refresh, storage included: the previous run's document and state are read, the
 * sources collected and enriched, the v2 document built and validated, and the state then the
 * document written. Logs a `data_diff` against the previous document and meters the run.
 */
import { z } from "zod";
import { Listings } from "../shared/listings.ts";
import type { RunArchive, UploadArchive } from "./archive.ts";
import { CollectionError, realTimer, type ProviderReport, type Timer } from "./collect.ts";
import type { Diagnose } from "./diagnostics.ts";
import { diffDocuments } from "./diff.ts";
import { buildDocument, cinemaFacts, stateFromDocument } from "./document.ts";
import type { Fetcher } from "./http.ts";
import type { Logger, LogFields } from "./log.ts";
import type { MetricName, Metrics } from "./metrics.ts";
import { collectAndEnrich, type RefreshInput } from "./refresh.ts";
import type { CinemaRegistry } from "./registry.ts";
import type { SourceConfig } from "./sources.ts";
import { readDocument, readState, serializeState } from "./state.ts";
import { DOCUMENT_KEY, STATE_KEY, type Store } from "./store.ts";
import type { Provider } from "./types.ts";

/**
 * No TMDb lookup starts with less than this left of the run's time limit. A lookup already running
 * can take about a minute when TMDb is slow (about six requests, each up to 10 s, and a failing one
 * 32 s with its retries); the rest is the build, the validation and the writes, a few seconds.
 */
export const LOOKUP_RESERVE_MS = 120_000;

/**
 * Collection ends with this left of the run's time limit, so a slow source leaves TMDb lookups time
 * before `LOOKUP_RESERVE_MS`.
 */
export const COLLECTION_RESERVE_MS = 150_000;

/** The archive is skipped with less than this left: building and uploading it takes a few seconds. */
export const ARCHIVE_RESERVE_MS = 15_000;

export interface RunInput {
  store: Store;
  log: Logger;
  metrics: Metrics;
  fetcher: Fetcher;
  now: Date;
  registry: CinemaRegistry;
  /** The sources' URLs and the TMDb key, which the run can't do without. */
  config: () => Promise<SourceConfig>;
  providers: (config: SourceConfig) => readonly Provider[];
  /** Time left before the run's limit, in ms. */
  remainingMs: () => number;
  diagnose: Diagnose;
  /** Keeps the providers' pages and the model's readings; see `archive.ts`. */
  archive?: { start: (config: SourceConfig) => RunArchive; upload: UploadArchive };
  collect?: typeof collectAndEnrich;
  build?: typeof buildDocument;
  timer?: Timer;
  retry?: RefreshInput["retry"];
}

interface RunSummary {
  generated_at: string;
  film_count: number;
  showing_count: number;
  duration_ms: number;
}

/** The document couldn't be built, or isn't valid: nothing is written. */
export class DocumentInvalidError extends Error {
  override readonly name = "DocumentInvalidError";
}

/** What the run learns from the pipeline's own log events, which carry it already. */
interface Observed {
  eventsExcluded: string[];
  partialFailures: number;
  /** Hosts named by provider failures; a secret source's never are. */
  upstreamHosts: Set<string>;
  /** The model reader's counts, summed over providers. */
  reader: Map<MetricName, number>;
}

/** `reader_summary` fields and the metric each adds to. */
const READER_METRICS: readonly (readonly [string, MetricName])[] = [
  ["read", "ReaderPagesRead"],
  ["retried", "ReaderPagesRetried"],
  ["unresolved", "ReaderPagesUnresolved"],
  ["input_tokens", "ReaderInputTokens"],
  ["output_tokens", "ReaderOutputTokens"],
  ["differences", "ReaderShadowDifferences"],
];

const UPSTREAM_EVENTS: ReadonlySet<string> = new Set([
  "collection_failure",
  "provider_retry",
  "provider_zero_result",
]);

function observing(log: Logger, observed: Observed): Logger {
  const note = (event: string, fields: LogFields = {}): void => {
    const { titles, failed_count, host } = fields;
    if (event === "events_excluded" && Array.isArray(titles)) {
      observed.eventsExcluded.push(...titles.filter((t): t is string => typeof t === "string"));
    }
    if (event === "provider_partial_failure" && typeof failed_count === "number") {
      observed.partialFailures += failed_count;
    }
    if (UPSTREAM_EVENTS.has(event) && typeof host === "string") observed.upstreamHosts.add(host);
    if (event === "reader_summary") {
      for (const [field, metric] of READER_METRICS) {
        const value = fields[field];
        if (typeof value === "number") {
          observed.reader.set(metric, (observed.reader.get(metric) ?? 0) + value);
        }
      }
    }
  };
  return {
    info: (event, fields) => {
      note(event, fields);
      log.info(event, fields);
    },
    warn: (event, fields) => {
      note(event, fields);
      log.warn(event, fields);
    },
    error: (event, fields) => {
      note(event, fields);
      log.error(event, fields);
    },
  };
}

function issueList(error: unknown): string[] {
  if (!(error instanceof z.ZodError))
    return [error instanceof Error ? error.message : String(error)];
  return error.issues.slice(0, 10).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
}

/** Never fails the run, and never logs what the archive holds. */
async function storeArchive(
  archive: RunArchive,
  upload: UploadArchive,
  remainingMs: () => number,
  log: Logger,
): Promise<void> {
  const remaining_ms = remainingMs();
  if (remaining_ms < ARCHIVE_RESERVE_MS) {
    log.warn("archive_skipped", { remaining_ms });
    return;
  }
  try {
    const { key, body, pages } = archive.bundle();
    await upload(key, body, AbortSignal.timeout(ARCHIVE_RESERVE_MS - 5_000));
    log.info("archive_written", { key, bytes: body.byteLength, pages });
  } catch (error) {
    log.warn("archive_failed", {
      error_type: error instanceof Error ? error.name : typeof error,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function runRefresh(input: RunInput): Promise<RunSummary> {
  const { store, metrics, now, registry, timer = realTimer } = input;
  const { collect = collectAndEnrich, build = buildDocument } = input;
  const started = timer.now();
  const observed: Observed = {
    eventsExcluded: [],
    partialFailures: 0,
    upstreamHosts: new Set(),
    reader: new Map(),
  };
  const log = observing(input.log, observed);
  let archive: RunArchive | undefined;

  function invalid(error: unknown): never {
    log.error("document_invalid", { issues: issueList(error) });
    throw new DocumentInvalidError("the document isn't valid; nothing written", { cause: error });
  }

  const reportProviders = async (reports: readonly ProviderReport[]): Promise<void> => {
    const degraded = reports.filter(({ source }) => source !== "fresh");
    metrics.add("ProviderDegraded", degraded.length);
    metrics.add("ProviderPartialFailure", observed.partialFailures);
    for (const [metric, value] of observed.reader) metrics.add(metric, value);
    if (degraded.length === 0) return;
    const hosts = [...observed.upstreamHosts].sort();
    log.warn("upstream_diagnostics", {
      providers: degraded.map(({ provider }) => provider),
      ...(await input.diagnose(hosts)),
    });
  };

  try {
    const config = await input.config();
    if (config.tmdbApiKey === undefined) {
      // Without matches every film's id would turn into a slug.
      throw new Error("no TMDb API key: refusing to publish unmatched films");
    }
    archive = input.archive?.start(config);
    const [stateText, documentText] = await Promise.all([
      store.read(STATE_KEY),
      store.read(DOCUMENT_KEY),
    ]);
    const state = readState(stateText, log);
    const previousDocument = readDocument(documentText, log);
    const ctx = { fetcher: input.fetcher, now, registry, log };
    const refreshed = await collect(ctx, {
      providers: input.providers(config),
      ...(state && { previousSnapshots: state.snapshots }),
      previousEnrichment: state?.enrichment ?? [],
      tmdbApiKey: config.tmdbApiKey,
      stopLookups: () => input.remainingMs() < LOOKUP_RESERVE_MS,
      collectionDeadlineMs: Math.max(0, input.remainingMs() - COLLECTION_RESERVE_MS),
      timer,
      ...(input.retry && { retry: input.retry }),
      ...(archive && { providerFetcher: archive.fetcher, archive: archive.sink }),
    }).catch(async (error: unknown) => {
      if (error instanceof CollectionError) await reportProviders(error.providers);
      throw error;
    });
    await reportProviders(refreshed.providers);
    archive?.films(
      Object.fromEntries(
        refreshed.providers.flatMap(({ provider, source }) => {
          const films = refreshed.snapshots[provider]?.films;
          return source === "fresh" && films ? [[provider, films]] : [];
        }),
      ),
    );

    const previous = previousDocument && {
      listings: previousDocument,
      state: stateFromDocument(previousDocument, state?.document),
    };
    let built: ReturnType<typeof buildDocument>;
    try {
      built = build({
        now,
        cinemas: cinemaFacts(registry),
        cinemaStatus: refreshed.cinemaStatus,
        films: refreshed.films,
        ...(previous && { previous }),
      });
    } catch (error) {
      invalid(error);
    }
    const parsed = Listings.safeParse(built.listings);
    if (!parsed.success) invalid(parsed.error);
    const listings = parsed.data;

    const answered = new Set(
      [...refreshed.cinemaStatus].flatMap(([key, { checked_at }]) => {
        const id = registry.get(key)?.id;
        return id !== undefined && checked_at === now.toISOString() ? [id] : [];
      }),
    );
    const diff = diffDocuments(previousDocument, listings, {
      answered,
      eventsExcluded: observed.eventsExcluded,
    });
    log.info("data_diff", { ...diff });

    await store.write(
      STATE_KEY,
      serializeState({
        snapshots: refreshed.snapshots,
        enrichment: refreshed.enriched,
        document: built.state,
      }),
    );
    await store.write(DOCUMENT_KEY, JSON.stringify(listings));

    const showingFilms = listings.films.filter((film) => film.showings.length > 0);
    const summary: RunSummary = {
      generated_at: listings.generated_at,
      film_count: showingFilms.length,
      showing_count: showingFilms.reduce((sum, film) => sum + film.showings.length, 0),
      duration_ms: Math.round(timer.now() - started),
    };
    metrics.add("RefreshSuccess", 1);
    metrics.add("RefreshDurationMs", summary.duration_ms);
    metrics.add("FilmsPublished", summary.film_count);
    metrics.add("ShowingsPublished", summary.showing_count);
    metrics.add("UnmatchedFilms", diff.unmatched_titles.length);
    metrics.add("CinemasEmptied", diff.cinemas_emptied.length);
    metrics.add("TmdbIdChanged", diff.tmdb_id_changed.length);
    log.info("refresh_summary", {
      ...summary,
      ended_film_count: listings.films.length - showingFilms.length,
      ...refreshed.stats,
    });
    return summary;
  } catch (error) {
    metrics.add("RefreshFailure", 1);
    log.error("refresh_failed", {
      error_type: error instanceof Error ? error.name : typeof error,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    metrics.flush();
    if (archive && input.archive) {
      await storeArchive(archive, input.archive.upload, input.remainingMs, log);
    }
  }
}
