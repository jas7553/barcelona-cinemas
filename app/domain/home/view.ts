/** Home as data: the document, the time and the query in; everything the page draws out. */
import type { Film, Listings, Showing } from "../../shared/listings.ts";
import type { HomeQuery } from "./query.ts";
import type { SectionId } from "./sections.ts";

export interface Card {
  film: Film;
  /** The film's listed showings under every filter: never empty. */
  showings: Showing[];
  /** Last chance and Starting soon only. */
  note?: string;
  /** The film's year, unless it is this year or unknown. */
  year?: number;
}

interface Section {
  id: SectionId;
  heading: string;
  /** Never empty: a section with no cards isn't drawn. */
  cards: Card[];
}

interface PickerOption {
  /** The query value; the default choice's is "". */
  value: string;
  label: string;
  selected: boolean;
}

interface Picker {
  /** The form field, named as the query parameter. */
  name: "lang" | "date" | "genre" | "sort" | "seen";
  options: PickerOption[];
}

/** The single change that makes something match. */
interface Fix {
  label: string;
  query: HomeQuery;
  href: string;
}

type EmptyState =
  /** Every cinema that lists anything is stale. */
  { kind: "stale"; message: string } | { kind: "nothing"; message: string; fix?: Fix };

export interface HomeView {
  /** The query as applied: a date that isn't on offer or an unknown genre falls back to the default. */
  query: HomeQuery;
  /** `homeHref(query)`. */
  href: string;
  /** Films across the sections. */
  count: number;
  /** "12 films showing in English"; absent when nothing is shown. */
  lead?: string;
  /** The filter sentence's pickers in order: lang, date, genre, sort, seen. */
  pickers: Picker[];
  /** In SECTION_ORDER, empty ones left out. */
  sections: Section[];
  /** Present exactly when no section is drawn. */
  empty?: EmptyState;
}

/**
 * The cinema days, in order, with a showing from a cinema that isn't stale and that hasn't started,
 * in any language. The date picker offers any date, today, tomorrow, then each of these after
 * tomorrow.
 */
export function listedDays(doc: Listings, now: Date): string[] {
  throw new Error("not implemented", { cause: [doc, now] });
}

/** The genres, sorted, of films with a showing listed under `listedDays`' terms. */
export function listedGenres(doc: Listings, now: Date): string[] {
  throw new Error("not implemented", { cause: [doc, now] });
}

/**
 * Stale cinemas, started showings and other languages are removed first, and each film's section
 * and note are decided from what is left; then the date and genre filters remove showings and
 * films. Every section is in `query.sort` order.
 */
export function homeView(doc: Listings, now: Date, query: HomeQuery): HomeView {
  throw new Error("not implemented", { cause: [doc, now, query] });
}
