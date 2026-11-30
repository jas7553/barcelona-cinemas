/** Every word the film page says, in one place. */
import type { Column } from "./view.ts";

export const COLUMN_LABELS: Readonly<Record<Column, string>> = {
  afternoon: "Afternoon",
  evening: "Evening",
  late: "Late",
};

/** Beside a showing from 00:00 to 05:59, listed last in the previous day's Late column. */
export const AFTER_MIDNIGHT = "after midnight";

/** The note on a day that some cinema with full coverage hasn't published yet (plan §3 #13). */
export const MORE_SHOWINGS = "More showings may be added";

/** A film with no showings left in the document, above a link home. */
export const ENDED = "No longer showing in Barcelona.";

export const SEEN_IT = "Seen it?";

/** The cinema filter's label, and the control that turns every cinema back on. */
export const SHOWING_AT = "Showing at";
export const SHOW_ALL = "Show all";

/** The link under the language note, to the same page with `?lang=all`. */
export const SHOW_HIDDEN = "Show every language";

/** What a time link's name ends with: it opens a booking page, or only the cinema's site. */
export const BOOKS_ONLINE = "books online";
export const CINEMA_WEBSITE = "cinema website";

/** A showtime row's day: "Today", "Tomorrow", else "Sunday 29". */
export function dayLabel(day: string, today: string): string {
  throw new Error("not implemented", { cause: [day, today] });
}

interface ShowingName {
  /** `HH:MM`. */
  time: string;
  afterMidnight: boolean;
  /** The cinema's full name. */
  cinemaName: string;
  /** `dayLabel` of its cinema day. */
  day: string;
  booking: boolean;
}

/**
 * A time link's accessible name: "21:30, Mooby Balmes, Friday 28, books online"; it ends in
 * CINEMA_WEBSITE when the link is the cinema's site, and says AFTER_MIDNIGHT when that applies.
 */
export function showingName(showing: ShowingName): string {
  throw new Error("not implemented", { cause: showing });
}

/** The note when the language choice hides `count` (above zero) showings. */
export function hidingNote(count: number): string {
  throw new Error("not implemented", { cause: count });
}
