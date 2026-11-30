/** The film page's showtimes as data: the film, its cinemas, the time and the language in. */
import type { Cinema, Film } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";

/** Afternoon before 17:00; Evening 17:00–20:59; Late 21:00 and after, then 00:00–05:59. */
export type Column = "afternoon" | "evening" | "late";

interface FilmShowing {
  cinema: Cinema;
  startsAt: string;
  /** Madrid wall clock, `HH:MM`. */
  time: string;
  /** It starts 00:00–05:59, on the calendar date after its cinema day. */
  afterMidnight: boolean;
  /** Its booking page, else the cinema's site. */
  href: string;
  /** `href` is the showing's booking page. */
  booking: boolean;
}

interface FilmDay {
  /** A cinema day, `YYYY-MM-DD`. */
  day: string;
  /** The day is after the `published_through` of some cinema with full coverage. */
  partlyPublished: boolean;
  /** In start order: a Late column's after-midnight showings come last. */
  columns: Record<Column, FilmShowing[]>;
}

interface ChainGroup {
  chain: Cinema["chain"];
  /** By name. */
  cinemas: Cinema[];
}

export interface FilmView {
  /** The document has no showings of the film at all. */
  ended: boolean;
  /** The days with a showing listed, in order. */
  days: FilmDay[];
  /** The columns with a showing on some day, in the order afternoon, evening, late. */
  columns: Column[];
  /** Showings `lang` alone hides: from cinemas that aren't stale, not started. 0 for `all`. */
  hiddenByLanguage: number;
  /** The cinemas of `days`' showings, by chain in the schema's order, then by name. */
  showingAt: ChainGroup[];
}

/**
 * The film's showings to list at `now`: none from a stale or unknown cinema, none started, only
 * those in `lang`; each under its cinema day and time-of-day column.
 */
export function filmView(film: Film, cinemas: readonly Cinema[], now: Date, lang: Lang): FilmView {
  throw new Error("not implemented", { cause: [film, cinemas, now, lang] });
}

/** The cinema's Google Maps place page. */
export function mapsUrl(cinema: Pick<Cinema, "name" | "place_id">): string {
  throw new Error("not implemented", { cause: cinema });
}
