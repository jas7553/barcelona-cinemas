/**
 * The document stage: enriched films and the registry's cinemas become the v2 document
 * (`app/shared/listings.ts`), carrying film ids and ended films over from the previous run.
 */
import type { z } from "zod";
import { Film, Listings, type Cinema, type Showing } from "../shared/listings.ts";
import { addDays, cinemaDay } from "../shared/madrid.ts";
import { filmId, shortHash } from "./film-id.ts";
import { dedupShowings, ownBookingLinks, preferOwnSource } from "./reconcile.ts";
import type { CinemaRegistry } from "./registry.ts";
import type { EnrichedFilm } from "./tmdb.ts";
import type { ScrapedShowing } from "./types.ts";

/** Today's cinema day and the twenty after it. */
const WINDOW_DAYS = 21;
/** Cinema days an ended film stays after the cinema day of its last showing. */
const ENDED_DAYS = 30;

/** A registry cinema as the document lists it, before this run's sources have answered. */
export type CinemaFacts = Omit<Cinema, "published_through" | "checked_at">;

/** The registry's cinemas as the document lists them, by registry key. */
export function cinemaFacts(registry: CinemaRegistry): Map<string, CinemaFacts> {
  return new Map(
    [...registry].map(([key, c]): [string, CinemaFacts] => [
      key,
      {
        id: c.id,
        name: c.name,
        short_name: c.short_name,
        chain: c.chain,
        code: c.code,
        neighborhood: c.neighborhood,
        description: c.description,
        lat: c.lat,
        lng: c.lng,
        place_id: c.place_id,
        website_url: c.website_url,
        coverage: c.coverage,
      },
    ]),
  );
}

/** What a cinema's sources said this run. */
export interface CinemaStatus {
  /** When any of its sources last answered. */
  checked_at: string;
  /**
   * As its sources' `SourceCinema.published_through` give it (see `collect`), counting showings
   * left out of the document.
   */
  published_through?: string;
}

type DocumentShowing = Pick<
  ScrapedShowing,
  "cinema" | "starts_at" | "version" | "audio_lang" | "spoken" | "booking_url" | "sources"
>;

/** A reconciled, enriched film, events already left out. */
export type DocumentFilm = Omit<EnrichedFilm, "showings"> & {
  showings: readonly DocumentShowing[];
};

/** What the next run needs that the document doesn't hold, stored beside it. */
export interface DocumentState {
  /** Film id to the `starts_at` of its last showing. */
  last_showing: Readonly<Record<string, string>>;
  /** Film id to the titles its sources listed it under, to follow a film whose id changes. */
  listed_titles: Readonly<Record<string, readonly string[]>>;
}

/** One run's output, and the next run's `previous`. */
interface BuiltDocument {
  listings: Listings;
  state: DocumentState;
}

interface DocumentInput {
  /** The instant the document is stamped with: the window starts here, and earlier showings have started. */
  now: Date;
  /** Registry key to the cinema, in registry order. Showings at any other cinema are left out. */
  cinemas: ReadonlyMap<string, CinemaFacts>;
  /** Registry key to what its sources said; every cinema with showings has one. */
  cinemaStatus: ReadonlyMap<string, CinemaStatus>;
  films: readonly DocumentFilm[];
  /** The previous run's output; absent on a cold start. */
  previous?: BuiltDocument;
}

/** The listings of one film this run: one TMDb match, or one title when unmatched. */
interface Group {
  tmdb_id?: number;
  /** Sorted. */
  titles: string[];
  films: DocumentFilm[];
  showings: Showing[];
}

/** A film's showing, and the film's language. */
type ListedShowing = DocumentShowing & { film_lang?: string };

interface Window {
  now: Date;
  lastDay: string;
  cinemas: ReadonlyMap<string, CinemaFacts>;
}

const isTmdbId = (id: string): boolean => /^\d+$/.test(id);
const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function valid<T>(schema: z.ZodType<T>, value: T | undefined): value is T {
  return value !== undefined && schema.safeParse(value).success;
}

function heard(language: string | undefined): Showing["audio"] {
  if (language === undefined) return "unknown";
  return language === "en" ? "en" : "other";
}

function toShowing(
  { film_lang: originalLang, ...s }: ListedShowing,
  { now, lastDay, cinemas }: Window,
): Showing | undefined {
  const cinema = cinemas.get(s.cinema);
  const start = new Date(s.starts_at);
  if (cinema === undefined || s.version === undefined) return undefined;
  if (start.getTime() <= now.getTime() || cinemaDay(start) > lastDay) return undefined;
  const audio =
    s.audio_lang === "none"
      ? "unknown"
      : (s.audio_lang ??
        (s.spoken === undefined
          ? s.version === "original"
            ? heard(originalLang)
            : "unknown"
          : heard(s.spoken)));
  return {
    cinema_id: cinema.id,
    starts_at: s.starts_at,
    version: s.version,
    audio,
    ...(valid(Film.shape.showings.element.shape.booking_url, s.booking_url) && {
      booking_url: s.booking_url,
    }),
  };
}

