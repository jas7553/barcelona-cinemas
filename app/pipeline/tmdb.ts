/**
 * TMDb enrichment: each film's TMDb match and the metadata that comes with it (synopsis, rating,
 * popularity, runtime, genres, poster, trailer, director, cast). Per film: a search, then the
 * candidates' details or, failing those, TMDb's film for the source's imdb id, then the match's
 * videos and credits. A film TMDb can't match, or a lookup that fails, leaves the film as listed;
 * enrichment never throws.
 */
import { madridWallClock } from "../shared/madrid.ts";
import { FetchError, HttpError } from "./errors.ts";
import type { Fetcher } from "./http.ts";
import { foldTitle, normalizeTitle } from "./reconcile.ts";
import {
  backsStandIn,
  contradictsSource,
  exactMatches,
  inSpanishFirstRun,
  isFeatureLength,
  MAX_DETAIL_PROBES,
  mayBeTitled,
  nearYear,
  rankCandidates,
} from "./tmdb-rank.ts";
import {
  Credits,
  Detail,
  FindResponse,
  SearchResponse,
  tmdbMetadata,
  Videos,
  type SearchResult,
  type TmdbMetadata,
} from "./tmdb-schema.ts";
import type { PipelineContext, ScrapedFilm } from "./types.ts";

/**
 * Bump when the matching rules change, so matches made under the old rules are looked up again on
 * the next refresh rather than at their TTL.
 */
export const TMDB_MATCH_VERSION = 8;

const DEFAULT_ENRICH_TTL_DAYS = 7;
/** A film TMDb doesn't know yet may be added any day. */
const MISS_TTL_DAYS = 1;
/**
 * A match's details (popularity, votes) are fetched again, one request, once they're this old and
 * a run's lookups leave room. Under a day, so a refresh at the same hour the next day finds them
 * due whatever its start time.
 */
const DETAILS_TTL_HOURS = 20;

interface Enrichment extends TmdbMetadata {
  /** ISO-8601 instant of the lookup. */
  enriched_at: string;
  /** The `TMDB_MATCH_VERSION` the lookup was made under; absent reads as 1. */
  tmdb_match_version: number;
  /** ISO-8601 instant the match's TMDb details were last fetched; absent, `enriched_at`. */
  details_at: string;
}

/**
 * A film after enrichment. Every enrichment field is optional: a film not yet looked up has none,
 * one TMDb didn't match has only `enriched_at` and `tmdb_match_version`, and a reused or merged one
 * has whatever its sources had.
 */
export interface EnrichedFilm extends ScrapedFilm, Partial<Enrichment> {}

/** A film as an earlier enrichment left it; its showings don't matter. */
export type PreviousEnrichment = Omit<EnrichedFilm, "showings">;

export interface EnrichmentStats {
  tmdb_enriched_count: number;
  tmdb_reenriched_count: number;
  tmdb_cache_hit_count: number;
  tmdb_failure_count: number;
  /** Films left for a later run by `stopLookups`. */
  tmdb_deferred_count: number;
  tmdb_details_refreshed_count: number;
}

interface RetryPolicy {
  /** The wait before each retry; its length is the number of retries. */
  delaysMs: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

/** Two retries on a 5xx or no response: at once, then after 2 s. */
const TMDB_RETRY: RetryPolicy = { delaysMs: [0, 2000] };

export interface EnrichOptions {
  apiKey: string;
  /** Earlier results, matches and misses, reused while fresh and of the current match version. */
  previous?: readonly PreviousEnrichment[];
  /** A match's TTL; a miss's is at most a day. */
  ttlDays?: number;
  /**
   * Checked before each lookup with the number made so far, a details refresh counting as one:
   * once true, no more start and the films left wait for a later run.
   */
  stopLookups?: (made: number) => boolean;
  retry?: RetryPolicy;
}

const BASE_URL = "https://api.themoviedb.org/3";
const TIMEOUT_MS = 10_000;
const RETRY_STATUSES: ReadonlySet<number> = new Set([500, 502, 503, 504]);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorDetail(error: unknown): string {
  if (error instanceof HttpError) return `HTTP ${error.status}`;
  return error instanceof Error ? error.name : typeof error;
}

class TmdbClient {
  readonly #fetcher: Fetcher;
  readonly #apiKey: string;
  readonly #retry: RetryPolicy;

