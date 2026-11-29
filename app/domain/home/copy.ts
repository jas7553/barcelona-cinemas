/** Every word Home says, in one place. */
import type { SectionId } from "./sections.ts";
import type { HomeQuery, Lang, SeenChoice, Sort } from "./query.ts";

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

/** "12 films showing in English", "1 film showing", for a count above zero. */
export function leadLine(count: number, lang: Lang): string {
  throw new Error("not implemented", { cause: [count, lang] });
}

/** A date picker choice: "today", "tomorrow", else "on Friday 28". */
export function dateLabel(day: string, today: string): string {
  throw new Error("not implemented", { cause: [day, today] });
}

/** "in Drama". */
export function genreLabel(genre: string): string {
  throw new Error("not implemented", { cause: genre });
}

/**
 * What nothing matched, by the choices that narrow it: "Nothing in English on Tuesday 1.",
 * "Nothing today in Horror.", "Nothing in English."; "Nothing showing." when nothing narrows it.
 */
export function nothingMessage(query: HomeQuery, today: string): string {
  throw new Error("not implemented", { cause: [query, today] });
}

/** A Last chance note for its one showing left: "Today 15:15 at Phenomena". */
export function oneShowingNote(
  when: "today" | "tomorrow",
  time: string,
  cinemaShortName: string,
): string {
  throw new Error("not implemented", { cause: [when, time, cinemaShortName] });
}

/** A Last chance note for several: "3 showings", or "3 showings, all at Maldà" at one cinema. */
export function showingsNote(count: number, onlyCinemaShortName: string | undefined): string {
  throw new Error("not implemented", { cause: [count, onlyCinemaShortName] });
}

/** A Starting soon note: "From Fri 20". */
export function fromNote(day: string): string {
  throw new Error("not implemented", { cause: day });
}