const byTime = (a: Showing, b: Showing): number =>
  Date.parse(a.starts_at) - Date.parse(b.starts_at) ||
  byString(a.cinema_id, b.cinema_id) ||
  byString(a.version, b.version);

/**
 * The films with a showing in the window, one per TMDb match or unmatched title, each preferring
 * its cinemas' own sources (`preferOwnSource`). An unmatched copy joins the match of a copy with its
 * imdb id: its own lookup was put off or failed. One showing per cinema, start and version, any
 * copy's booking link and audio kept (`dedupShowings`), in time order.
 */
function groupFilms(films: readonly DocumentFilm[], window: Window): Group[] {
  const matchOf = new Map(
    films.flatMap(({ imdb_id, tmdb_id }) =>
      imdb_id === undefined || tmdb_id === undefined ? [] : [[imdb_id, tmdb_id] as const],
    ),
  );
  const groups = new Map<string, Omit<Group, "showings"> & { listed: ListedShowing[] }>();
  for (const film of films) {
    const title = film.title.trim();
    const tmdbId = film.tmdb_id ?? matchOf.get(film.imdb_id ?? "");
    const key = tmdbId === undefined ? `title ${title}` : `tmdb ${tmdbId}`;
    const group = groups.get(key) ?? {
      ...(tmdbId !== undefined && { tmdb_id: tmdbId }),
      titles: [],
      films: [],
      listed: [],
    };
    if (!group.titles.includes(title)) group.titles.push(title);
    group.films.push(film);
    const lang = film.original_lang;
    group.listed.push(...film.showings.map((s) => ({ ...s, ...(lang && { film_lang: lang }) })));
    groups.set(key, group);
  }
  const ownLinks = ownBookingLinks(
    films.flatMap((film) => film.showings),
    window.cinemas,
  );
  return [...groups.entries()]
    .sort(([a], [b]) => byString(a, b))
    .flatMap(([, { listed, ...group }]) => {
      const showings = dedupShowings(
        preferOwnSource(listed, window.cinemas, ownLinks),
        (s) => `${s.cinema} ${s.starts_at} ${s.version}`,
      )
        .flatMap((s) => toShowing(s, window) ?? [])
        .sort(byTime);
      return showings.length > 0
        ? [{ ...group, titles: group.titles.sort(byString), showings }]
        : [];
    });
}

interface Identified {
  group: Group;
  id: string;
  /** Before the document's own checks: ids it had, which may since have gone to another film. */
  previous_ids: Set<string>;
}

/**
 * Each group's id, and the previous films it continues. A previous film, ended or not, continues a
 * group with its id: its TMDb id, or for an unmatched group its title's slug, alone or with the
 * title's hash; or a group that had its TMDb id before. A group whose id is new continues one
 * listed under one of its titles only on evidence it's the same film whose id changed: the previous
 * film had showings still to come that nothing now lists under its id. A same-titled film that had
 * ended stays its own, its id and seen entries with it. An unmatched film keeps the slug it had; a
 * new one whose slug is taken gets the slug and a hash of its title.
 */
