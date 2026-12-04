/**
 * The refresh's first half, in the order that matters: collection, reconciliation, enrichment,
 * reconciliation again.
 *
 * 1. Collection reconciles on title: before enrichment no film from a site without imdb ids has one.
 * 2. Enrichment adds TMDb's metadata, `imdb_id` included.
 * 3. Reconciliation runs again so copies listed under titles that never normalize alike (a Spanish
 *    and an English title) merge on the imdb id TMDb gave them both.
 * 4. Showings whose source named only the language heard get their version from the film's.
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
import { countShowings, reconcile } from "./reconcile.ts";
import {
  enrichIfKeyed,
  type EnrichedFilm,
  type EnrichmentStats,
  type PreviousEnrichment,
} from "./tmdb.ts";
import type { CinemaStatus } from "./document.ts";
import type { PipelineContext, Provider } from "./types.ts";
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
  collectionDeadlineMs?: number;
}

/**
 * Every film the run drops is counted: `raw_movie_count - collection_merged_count -
 * post_enrichment_merged_count - unresolved_movie_count` is the number of films out.
 */
interface RefreshStats extends Partial<EnrichmentStats> {
  provider_success_count: number;
  provider_failure_count: number;
  provider_fallback_count: number;
  raw_movie_count: number;
  collection_merged_count: number;
  collected_movie_count: number;
  post_enrichment_merged_count: number;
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
  /**
   * The next refresh's `previousEnrichment`: every TMDb match and miss, taken before the second
   * reconciliation so a title it merges away still finds its match.
   */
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
  }: RefreshInput,
): Promise<Refreshed> {
  const started = timer.now();
  const previousFilms = Object.values(previousSnapshots).flatMap(({ films }) => films);
  const collection = await collect(
    providers,
    { ...ctx, previousFilms },
    {
      previousSnapshots,
      timer,
      ...(retry && { retry }),
      ...(collectionDeadlineMs !== undefined && { deadlineMs: collectionDeadlineMs }),
    },
  );
  const collected = reconcile(collection.films, { stage: "collection", log: ctx.log });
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
  const reconciled = reconcile(enriched, { stage: "post_enrichment", log: ctx.log });
  const films = resolveVersions(reconciled, ctx.log);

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
      post_enrichment_merged_count: enriched.length - reconciled.length,
      unresolved_movie_count: reconciled.length - films.length,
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
