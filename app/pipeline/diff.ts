/**
 * What changed since the previous run's document, for the refresh's `data_diff` log event and the
 * alarms on parser drift and TMDb matches.
 */
import type { Film, Listings } from "../shared/listings.ts";

export interface DataDiff {
  /** Whether there was a previous document to compare with. */
  baseline: boolean;
  /** Ids of films now showing that weren't, under any of their ids. */
  films_added: string[];
  /** Ids of films that were showing and no longer are. */
  films_removed: string[];
  /** Cinema id to its showing count before and now. */
  showings_by_cinema: Record<string, [number, number]>;
  published_through_backwards: { cinema: string; before: string; after: string }[];
  /** Cinemas whose sources answered this run but list nothing where they listed showings before. */
  cinemas_emptied: string[];
  /** Matched films whose TMDb id changed this run. */
  tmdb_id_changed: { title: string; from: string; to: string }[];
  /** Titles of films now showing without a TMDb match. */
  unmatched_titles: string[];
  events_excluded: string[];
}

const TMDB_ID = /^[1-9][0-9]*$/;

function showingCounts(listings: Listings | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const showing of listings?.films.flatMap((film) => film.showings) ?? []) {
    counts.set(showing.cinema_id, (counts.get(showing.cinema_id) ?? 0) + 1);
  }
  return counts;
}

const showing = (films: readonly Film[]) => films.filter((film) => film.showings.length > 0);
const ids = (film: Film) => [film.id, ...(film.previous_ids ?? [])];

/**
 * `answered` holds the ids of the cinemas whose sources answered this run, rather than standing in
 * with a snapshot.
 */
export function diffDocuments(
  previous: Listings | undefined,
  next: Listings,
  {
    answered,
    eventsExcluded,
  }: { answered: ReadonlySet<string>; eventsExcluded: readonly string[] },
): DataDiff {
  const wasShowing = new Set(showing(previous?.films ?? []).map((film) => film.id));
  const nowShowing = showing(next.films);
  const stillShowing = new Set(nowShowing.flatMap(ids));
  const previousIds = new Set(previous?.films.map((film) => film.id));

  const before = showingCounts(previous);
  const after = showingCounts(next);
  const previousCinemas = new Map(previous?.cinemas.map((cinema) => [cinema.id, cinema]));

  return {
    baseline: previous !== undefined,
    films_added: nowShowing
      .filter((film) => !ids(film).some((id) => wasShowing.has(id)))
      .map((film) => film.id),
    films_removed: [...wasShowing].filter((id) => !stillShowing.has(id)),
    showings_by_cinema: Object.fromEntries(
      next.cinemas.map(({ id }) => [id, [before.get(id) ?? 0, after.get(id) ?? 0]]),
    ),
    published_through_backwards: next.cinemas.flatMap(({ id, published_through: after }) => {
      const before = previousCinemas.get(id)?.published_through;
      return before !== undefined && after !== undefined && after < before
        ? [{ cinema: id, before, after }]
        : [];
    }),
    cinemas_emptied: next.cinemas
      .map(({ id }) => id)
      .filter((id) => answered.has(id) && (before.get(id) ?? 0) > 0 && !after.has(id)),
    tmdb_id_changed: next.films.flatMap((film) =>
      film.tmdb_id === undefined
        ? []
        : (film.previous_ids ?? [])
            .filter((id) => TMDB_ID.test(id) && previousIds.has(id))
            .map((from) => ({ title: film.title, from, to: film.id })),
    ),
    unmatched_titles: nowShowing.filter((film) => film.tmdb_id === undefined).map((f) => f.title),
    events_excluded: [...eventsExcluded],
  };
}
