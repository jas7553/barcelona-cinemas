/** Which showings a visitor may see. */
import type { Cinema, Film, Showing } from "../../shared/listings.ts";
import type { Lang } from "./query.ts";

/** Hours since any of a cinema's sources answered after which its showings are hidden. */
export const STALE_HOURS = 36;

/** No source has answered for STALE_HOURS or more, or none ever has. */
export function isStale(cinema: Pick<Cinema, "checked_at">, now: Date): boolean {
  throw new Error("not implemented", { cause: [cinema, now] });
}

/** The showing starts at or before `now`. */
export function hasStarted(showing: Pick<Showing, "starts_at">, now: Date): boolean {
  throw new Error("not implemented", { cause: [showing, now] });
}

/** The cinema day the showing belongs to: one before 06:00 is the previous day's. */
export function showingDay(showing: Pick<Showing, "starts_at">): string {
  throw new Error("not implemented", { cause: showing });
}

/** Whether the showing is in `lang`: `en` is the English test, `all` takes every showing. */
export function inLanguage(showing: Pick<Showing, "version" | "audio">, lang: Lang): boolean {
  throw new Error("not implemented", { cause: [showing, lang] });
}

export interface ShowingFilter {
  lang: Lang;
  /** A cinema day; undefined for any. */
  date?: string | undefined;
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
  throw new Error("not implemented", { cause: [film, cinemas, now, filter] });
}
