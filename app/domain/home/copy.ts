/** Every word Home says, in one place. */
import { addDays } from "../../shared/madrid.ts";
import type { HomeQuery, Lang, SeenChoice, Sort } from "./query.ts";

export type SectionId = "now-showing" | "last-chance" | "starting-soon";

export const SECTION_HEADINGS: Readonly<Record<SectionId, string>> = {
  "now-showing": "Now showing",
  "last-chance": "Last chance",
  "starting-soon": "Starting soon",
};

/** The filter sentence: these words, then each picker's choice, joined by ", ", then ".". */
export const SENTENCE_START = "Showing films";

export const LANG_LABELS: Readonly<Record<Lang, string>> = {
  en: "in English",
  all: "in any language",
};
export const ANY_DATE = "on any date";
export const ALL_GENRES = "in all genres";
export const SORT_LABELS: Readonly<Record<Sort, string>> = {
  relevant: "most relevant first",
  popular: "most popular first",
};
export const SEEN_LABELS: Readonly<Record<SeenChoice, string>> = {
  show: "including films I’ve seen",
  hide: "hiding films I’ve seen",
};

export const ALL_STALE = "Showtimes are taking a break. Check back soon.";
export const NOTHING_LEFT_TODAY = "Nothing left today.";
export const EVERYTHING_SEEN = "You’ve seen everything showing.";
/** The control beside EVERYTHING_SEEN. */
export const SHOW_SEEN = "Show films I’ve seen";

/** The single change offered when nothing matches. */
export const FIX_LABELS = {
  date: "Show any date?",
  genre: "Show all genres?",
  lang: "Show any language?",
  tomorrow: "Show tomorrow?",
} as const;

/** The search field, below the filter sentence: its placeholder and its name. */
export const SEARCH_PLACEHOLDER = "Find a film, director or actor";
export const SEARCH_LABEL = "Search films";
/** The single change offered when a search finds nothing under narrowing filters. */
export const SEARCH_EVERY_FILM = "Search every film?";

/** The lead line while searching: "3 films match “cruz”", "1 film matches “cruz”". */
export function matchLine(count: number, query: string): string {
  return count === 1 ? `1 film matches “${query}”` : `${count} films match “${query}”`;
}

/** The lead line when a search finds nothing: "Nothing matches “cruz”." */
export function nothingMatches(query: string): string {
  return `Nothing matches “${query}”.`;
}

/** Calendar dates are formatted at UTC midnight, so the host's zone can't move them. */
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const shortWeekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const utcMidnight = (day: string) => new Date(`${day}T00:00:00Z`);

/** "12 films showing in English", "1 film showing", for a count above zero. */
export function leadLine(count: number, lang: Lang): string {
  const films = `${count} ${count === 1 ? "film" : "films"} showing`;
  return lang === "en" ? `${films} ${LANG_LABELS.en}` : films;
}

/** "Friday 28". */
export function weekdayAndDate(day: string): string {
  const date = utcMidnight(day);
  return `${weekday.format(date)} ${date.getUTCDate()}`;
}

/** A date picker choice: "today", "tomorrow", else "on Friday 28". */
export function dateLabel(day: string, today: string): string {
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return `on ${weekdayAndDate(day)}`;
}

export function genreLabel(genre: string): string {
  return `in ${genre}`;
}

/**
 * What nothing matched, by the choices that narrow it: "Nothing in English on Tuesday 1.",
 * "Nothing today in Horror.", "Nothing in English."; "Nothing showing." when nothing narrows it.
 */
export function nothingMessage(query: HomeQuery, today: string): string {
  const parts = [
    query.lang === "en" ? LANG_LABELS.en : undefined,
    query.date === undefined ? undefined : dateLabel(query.date, today),
    query.genre === undefined ? undefined : genreLabel(query.genre),
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? "Nothing showing." : `Nothing ${parts.join(" ")}.`;
}

/** Beside a showing from 00:00 to 05:59, which belongs to the previous cinema day. */
export const AFTER_MIDNIGHT = "after midnight";

/**
 * A Last chance note for its one showing left: "Today 15:15 at Phenomena", or
 * "Today 00:30 after midnight at Verdi".
 */
export function oneShowingNote(
  when: "today" | "tomorrow",
  time: string,
  cinemaShortName: string,
): string {
  const at = time < "06:00" ? `${time} ${AFTER_MIDNIGHT}` : time;
  return `${when === "today" ? "Today" : "Tomorrow"} ${at} at ${cinemaShortName}`;
}

/** A Last chance note for several: "3 showings", or "3 showings, all at Maldà" at one cinema. */
export function showingsNote(count: number, onlyCinemaShortName: string | undefined): string {
  const showings = `${count} showings`;
  return onlyCinemaShortName === undefined
    ? showings
    : `${showings}, all at ${onlyCinemaShortName}`;
}

/** A Starting soon note: "From Fri 20". */
export function fromNote(day: string): string {
  const date = utcMidnight(day);
  return `From ${shortWeekday.format(date)} ${date.getUTCDate()}`;
}
