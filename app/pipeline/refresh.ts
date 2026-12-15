/**
 * The refresh's first half, in the order that matters: collection, reconciliation, enrichment.
 *
 * 1. Collection reconciles on imdb id and title, so each film is looked up on TMDb once.
 * 2. Enrichment adds TMDb's metadata. Copies listed under titles that never normalize alike (a
 *    Spanish and an English title) come out with one TMDb id; the document groups them.
 * 3. Showings whose source named only the language heard get their version from the film's.
 *
 * No storage here: the previous refresh's snapshots and enrichment come in, the next refresh's go
 * out.
 */
import {
  collect,
  realTimer,
  type ProviderReport,
  type ProviderSnapshot,
  type ProviderSnapshots,
  type RetryPolicy,
  type Timer,
} from "./collect.ts";
import { placeSensacineVerdiSessions } from "./providers/verdi.ts";
import { countShowings, reconcile } from "./reconcile.ts";
import {
  enrichIfKeyed,
  type EnrichedFilm,
  type EnrichmentStats,
  type PreviousEnrichment,
} from "./tmdb.ts";
import type { CinemaStatus } from "./document.ts";
import type { Fetcher } from "./http.ts";
import type { ArchiveSink, PipelineContext, Provider } from "./types.ts";
import { resolveVersions } from "./versions.ts";

export interface RefreshInput {
  providers: readonly Provider[];
  previousSnapshots?: ProviderSnapshots;
  previousEnrichment?: readonly PreviousEnrichment[];
  /** Without one, enrichment is skipped and the films go on as listed. */
  tmdbApiKey?: string | undefined;
  /** See `EnrichOptions.stopLookups`. */
  stopLookups?: () => boolean;
  retry?: RetryPolicy;
  timer?: Timer;
  /** See `CollectOptions.deadlineMs`. */
  collectionDeadlineMs: number;
  /** The providers' fetcher, when not `ctx.fetcher`, which TMDb lookups use regardless. */
  providerFetcher?: Fetcher;
  archive?: ArchiveSink;
}

/**
 * Every film the run drops is counted: `raw_movie_count - collection_merged_count -
 * unresolved_movie_count` is the number of films out.
 */
interface RefreshStats extends Partial<EnrichmentStats> {
  provider_success_count: number;
  provider_failure_count: number;
  provider_fallback_count: number;
  raw_movie_count: number;
  collection_merged_count: number;
  collected_movie_count: number;
  /** Films whose every showing needed a version TMDb couldn't settle. */
  unresolved_movie_count: number;
}

export interface Refreshed {
  films: EnrichedFilm[];
  providers: ProviderReport[];
  cinemaStatus: Map<string, CinemaStatus>;
  stats: RefreshStats;
  /** The next refresh's `previousSnapshots`. */
  snapshots: Record<string, ProviderSnapshot>;
  /** The next refresh's `previousEnrichment`: every TMDb match and miss. */
  enriched: PreviousEnrichment[];
}

/** Throws `CollectionError` when no provider gave fresh films; see `collect`. */
export async function collectAndEnrich(
  ctx: PipelineContext,
  {
    providers,
    previousSnapshots = {},
    previousEnrichment = [],
    tmdbApiKey,
    stopLookups,
    retry,
    timer = realTimer,
    collectionDeadlineMs,
    providerFetcher,
    archive,
  }: RefreshInput,
): Promise<Refreshed> {
  const started = timer.now();
  const previousFilms = Object.values(previousSnapshots).flatMap(({ films }) => films);
  const providerCtx = {
    ...ctx,
    ...(providerFetcher && { fetcher: providerFetcher }),
    ...(archive && { archive }),
    previousFilms,
  };
  const collection = await placeSensacineVerdiSessions(
    await collect(providers, providerCtx, {
      previousSnapshots,
      timer,
      ...(retry && { retry }),
      deadlineMs: collectionDeadlineMs,
    }),
    providerCtx,
  );
  const collected = reconcile(collection.films, ctx.log);
  const reports = collection.providers;
  const failed = reports.filter(({ failure }) => failure !== undefined).length;
  const fallbacks = reports.filter(({ source }) => source === "fallback").length;
  ctx.log.info("collection_summary", {
    provider_count: reports.length - failed,
    failed_provider_count: failed,
    fallback_provider_count: fallbacks,
    duration_ms: Math.round(timer.now() - started),
    movie_count: collected.length,
    showtime_count: countShowings(collected),
  });

  const { films: enriched, stats: enrichment } = await enrichIfKeyed(collected, ctx, {
    apiKey: tmdbApiKey,
    previous: previousEnrichment,
    ...(stopLookups && { stopLookups }),
  });
  const films = resolveVersions(enriched, ctx.log);

  return {
    films,
    providers: reports,
    cinemaStatus: collection.cinemaStatus,
    stats: {
      provider_success_count: reports.length - failed,
      provider_failure_count: failed,
      provider_fallback_count: fallbacks,
      raw_movie_count: collection.films.length,
      collection_merged_count: collection.films.length - collected.length,
      collected_movie_count: collected.length,
      unresolved_movie_count: enriched.length - films.length,
      ...enrichment,
    },
    snapshots: collection.snapshots,
    enriched: enriched.flatMap((film) =>
      film.tmdb_id === undefined && film.enriched_at === undefined
        ? []
        : [{ ...film, showings: [] }],
    ),
  };
}