function identify(
  groups: readonly Group[],
  previous: BuiltDocument | undefined,
  now: Date,
): { identified: Identified[]; continued: Set<string> } {
  const previousFilms = [...(previous?.listings.films ?? [])].sort((a, b) => byString(a.id, b.id));
  const titlesOf = (id: string) => previous?.state.listed_titles[id] ?? [];
  const fixedId = new Map(
    groups.flatMap((g) => (g.tmdb_id === undefined ? [] : [[g, String(g.tmdb_id)] as const])),
  );
  const byFixedId = new Map([...fixedId].map(([g, id]) => [id, g]));

  const slugOf = (g: Group) => filmId({ title: g.titles[0] ?? "" });
  const hashedOf = (g: Group) => `${slugOf(g)}-${shortHash(g.titles[0] ?? "")}`;
  const unmatched = groups.filter((g) => !fixedId.has(g));

  const continues = new Map<Group, Film[]>(groups.map((g) => [g, []]));
  const known = new Set<Group>();
  const continued = new Set<string>();
  const follow = (film: Film, group: Group | undefined) => {
    if (group === undefined || known.has(group) || continued.has(film.id)) return;
    continues.get(group)?.push(film);
    known.add(group);
    continued.add(film.id);
  };
  for (const film of previousFilms) follow(film, byFixedId.get(film.id));
  for (const film of previousFilms) {
    follow(
      film,
      unmatched.find((g) => !known.has(g) && hashedOf(g) === film.id),
    );
  }
  for (const film of previousFilms) {
    const titles = titlesOf(film.id);
    const namesakes = unmatched.filter((g) => !known.has(g) && slugOf(g) === film.id);
    follow(film, namesakes.find((g) => g.titles.some((t) => titles.includes(t))) ?? namesakes[0]);
  }
  const stillListed = (film: Film): boolean =>
    film.showings.some((s) => Date.parse(s.starts_at) > now.getTime());
  for (const film of previousFilms) {
    if (continued.has(film.id)) continue;
    const titles = titlesOf(film.id);
    const group = groups.find((g) => {
      if (known.has(g)) return false;
      const id = fixedId.get(g);
      return (
        (stillListed(film) && g.titles.some((t) => titles.includes(t))) ||
        (id !== undefined && film.previous_ids?.includes(id) === true)
      );
    });
    if (group === undefined) continue;
    continues.get(group)?.push(film);
    continued.add(film.id);
  }

  const taken = new Set(fixedId.values());
  const identified = groups.map((group): Identified => {
    const own = continues.get(group) ?? [];
    let id = fixedId.get(group);
    if (id === undefined) {
      const reserved = new Set(
        previousFilms
          .filter((f) => !own.includes(f))
          .flatMap((f) => [f.id, ...(f.previous_ids ?? [])]),
      );
      const free = (candidate: string) => !taken.has(candidate) && !reserved.has(candidate);
      const title = group.titles[0] ?? "";
      const slug = filmId({ title });
      const kept = own.map((f) => f.id).find((f) => !isTmdbId(f) && free(f));
      id = kept ?? [slug, `${slug}-${shortHash(title)}`].find(free);
      for (let n = 2; id === undefined; n += 1) {
        const candidate = `${slug}-${shortHash(title)}-${n}`;
        if (free(candidate)) id = candidate;
      }
    }
    taken.add(id);
    const previous_ids = new Set(own.flatMap((f) => [f.id, ...(f.previous_ids ?? [])]));
    previous_ids.delete(id);
    return { group, id, previous_ids };
  });
  return { identified, continued };
}

const first = <T>(films: readonly DocumentFilm[], pick: (f: DocumentFilm) => T | undefined) =>
  films.map(pick).find((v) => v !== undefined);

const texts = (values: readonly string[] | undefined): string[] | undefined => {
  const kept = (values ?? []).map((v) => v.trim()).filter((v) => valid(Film.shape.title, v));
  return kept.length > 0 ? kept : undefined;
};

function posterPath(url: string | undefined): string | undefined {
  return url === undefined
    ? undefined
    : /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+(\/.*)$/.exec(url)?.[1];
}

function youtubeKey(url: string | undefined): string | undefined {
  if (url === undefined || !URL.canParse(url)) return undefined;
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === "youtu.be") return pathname.slice(1);
  return /(?:^|\.)youtube\.com$/.test(hostname) ? (searchParams.get("v") ?? undefined) : undefined;
}

function filmFields({ group, id }: Identified): Omit<Film, "showings" | "previous_ids"> {
  const { films, tmdb_id } = group;
  const pick = <T>(f: (film: DocumentFilm) => T | undefined) => first(films, f);
  const s = Film.shape;
  const listedTitle = group.films[0]?.title.trim() ?? "";
  const englishTitle = tmdb_id === undefined ? undefined : pick((f) => f.english_title?.trim());
  const imdb = pick((f) => f.imdb_id);
  const year = pick((f) => f.year);
  const runtime = pick((f) => f.runtime_mins);
  const genres = texts(pick((f) => f.genres));
  const votes = pick((f) => f.vote_count);
  const average = pick((f) => f.rating);
  const rating = average === undefined || votes === undefined ? undefined : { average, votes };
  const popularity = pick((f) => f.popularity);
  const tagline = pick((f) => f.tagline?.trim());
  const directors = texts(pick((f) => f.director)?.split(","));
  const cast = texts(pick((f) => f.cast));
  const synopsis = pick((f) => f.synopsis?.trim());
  const poster = posterPath(pick((f) => f.poster_url));
  const trailer = youtubeKey(pick((f) => f.trailer_url));
  return {
    id,
    title: valid(s.title, englishTitle) ? englishTitle : listedTitle,
    ...(tmdb_id !== undefined && { tmdb_id }),
    ...(valid(s.imdb_id, imdb) && { imdb_id: imdb }),
    ...(valid(s.year, year) && { year }),
    ...(valid(s.runtime_minutes, runtime) && { runtime_minutes: runtime }),
    ...(genres !== undefined && { genres }),
    ...(valid(s.rating, rating) && { rating }),
    ...(valid(s.popularity, popularity) && { popularity }),
    ...(valid(s.tagline, tagline) && { tagline }),
    ...(directors !== undefined && { directors }),
    ...(cast !== undefined && { cast }),
    ...(valid(s.synopsis, synopsis) && { synopsis }),
    ...(valid(s.poster_path, poster) && { poster_path: poster }),
    ...(valid(s.trailer_youtube_key, trailer) && { trailer_youtube_key: trailer }),
  };
}

