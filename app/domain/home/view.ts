/** Home as data: the document, the time and the query in; everything the page draws out. */
import type { Film, Listings, Showing } from "../../shared/listings.ts";
import { addDays, cinemaDay, madridWallClock } from "../../shared/madrid.ts";
import {
  ALL_GENRES,
  ALL_STALE,
  ANY_DATE,
  FIX_LABELS,
  LANG_LABELS,
  NOTHING_LEFT_TODAY,
  SECTION_HEADINGS,
  SEEN_LABELS,
  SORT_LABELS,
  type SectionId,
  dateLabel,
  genreLabel,
  leadLine,
  nothingMessage,
} from "./copy.ts";
import { DEFAULT_QUERY, type HomeQuery, homeHref } from "./query.ts";
import { SECTION_ORDER, cardNote, sectionOf } from "./sections.ts";
import { currentShowings, isStale, listedShowings, showingDay } from "./showings.ts";
import { sortCards } from "./sort.ts";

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
  const days = doc.films.flatMap((film) =>
    listedShowings(film, doc.cinemas, now, { lang: "all" }).map(showingDay),
  );
  return [...new Set(days)].sort();
}

/** The genres, sorted, of films with a showing listed under `listedDays`' terms. */
export function listedGenres(doc: Listings, now: Date): string[] {
  const genres = doc.films
    .filter((film) => listedShowings(film, doc.cinemas, now, { lang: "all" }).length > 0)
    .flatMap((film) => film.genres ?? []);
  return [...new Set(genres)].sort();
}

/**
 * Stale cinemas, started showings and other languages are removed first, and each film's section
 * and note are decided from what is left; then the date and genre filters remove showings and
 * films. Every section is in `query.sort` order.
 */
export function homeView(doc: Listings, now: Date, query: HomeQuery): HomeView {
  const today = cinemaDay(now);
  const tomorrow = addDays(today, 1);
  const days = [today, tomorrow, ...listedDays(doc, now).filter((d) => d > tomorrow)];
  const genres = listedGenres(doc, now);
  const applied: HomeQuery = {
    ...query,
    date: query.date !== undefined && days.includes(query.date) ? query.date : undefined,
    genre: query.genre !== undefined && genres.includes(query.genre) ? query.genre : undefined,
  };

  const sections = drawSections(doc, now, applied);
  const count = sections.reduce((n, s) => n + s.cards.length, 0);
  const view: HomeView = {
    query: applied,
    href: homeHref(applied),
    count,
    pickers: pickers(applied, days, genres, today),
    sections,
  };
  if (count > 0) return { ...view, lead: leadLine(count, applied.lang) };
  return { ...view, empty: emptyState(doc, now, applied) };
}

function drawSections(doc: Listings, now: Date, query: HomeQuery): Section[] {
  const thisYear = Number(madridWallClock(now).date.slice(0, 4));
  const placed = doc.films.flatMap((film) => {
    const current = currentShowings(film, doc.cinemas, now, query.lang);
    const section = sectionOf(current, doc.cinemas, now);
    if (section === undefined) return [];
    if (query.genre !== undefined && !film.genres?.includes(query.genre)) return [];
    const showings = listedShowings(film, doc.cinemas, now, query);
    if (showings.length === 0) return [];
    const note = cardNote(section, current, doc.cinemas, now);
    const card: Card = {
      film,
      showings,
      ...(note === undefined ? {} : { note }),
      ...(film.year === undefined || film.year === thisYear ? {} : { year: film.year }),
    };
    return [{ section, card }];
  });
  return SECTION_ORDER.flatMap((id) => {
    const cards = placed.filter((p) => p.section === id).map((p) => p.card);
    return cards.length === 0
      ? []
      : [{ id, heading: SECTION_HEADINGS[id], cards: sortCards(cards, query.sort) }];
  });
}

function emptyState(doc: Listings, now: Date, query: HomeQuery): EmptyState {
  const listing = new Set(doc.films.flatMap((f) => f.showings.map((s) => s.cinema_id)));
  const listers = doc.cinemas.filter((c) => listing.has(c.id));
  if (listers.length > 0 && listers.every((c) => isStale(c, now))) {
    return { kind: "stale", message: ALL_STALE };
  }

  const today = cinemaDay(now);
  const shows = (q: HomeQuery) => drawSections(doc, now, q).length > 0;
  const fix = (label: string, q: HomeQuery): Fix => ({ label, query: q, href: homeHref(q) });

  const leftToday = (f: Film) =>
    listedShowings(f, doc.cinemas, now, { lang: query.lang, date: today }).length > 0;
  if (query.date === today && !doc.films.some(leftToday)) {
    const tomorrow = { ...query, date: addDays(today, 1) };
    if (shows(tomorrow)) {
      return {
        kind: "nothing",
        message: NOTHING_LEFT_TODAY,
        fix: fix(FIX_LABELS.tomorrow, tomorrow),
      };
    }
  }
  const message = nothingMessage(query, today);
  const relaxations: Fix[] = [];
  if (query.date !== undefined)
    relaxations.push(fix(FIX_LABELS.date, { ...query, date: undefined }));
  if (query.genre !== undefined)
    relaxations.push(fix(FIX_LABELS.genre, { ...query, genre: undefined }));
  if (query.lang !== "all") relaxations.push(fix(FIX_LABELS.lang, { ...query, lang: "all" }));
  const found = relaxations.find((f) => shows(f.query));
  return found === undefined
    ? { kind: "nothing", message }
    : { kind: "nothing", message, fix: found };
}

function pickers(query: HomeQuery, days: string[], genres: string[], today: string): Picker[] {
  const picker = (
    name: Picker["name"],
    current: string | undefined,
    choices: [string, string][],
  ): Picker => ({
    name,
    options: choices.map(([value, label]) => ({
      value,
      label,
      selected: value === (current ?? ""),
    })),
  });
  const value = (name: "lang" | "sort" | "seen") =>
    query[name] === DEFAULT_QUERY[name] ? "" : query[name];
  return [
    picker("lang", value("lang"), [
      ["", LANG_LABELS.en],
      ["all", LANG_LABELS.all],
    ]),
    picker("date", query.date, [
      ["", ANY_DATE],
      ...days.map((d): [string, string] => [d, dateLabel(d, today)]),
    ]),
    picker("genre", query.genre, [
      ["", ALL_GENRES],
      ...genres.map((g): [string, string] => [g, genreLabel(g)]),
    ]),
    picker("sort", value("sort"), [
      ["", SORT_LABELS.relevant],
      ["popular", SORT_LABELS.popular],
    ]),
    picker("seen", value("seen"), [
      ["", SEEN_LABELS.show],
      ["hide", SEEN_LABELS.hide],
    ]),
  ];
}
