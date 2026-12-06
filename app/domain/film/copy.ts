/** Every word the film page says, in one place. */
import { addDays } from "../../shared/madrid.ts";
import { AFTER_MIDNIGHT, weekdayAndDate } from "../home/copy.ts";
import type { Column } from "./view.ts";

export const COLUMN_LABELS: Readonly<Record<Column, string>> = {
  afternoon: "Afternoon",
  evening: "Evening",
  late: "Late",
};

/** After a dubbed showing's cinema name, when every language is shown. */
export const DUBBED = "dubbed";

/** The note on the first day some cinema with full coverage hasn't published (plan §3 #13). */
export const MORE_SHOWINGS = "More showings may be added";

/** A film with no showings left in the document, above a link home. */
export const ENDED = "No longer showing in Barcelona.";

/** A film with showings, none of them listed, and none hidden by the language choice. */
export const NO_SHOWINGS = "No showings to list right now.";

export const SEEN_IT = "Seen it?";

/** The cinema filter's label, and the control that turns every cinema back on. */
export const SHOWING_AT = "Showing at";
export const SHOW_ALL = "Show all";

/** The language choice in the Showtimes header, drawn when English hides some showings. */
export const LANGUAGE = "Language";
export const ENGLISH = "English";

/** The choice of every language, with the count of showings English hides. */
export function allLanguages(hidden: number): string {
  return `All +${hidden}`;
}

/** What a time link's name ends with: it opens a booking page, or only the cinema's site. */
export const BOOKS_ONLINE = "books online";
export const CINEMA_WEBSITE = "cinema website";

/** A showtime row's day: "Today", "Tomorrow", else "Sunday 29". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  return weekdayAndDate(day);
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
  dubbed?: boolean;
}

/**
 * A time link's accessible name: "21:30, Mooby Balmes, Friday 28, books online"; it ends in
 * CINEMA_WEBSITE when the link is the cinema's site, and says AFTER_MIDNIGHT and DUBBED when they
 * apply.
 */
export function showingName(showing: ShowingName): string {
  const time = showing.afterMidnight ? `${showing.time} ${AFTER_MIDNIGHT}` : showing.time;
  const cinema = showing.dubbed ? `${showing.cinemaName}, ${DUBBED}` : showing.cinemaName;
  const link = showing.booking ? BOOKS_ONLINE : CINEMA_WEBSITE;
  return `${time}, ${cinema}, ${showing.day}, ${link}`;
}

/** The note when English hides `count` (above zero) showings and lists none. */
export function hidingNote(count: number): string {
  return `Hiding ${count} ${count === 1 ? "showing" : "showings"} not in English.`;
}