/**
 * Each cinema with its sources' answer: `published_through` is their full programme's last day,
 * capped at the window's end. Presales after it stay listed; a cinema listing only those, its
 * sources naming no such day, is published through yesterday.
 */
function listCinemas(
  cinemas: ReadonlyMap<string, CinemaFacts>,
  cinemaStatus: ReadonlyMap<string, CinemaStatus>,
  films: readonly Film[],
  { today, lastDay }: { today: string; lastDay: string },
): Cinema[] {
  const listing = new Set(films.flatMap((f) => f.showings.map((s) => s.cinema_id)));
  return [...cinemas].map(([key, facts]): Cinema => {
    const status = cinemaStatus.get(key);
    const listed = listing.has(facts.id);
    if (status === undefined) {
      if (listed) throw new Error(`no source status for ${key}, which has showings`);
      return facts;
    }
    const reported = status.published_through;
    const through =
      reported === undefined
        ? listed
          ? addDays(today, -1)
          : undefined
        : reported > lastDay
          ? lastDay
          : reported;
    return {
      ...facts,
      ...(through !== undefined && { published_through: through }),
      checked_at: status.checked_at,
    };
  });
}

/** The v2 document for `input.now`, valid against `Listings`, and the state the next run reads. */
export function buildDocument(input: DocumentInput): BuiltDocument {
  const { now, cinemas, cinemaStatus, previous } = input;
  const today = cinemaDay(now);
  const lastDay = addDays(today, WINDOW_DAYS - 1);
  const groups = groupFilms(input.films, { now, lastDay, cinemas });
  const { identified, continued } = identify(groups, previous, now);

  const lastShowing: Record<string, string> = {};
  const listedTitles: Record<string, readonly string[]> = {};
  const current = identified.map((entry): Film & { previous_ids?: string[] } => {
    const { group, id } = entry;
    const last = group.showings.at(-1);
    if (last !== undefined) lastShowing[id] = last.starts_at;
    listedTitles[id] = group.titles;
    return {
      ...filmFields(entry),
      previous_ids: [...entry.previous_ids],
      showings: group.showings,
    };
  });

  const ended = (previous?.listings.films ?? []).flatMap((film): Film[] => {
    const last = previous?.state.last_showing[film.id];
    if (continued.has(film.id) || last === undefined) return [];
    if (addDays(cinemaDay(new Date(last)), ENDED_DAYS) < today) return [];
    lastShowing[film.id] = last;
    listedTitles[film.id] = previous?.state.listed_titles[film.id] ?? [];
    return [{ ...film, showings: [] }];
  });

  // An id stays with one film: the one using it now, else the first to claim it.
  const films = [...current, ...ended].sort((a, b) => byString(a.id, b.id));
  const ids = new Set(films.map((f) => f.id));
  const claimed = new Set<string>();
  const listedFilms = films.map(({ previous_ids, ...film }): Film => {
    const kept = (previous_ids ?? []).filter((p) => !ids.has(p) && !claimed.has(p)).sort(byString);
    kept.forEach((p) => claimed.add(p));
    return kept.length > 0 ? { ...film, previous_ids: kept } : film;
  });

  const listings = Listings.parse({
    schema_version: 2,
    generated_at: now.toISOString(),
    cinemas: listCinemas(cinemas, cinemaStatus, listedFilms, { today, lastDay }),
    films: listedFilms,
  });
  return { listings, state: { last_showing: lastShowing, listed_titles: listedTitles } };
}

/**
 * The state for `listings`: each film's last showing and the titles it was listed under, taken from
 * `stored` where it knows the film. A film still showing takes its last showing from the document;
 * an ended one `stored` doesn't know of ended at `generated_at`, and one it has no titles for is
 * listed under its title.
 */
export function stateFromDocument(listings: Listings, stored?: DocumentState): DocumentState {
  const last_showing: Record<string, string> = {};
  const listed_titles: Record<string, readonly string[]> = {};
  for (const film of listings.films) {
    last_showing[film.id] =
      film.showings.at(-1)?.starts_at ?? stored?.last_showing[film.id] ?? listings.generated_at;
    listed_titles[film.id] = stored?.listed_titles[film.id] ?? [film.title];
  }
  return { last_showing, listed_titles };
}
