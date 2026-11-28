/**
 * Which TMDb search result a listed title is. Precision first: a wrong match is worse than none,
 * since an unmatched film is still listed under its own title.
 */
import { addDays, isCalendarDay } from "../shared/madrid.ts";
import { normalizeTitle } from "./reconcile.ts";
import type { Detail, SearchResult } from "./tmdb-schema.ts";

const TV_MOVIE_GENRE = 10770;
// The primary release may be a festival premiere well before the Spanish one; ahead admits previews.
const RECENT_RELEASE_DAYS_BEFORE = 730;
const FIRST_RUN_DAYS_BEFORE = 365;
const RELEASE_DAYS_AHEAD = 90;
// TMDb release types: premiere, limited theatrical, theatrical.
const CINEMA_RELEASE_TYPES: ReadonlySet<number> = new Set([1, 2, 3]);
// The Academy's cut-off for a short.
const MIN_FEATURE_RUNTIME = 40;
const MAX_FIRST_RUN_PROBES = 2;
export const MAX_DETAIL_PROBES = 3;

/** `YYYY-MM-DD` from the start of a TMDb date, or `undefined`. */
function releaseDay(value: string | undefined): string | undefined {
  const day = value?.slice(0, 10);
  return day !== undefined && isCalendarDay(day) ? day : undefined;
}

function releasedWithin(value: string | undefined, today: string, daysBefore: number): boolean {
  const day = releaseDay(value);
  return (
    day !== undefined &&
    addDays(today, -daysBefore) <= day &&
    day <= addDays(today, RELEASE_DAYS_AHEAD)
  );
}

function films(results: readonly SearchResult[]): SearchResult[] {
  return results.filter((result) => !result.genre_ids.includes(TV_MOVIE_GENRE));
}

/** Released within a year of `year`; never when either is unknown. */
export function nearYear(value: string | undefined, year: number | undefined): boolean {
  const day = releaseDay(value);
  return day !== undefined && year !== undefined && Math.abs(Number(day.slice(0, 4)) - year) <= 1;
}

/** `normalizeTitle`, with accents dropped too. */
function foldAccents(title: string): string {
  return normalizeTitle(title).normalize("NFD").replace(/\p{M}/gu, "");
}

/** A subtitle after the main title: "Ramayana: Rise of a Legend". */
const SUBTITLE = /^\s*[:\-–—]/;

/**
 * Whether a listing titled `title` may be `result` by another form of its title: without accents,
 * without its subtitle, or its original title.
 */
function mayName(title: string, result: SearchResult): boolean {
  const key = foldAccents(title);
  const named = foldAccents(result.title);
  return (
    named === key ||
    (named.startsWith(key) && SUBTITLE.test(named.slice(key.length))) ||
    (result.original_title !== undefined && foldAccents(result.original_title) === key)
  );
}

/** A subtitle or a gloss in brackets after the main title: "Amy (La chica de trás del nombre)". */
const ADDENDUM = /^\s*[:\-–—(]/;

/**
 * Whether a listing titled `title` may be the film `detail` by its title or original title, give
 * or take accents, or with a subtitle or gloss after either.
 */
export function mayBeTitled(title: string, detail: Detail): boolean {
  const key = foldAccents(title);
  return [detail.title, detail.original_title].some((value) => {
    if (value === undefined) return false;
    const named = foldAccents(value);
    const longer = key.length > named.length ? key : named;
    const shorter = longer === key ? named : key;
    return (
      named === key || (longer.startsWith(shorter) && ADDENDUM.test(longer.slice(shorter.length)))
    );
  });
}

/** The films (TV movies never count) whose title is `title`, normalized. */
export function exactMatches(title: string, results: readonly SearchResult[]): SearchResult[] {
  const key = normalizeTitle(title);
  return films(results).filter((result) => normalizeTitle(result.title) === key);
}

/**
 * The search results that may be `title`: `firstRun`, recent releases tried first that win only in
 * their Spanish first run, then `ordered`, every candidate in turn. `today` is Madrid's date.
 *
 * A title match is exact; with none, TMDb's top film stands in, as that is how a Spanish-titled
 * listing finds its film. Among same-title films, those released within a year of `year` come
 * first when the source gives one. Otherwise a new release is the usual reason for a title clash,
 * so recent ones are tried first; failing that TMDb's popularity order stands, which keeps a
 * repertory classic ahead of its obscure namesakes. Only above a recent film the title may name in
 * another form (see `mayName`), though: below one, a same-title film may be that new release's
 * namesake.
 */
export function rankCandidates(
  title: string,
  results: readonly SearchResult[],
  { year, today }: { year: number | undefined; today: string },
): { firstRun: SearchResult[]; ordered: SearchResult[] } {
  const exact = exactMatches(title, results);
  if (exact.length === 0) return { firstRun: [], ordered: films(results).slice(0, 1) };
  if (year !== undefined) {
    const near = (result: SearchResult): boolean => nearYear(result.release_date, year);
    return {
      firstRun: [],
      ordered: [...exact.filter(near), ...exact.filter((result) => !near(result))],
    };
  }
  const isRecent = (result: SearchResult): boolean =>
    releasedWithin(result.release_date, today, RECENT_RELEASE_DAYS_BEFORE);
  const ranked = films(results);
  const rival = ranked.findIndex(
    (result) => !exact.includes(result) && isRecent(result) && mayName(title, result),
  );
  return {
    firstRun: exact.filter(isRecent).slice(0, MAX_FIRST_RUN_PROBES),
    ordered: rival === -1 ? exact : exact.filter((result) => ranked.indexOf(result) < rival),
  };
}

/** A Spanish cinema release within the last year, or due soon. */
export function inSpanishFirstRun(detail: Detail, today: string): boolean {
  return detail.release_dates.results.some(
    (country) =>
      country.iso_3166_1 === "ES" &&
      country.release_dates.some(
        (release) =>
          release.type !== undefined &&
          CINEMA_RELEASE_TYPES.has(release.type) &&
          releasedWithin(release.release_date, today, FIRST_RUN_DAYS_BEFORE),
      ),
  );
}

/**
 * Whether TMDb's top film may stand in for a title no film has exactly: a feature, and when it's a
 * recent release, one in its Spanish first run.
 */
export function backsStandIn(candidate: SearchResult, detail: Detail, today: string): boolean {
  if (!isFeatureLength(detail)) return false;
  return (
    !releasedWithin(candidate.release_date, today, RECENT_RELEASE_DAYS_BEFORE) ||
    inSpanishFirstRun(detail, today)
  );
}

/** TMDb and the source both give an imdb id, and they differ. */
export function contradictsSource(detail: Detail, imdbId: string | undefined): boolean {
  return imdbId !== undefined && detail.imdb_id !== undefined && detail.imdb_id !== imdbId;
}

/** Not a short. TMDb gives 0 for an unknown runtime, common before release. */
export function isFeatureLength(detail: Detail): boolean {
  const { runtime } = detail;
  return runtime === undefined || runtime === 0 || runtime >= MIN_FEATURE_RUNTIME;
}