  constructor(fetcher: Fetcher, apiKey: string, retry: RetryPolicy) {
    this.#fetcher = fetcher;
    this.#apiKey = apiKey;
    this.#retry = retry;
  }

  async #get(path: string, params: Readonly<Record<string, string>> = {}): Promise<unknown> {
    const query = new URLSearchParams({ language: "en-US", api_key: this.#apiKey, ...params });
    const url = `${BASE_URL}${path}?${query.toString()}`;
    const { delaysMs, sleep = wait } = this.#retry;
    for (let attempt = 0; ; attempt++) {
      const delay = delaysMs[attempt];
      let response;
      try {
        response = await this.#fetcher.get(url, { timeoutMs: TIMEOUT_MS });
      } catch (error) {
        if (!(error instanceof FetchError) || delay === undefined) throw error;
        await sleep(delay);
        continue;
      }
      if (RETRY_STATUSES.has(response.status) && delay !== undefined) {
        await sleep(delay);
        continue;
      }
      // The key is in `url`: report the path only.
      if (response.status >= 400) throw new HttpError(response.status, `${BASE_URL}${path}`);
      return JSON.parse(response.text);
    }
  }

  async search(query: string, language = "en-US"): Promise<SearchResult[]> {
    const body = await this.#get("/search/movie", { query, language });
    return SearchResponse.parse(body).results;
  }

  /** TMDb's ids for the films with this imdb id. */
  async findByImdb(imdbId: string): Promise<number[]> {
    const body = await this.#get(`/find/${imdbId}`, { external_source: "imdb_id" });
    return FindResponse.parse(body).movie_results.map((result) => result.id);
  }

  async detail(id: number): Promise<Detail> {
    return Detail.parse(await this.#get(`/movie/${id}`, { append_to_response: "release_dates" }));
  }

  /** The body, or `undefined` when the request fails. */
  async optional(path: string, onError: (error: unknown) => void): Promise<unknown> {
    try {
      return await this.#get(path);
    } catch (error) {
      onError(error);
      return undefined;
    }
  }
}

/**
 * Listed titles the matcher gets wrong, by `normalizeTitle`, and their TMDb ids. For one-off
 * mismatches only: each pin also holds for any other film listed under that title.
 */
const PINNED_MATCHES: ReadonlyMap<string, number> = new Map([
  // SensaCine's Spanish title for the Wachowskis' film; TMDb's only exact "Matrix" is a 1998 short.
  ["matrix", 603],
]);

interface LookupResult {
  film: EnrichedFilm;
  enriched: boolean;
  failed: boolean;
}

/**
 * The TMDb match for a listed title, or `undefined`. When the search finds no film it trusts, the
 * source's imdb id names the film, if TMDb has exactly one with it.
 *
 * The source's imdb id overrules a title pick, a Spanish first run aside, and only a film it names
 * that answers to the listing is taken in its place: with none, there is no match.
 *
 * `knownTitle` is the English title an earlier match gave this listing. It's searched only when
 * the listed title names no film exactly, in English or Spanish: searching it first would repeat
 * an earlier wrong guess forever.
 */
async function findMatch(
  client: TmdbClient,
  film: ScrapedFilm,
  {
    today,
    knownTitle,
    ctx,
  }: { today: string; knownTitle: string | undefined; ctx: PipelineContext },
): Promise<TmdbMetadata | undefined> {
  const pinned = PINNED_MATCHES.get(normalizeTitle(film.title));
  if (pinned !== undefined)
    return metadataOf(client, pinned, await client.detail(pinned), film.title, ctx);
  let title = film.title;
  let results = await client.search(title);
  const searched = [results];
  if (exactMatches(title, results).length === 0) {
    // Probably a Spanish-titled listing. TMDb found these films by some translation of their title
    // but names them in English, so nothing says which one is meant. Named in Spanish, the film
    // whose title this is can be told from one that merely resembles it.
    const spanish = results.length > 0 ? await client.search(title, "es-ES") : [];
    searched.push(spanish);
    if (exactMatches(title, spanish).length > 0) {
      results = spanish;
    } else if (knownTitle && normalizeTitle(knownTitle) !== normalizeTitle(title)) {
      title = knownTitle;
      results = await client.search(knownTitle);
      searched.push(results);
    }
  }

  const { firstRun, ordered } = rankCandidates(title, results, { year: film.year, today });
  const details = new Map<number, Detail>();
  const detailOf = async (id: number): Promise<Detail> => {
    const known = details.get(id);
    if (known) return known;
    const detail = await client.detail(id);
    details.set(id, detail);
    return detail;
  };

  // Runtime and release dates are only in the detail, so each probe costs a request.
  let chosen: number | undefined;
  for (const candidate of firstRun) {
    const detail = await detailOf(candidate.id);
    if (inSpanishFirstRun(detail, today) && isFeatureLength(detail)) {
      chosen = candidate.id;
      break;
    }
  }
  if (chosen === undefined) {
    let pick: SearchResult | undefined;
    for (const candidate of ordered.slice(0, MAX_DETAIL_PROBES)) {
      pick ??= candidate;
      if (isFeatureLength(await detailOf(candidate.id))) {
        pick = candidate;
        break;
      }
    }
    if (pick !== undefined) {
      const detail = await detailOf(pick.id);
      const sameTitle = exactMatches(title, results).length > 0;
      // The source's imdb id overrules any pick but a first run: a provider has tagged a remake's
      // preview with the original's id.
      const overruled = contradictsSource(detail, film.imdb_id);
      if (!overruled && (sameTitle || backsStandIn(pick, detail, today))) chosen = pick.id;
    }
  }
  // A source's imdb id may be wrong, so the film it names must answer to the listing: by its title,
  // by another a search for it found it under (a translation, say), or by year.
  const answersToListing = (detail: Detail): boolean =>
    [film.title, knownTitle].some((t) => t !== undefined && mayBeTitled(t, detail)) ||
    searched.some((found) => found.some((result) => result.id === detail.id)) ||
    nearYear(detail.release_date, film.year);
  if (chosen === undefined && film.imdb_id !== undefined) {
    const found = await client.findByImdb(film.imdb_id);
    const only = found.length === 1 ? found[0] : undefined;
    if (only !== undefined) {
      const detail = await detailOf(only);
      if (!contradictsSource(detail, film.imdb_id) && answersToListing(detail)) chosen = only;
    }
  }
  if (chosen === undefined) return undefined;
  return metadataOf(client, chosen, await detailOf(chosen), title, ctx);
}

/** Film `id`'s metadata from its `detail`, with its trailer and credits. */
async function metadataOf(
  client: TmdbClient,
  id: number,
  detail: Detail,
  title: string,
  ctx: PipelineContext,
): Promise<TmdbMetadata | undefined> {
  const warn = (part: string) => (error: unknown) => {
    ctx.log.warn("tmdb_fetch_failed", { title, part, error: errorDetail(error) });
  };
  const videos = Videos.safeParse(await client.optional(`/movie/${id}/videos`, warn("videos")));
  const credits = Credits.safeParse(await client.optional(`/movie/${id}/credits`, warn("credits")));
  return tmdbMetadata(detail, videos.data, credits.data);
}

async function lookUp(
  client: TmdbClient,
  film: ScrapedFilm,
  ctx: PipelineContext,
  knownTitle?: string,
): Promise<LookupResult> {
  let metadata;
  try {
    metadata = await findMatch(client, film, {
      today: madridWallClock(ctx.now).date,
      knownTitle,
      ctx,
    });
  } catch (error) {
    ctx.log.warn("tmdb_lookup_failed", { title: film.title, error: errorDetail(error) });
    return { film, enriched: false, failed: true };
  }
  const stamp = { enriched_at: ctx.now.toISOString(), tmdb_match_version: TMDB_MATCH_VERSION };
  if (metadata === undefined)
    return { film: { ...film, ...stamp }, enriched: false, failed: false };
  // TMDb's imdb id and year replace the source's, unless TMDb has none.
  return { film: { ...film, ...metadata, ...stamp }, enriched: true, failed: false };
}

/** `film` with its TMDb details fetched again, or `undefined` when that fails. */
async function refreshDetails(
  client: TmdbClient,
  film: EnrichedFilm & { tmdb_id: number },
  ctx: PipelineContext,
): Promise<EnrichedFilm | undefined> {
  let metadata;
  try {
    metadata = tmdbMetadata(await client.detail(film.tmdb_id), undefined, undefined);
  } catch (error) {
    ctx.log.warn("tmdb_fetch_failed", {
      title: film.title,
      part: "details",
      error: errorDetail(error),
    });
    return undefined;
  }
  if (metadata?.tmdb_id !== film.tmdb_id) return undefined;
  return { ...film, ...metadata, details_at: ctx.now.toISOString() };
}

/** An offset-less instant is read as UTC. */
function parseInstant(value: string): number {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const zoned = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(value);
  return Date.parse(dateOnly || zoned ? value : `${value}Z`);
}

function detailsDue(film: EnrichedFilm, now: Date): boolean {
  const fetchedAt = parseInstant(film.details_at ?? film.enriched_at ?? "");
  return Number.isNaN(fetchedAt) || now.getTime() - fetchedAt > DETAILS_TTL_HOURS * HOUR_MS;
}

function isFresh(
  previous: PreviousEnrichment,
  now: Date,
  ttlDays: number,
): previous is PreviousEnrichment & { enriched_at: string } {
  if ((previous.tmdb_match_version ?? 1) < TMDB_MATCH_VERSION) return false;
  if (!previous.enriched_at) return false;
  const enrichedAt = parseInstant(previous.enriched_at);
  const ttl = previous.tmdb_id === undefined ? Math.min(ttlDays, MISS_TTL_DAYS) : ttlDays;
  return !Number.isNaN(enrichedAt) && now.getTime() - enrichedAt <= ttl * DAY_MS;
}

/**
 * Finds a film's earlier result by imdb id, else by its listed or English title, unless that
 * result carries a different imdb id from the film's: a namesake is left to findMatch. Under one
 * key, a match wins over a miss.
 *
 * Titles are folded, not normalized as reconciliation does: the quotes in '"Wuthering Heights"'
 * (2026) are all that tell it from an earlier match for "Wuthering Heights" (1992).
 */
function previousIndex(
  previous: readonly PreviousEnrichment[],
): (film: ScrapedFilm) => PreviousEnrichment | undefined {
  const byImdb = new Map<string, PreviousEnrichment>();
  const byTitle = new Map<string, PreviousEnrichment>();
  const put = (index: Map<string, PreviousEnrichment>, key: string, film: PreviousEnrichment) => {
    if (film.tmdb_id !== undefined || index.get(key)?.tmdb_id === undefined) index.set(key, film);
  };
  for (const film of previous) {
    if (film.imdb_id) put(byImdb, film.imdb_id, film);
    // The English title too: another provider's Spanish-titled listing may hold the match.
    if (film.english_title) put(byTitle, foldTitle(film.english_title), film);
  }
  for (const film of previous) put(byTitle, foldTitle(film.title), film);
  return (film) => {
    const byId = film.imdb_id ? byImdb.get(film.imdb_id) : undefined;
    if (byId) return byId;
    const hit = byTitle.get(foldTitle(film.title));
    if (hit?.imdb_id && film.imdb_id && hit.imdb_id !== film.imdb_id) return undefined;
    return hit;
  };
}

function englishKey(film: EnrichedFilm): string {
  return normalizeTitle(film.english_title ?? film.title);
}

/** Indexes of the films whose English title another matched film shares. */
function namesakeClashes(films: readonly EnrichedFilm[]): Set<number> {
  const idsByTitle = new Map<string, Set<number>>();
  for (const film of films) {
    if (film.tmdb_id === undefined) continue;
    const key = englishKey(film);
    idsByTitle.set(key, (idsByTitle.get(key) ?? new Set()).add(film.tmdb_id));
  }
  const clashes = new Set<number>();
  for (const [index, film] of films.entries()) {
    if (film.tmdb_id !== undefined && (idsByTitle.get(englishKey(film))?.size ?? 0) > 1) {
      clashes.add(index);
    }
  }
  return clashes;
}

/**
 * Each film with its TMDb metadata, in input order. An earlier result, match or miss, is reused
 * while fresh. A stale match is kept rather than lost when its lookup fails or is stopped by
 * `stopLookups`; a lookup that finds nothing replaces it with a miss. Logs `tmdb_enrichment_summary`.
 */
export async function enrich(
  films: readonly ScrapedFilm[],
  ctx: PipelineContext,
  {
    apiKey,
    previous = [],
    ttlDays = DEFAULT_ENRICH_TTL_DAYS,
    stopLookups = () => false,
    retry = TMDB_RETRY,
  }: EnrichOptions,
): Promise<{ films: EnrichedFilm[]; stats: EnrichmentStats }> {
  const client = new TmdbClient(ctx.fetcher, apiKey, retry);
  const findPrevious = previousIndex(previous);
  const stats: EnrichmentStats = {
    tmdb_enriched_count: 0,
    tmdb_reenriched_count: 0,
    tmdb_cache_hit_count: 0,
    tmdb_failure_count: 0,
    tmdb_deferred_count: 0,
    tmdb_details_refreshed_count: 0,
  };
  let made = 0;
  let stopped = false;
  const outOfLookups = (): boolean => {
    if (!stopped && stopLookups(made)) {
      stopped = true;
      ctx.log.warn("tmdb_lookups_stopped", { lookups_made: made });
    }
    return stopped;
  };
  const lookUpCounted = async (film: ScrapedFilm, knownTitle?: string): Promise<LookupResult> => {
    made++;
    const result = await lookUp(client, film, ctx, knownTitle);
    if (result.enriched) stats.tmdb_enriched_count++;
    if (result.failed) stats.tmdb_failure_count++;
    return result;
  };

  const enriched: EnrichedFilm[] = [];
  const reused = new Set<number>();
  for (const [index, film] of films.entries()) {
    const earlier = findPrevious(film);
    const match = earlier?.tmdb_id === undefined ? undefined : earlier;
    const kept = match ? { ...match, showings: film.showings } : film;
    if (earlier && isFresh(earlier, ctx.now, ttlDays)) {
      reused.add(index);
      const { enriched_at } = earlier;
      enriched.push(
        match ? kept : { ...film, enriched_at, tmdb_match_version: TMDB_MATCH_VERSION },
      );
      continue;
    }
    if (outOfLookups()) {
      stats.tmdb_deferred_count++;
      enriched.push(kept);
      continue;
    }
    if (match) stats.tmdb_reenriched_count++;
    const result = await lookUpCounted(film, earlier?.english_title);
    enriched.push(result.failed && match ? kept : result.film);
  }

  // A reused match can be stale (a classic matched before its remake was listed) or reached
  // through a provider's wrong imdb id. Either shows up as two films sharing an English title, so
  // those are looked up again by their listed title, as if nothing had been reused. Once stopped,
  // or when the lookup fails, such a film waits unmatched: a wrong match is worse than none.
  const clashes = namesakeClashes(enriched);
  for (const index of [...reused].filter((i) => clashes.has(i)).sort((a, b) => a - b)) {
    const film = films[index];
    if (film === undefined) continue;
    reused.delete(index);
    if (outOfLookups()) {
      stats.tmdb_deferred_count++;
      enriched[index] = film;
      continue;
    }
    stats.tmdb_reenriched_count++;
    const result = await lookUpCounted(film);
    enriched[index] = result.failed ? film : result.film;
  }
  stats.tmdb_cache_hit_count = reused.size;

  for (const index of reused) {
    const film = enriched[index];
    if (film?.tmdb_id === undefined || !detailsDue(film, ctx.now)) continue;
    if (outOfLookups()) break;
    made++;
    const refreshed = await refreshDetails(client, { ...film, tmdb_id: film.tmdb_id }, ctx);
    if (refreshed) {
      enriched[index] = refreshed;
      stats.tmdb_details_refreshed_count++;
    } else {
      stats.tmdb_failure_count++;
    }
  }

  ctx.log.info("tmdb_enrichment_summary", { movie_count: films.length, ...stats });
  return { films: enriched, stats };
}

/** `enrich` when there's an API key; without one, `films` as they are, and a warning. */
export async function enrichIfKeyed(
  films: readonly ScrapedFilm[],
  ctx: PipelineContext,
  { apiKey, ...options }: Omit<EnrichOptions, "apiKey"> & { apiKey: string | undefined },
): Promise<{ films: readonly EnrichedFilm[]; stats?: EnrichmentStats }> {
  if (apiKey === undefined) {
    ctx.log.warn("tmdb_enrichment_skipped", { reason: "no TMDB_API_KEY" });
    return { films };
  }
  return enrich(films, ctx, { ...options, apiKey });
}
