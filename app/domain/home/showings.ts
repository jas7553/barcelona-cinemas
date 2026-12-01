/** Which showings a visitor may see. */
import { isEnglish } from "../../shared/english.ts";
import type { Cinema, Film, Listings, Showing } from "../../shared/listings.ts";
import { cinemaDay } from "../../shared/madrid.ts";
import type { Lang } from "./query.ts";

/** Hours since any of a cinema's sources answered after which its showings are hidden. */
export const STALE_HOURS = 36;
const HOUR = 3_600_000;

/** No source has answered for STALE_HOURS or more, or none ever has. */
export function isStale(cinema: Pick<Cinema, "checked_at">, now: Date): boolean {
  return (
    cinema.checked_at === undefined ||
    now.getTime() - Date.parse(cinema.checked_at) >= STALE_HOURS * HOUR
  );
}

/** Some cinema has a showing in the document, and every such cinema is stale. */
export function allStale(doc: Listings, now: Date): boolean {
  const listing = new Set(doc.films.flatMap((f) => f.showings.map((s) => s.cinema_id)));
  const listers = doc.cinemas.filter((c) => listing.has(c.id));
  return listers.length > 0 && listers.every((c) => isStale(c, now));
}

/** The showing starts at or before `now`. */
export function hasStarted(showing: Pick<Showing, "starts_at">, now: Date): boolean {
  return Date.parse(showing.starts_at) <= now.getTime();
}

/** The cinema day the showing belongs to: one before 06:00 is the previous day's. */
export function showingDay(showing: Pick<Showing, "starts_at">): string {
  return cinemaDay(new Date(showing.starts_at));
}

/** Whether the showing is in `lang`: `en` is the English test, `all` takes every showing. */
export function inLanguage(showing: Pick<Showing, "version" | "audio">, lang: Lang): boolean {
  return lang === "all" || isEnglish(showing);
}

export interface ShowingFilter {
  lang: Lang;
  /** A cinema day; undefined for any. */
  date?: string | undefined;
}

/** The film's showings from a known cinema that isn't stale, in `lang`; started ones included. */
export function currentShowings(
  film: Pick<Film, "showings">,
  cinemas: readonly Cinema[],
  now: Date,
  lang: Lang,
): Showing[] {
  const fresh = new Set(cinemas.filter((c) => !isStale(c, now)).map((c) => c.id));
  return film.showings.filter((s) => fresh.has(s.cinema_id) && inLanguage(s, lang));
}

/**
 * The film's showings to list at `now`, in start order: none from a stale or unknown cinema, none
 * started, only those in `filter.lang` and on `filter.date`.
 */
export function listedShowings(
  film: Pick<Film, "showings">,
  cinemas: readonly Cinema[],
  now: Date,
  filter: ShowingFilter,
): Showing[] {
  return currentShowings(film, cinemas, now, filter.lang)
    .filter(
      (s) => !hasStarted(s, now) && (filter.date === undefined || showingDay(s) === filter.date),
    )
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}
