/**
 * SensaCine's showtimes API: JSON pages of ten films per theatre per day, each film with its
 * showtimes grouped by version (`original`, `original_st`, `local`, `dubbed`, ...).
 */
import { z } from "zod";
import { addDays, cinemaDay } from "../../shared/madrid.ts";
import { getOk } from "../http.ts";
import {
  ADMIT_ONE_ENGLISH,
  normalizePremiumFormat,
  normalizeSubtitleLang,
  scrapedFilm,
} from "../normalize.ts";
import { reportPartialFailure } from "../errors.ts";
import type { Provider, ScrapedShowing, VersionAudio } from "../types.ts";
import {
  buildShowing,
  filmsOnly,
  mapPool,
  sourceCinemas,
  type LabelReading,
  type ListedFilm,
} from "./support.ts";

const SENSACINE = "sensacine";

const BASE_URL = "https://www.sensacine.com";
const TIMEOUT_MS = 15_000;

/**
 * A page or two per cinema per day, a few hundred in all. A few cinemas at a time, each a day after
 * another: enough to stop one slow page holding up the rest, few enough to stay a polite client.
 */
const CINEMA_WORKERS = 4;

/** Registry key to SensaCine theatre id. Cinemas not listed there have no entry. */
export const SENSACINE_IDS: Readonly<Record<string, string>> = {
  CinDiag: "E0381",
  CinDigMar: "E0382",
  SOM: "E0388",
  Malda: "E0682",
  Verdi: "E0608",
  VP: "E0610",
  Glòries: "E0442",
  Aribau: "E0091",
  Arenas: "E0764",
  Balmes: "E0808",
  Bosque: "E0136",
  Sarrià: "E0447",
  Girona: "E0747",
  RenFlo: "E0581",
  EspaiTexas: "E0873",
  Zumzeig: "E0850",
  Phenomena: "E0544",
};

/** Admit One theatre codes for the Mooby cinemas, whose "default" ticketing URL is a template. */
export const ADMIT_ONE_THEATRES: Readonly<Record<string, string>> = {
  Balmes: "BAL-BALMES",
  Aribau: "BAL-ARIBAU",
  Bosque: "BAL-BOSQUE",
  Sarrià: "BAL-SARRIA",
  Glòries: "BAL-GLORIAS",
  Arenas: "BAL-ARENAS",
};

/** The site's window: today's cinema day and the twenty after it. */
const WINDOW_DAYS = 21;

/** The most pages asked for per theatre-day, whatever the page says it has. */
const PAGES_PER_DAY = 10;

/** A cinema's listings have run out after this many empty days in a row. */
const EMPTY_DAYS_TO_STOP = 2;

const SUBTITLE_TAG_PREFIX = "Localization.Subtitle.";
const FORMAT_TAG_PREFIX = "Format.Projection.";

const optionalText = z.string().nullish().catch(undefined);

const Ticketing = z.looseObject({
  provider: z.unknown(),
  urls: z.array(z.unknown()).nullish().catch(undefined),
});

const Showtime = z.looseObject({
  startsAt: optionalText,
  tags: z.array(z.unknown()).nullish().catch(undefined),
  data: z
    .looseObject({ ticketing: z.array(z.unknown()).nullish().catch(undefined) })
    .nullish()
    .catch(undefined),
});

const Entry = z.looseObject({
  movie: z
    .looseObject({
      title: optionalText,
      /** "FEATURE_FILM". */
      type: optionalText,
      languages: z.array(z.unknown()).nullish().catch(undefined),
    })
    .nullish()
    .catch(undefined),
  showtimes: z.record(z.string(), z.unknown()).nullish().catch(undefined),
});

const Page = z.looseObject({ results: z.array(z.unknown()).nullish().catch(undefined) });

const Pagination = z.looseObject({
  pagination: z.looseObject({ totalPages: z.int() }).nullish().catch(undefined),
});

/** How many pages a theatre-day's page says it has: 1 when it doesn't say. */
function pageCount(body: unknown): number {
  const parsed = Pagination.safeParse(body);
  return parsed.success ? (parsed.data.pagination?.totalPages ?? 1) : 1;
}

/** `YYYY-MM-DD` for each of `days` days from the cinema day at `now`. */
export function fetchDates(now: Date, days: number): string[] {
  const today = cinemaDay(now);
  return Array.from({ length: days }, (_, i) => addDays(today, i));
}

/** Fills an Admit One template's `language` and `theatre`; `undefined` if a `%s` is left. */
function fillPlaceholders(url: string, theatre: string | undefined): string | undefined {
  const filled =
    theatre === undefined
      ? url
      : url
          .replace("language=%s", () => `language=${ADMIT_ONE_ENGLISH}`)
          .replace("theatre=%s", () => `theatre=${theatre}`);
  return filled.includes("%s") ? undefined : filled;
}

/**
 * The most direct booking URL among a showtime's ticketing entries: the `default` provider's (the
 * cinema's own), else the first relay's. An entry whose template `theatre` can't complete is
 * skipped.
 */
export function bookingUrl(ticketing: readonly unknown[], theatre?: string): string | undefined {
  let relay: string | undefined;
  for (const raw of ticketing) {
    const entry = Ticketing.safeParse(raw);
    if (!entry.success || !entry.data.urls?.length) continue;
    const url = fillPlaceholders(String(entry.data.urls[0]).trim(), theatre);
    if (!url) continue;
    if (entry.data.provider === "default") return url;
    relay ??= url;
  }
  return relay;
}

function tagSuffix(tags: readonly string[], prefix: string): string | undefined {
  return tags.find((tag) => tag.startsWith(prefix))?.slice(prefix.length);
}

/** One theatre-day's films, every version, or `undefined` when the page can't be read. */
export function parsePage(body: unknown, cinema: string): ListedFilm[] | undefined {
  const page = Page.safeParse(body);
  if (!page.success) return undefined;
  const films: ListedFilm[] = [];
  for (const rawEntry of page.data.results ?? []) {
    const entry = Entry.safeParse(rawEntry);
    if (!entry.success) continue;
    const title = entry.data.movie?.title?.trim();
    if (!title) continue;

    const languages = (entry.data.movie?.languages ?? []).map(String);
    const type = entry.data.movie?.type?.trim();

    const showings: ScrapedShowing[] = [];
    for (const [version, rawShowtimes] of Object.entries(entry.data.showtimes ?? {})) {
      const versionShowtimes = z.array(z.unknown()).safeParse(rawShowtimes);
      if (!versionShowtimes.success) continue;
      for (const rawShowtime of versionShowtimes.data) {
        const showtime = Showtime.safeParse(rawShowtime);
        if (!showtime.success) continue;
        const { startsAt } = showtime.data;
        const split = startsAt?.indexOf("T") ?? -1;
        if (!startsAt || split < 0) continue;
        const date = startsAt.slice(0, split);
        const rest = startsAt.slice(split + 1);
        const tags = (showtime.data.tags ?? []).map(String);
        const subtitles = tagSuffix(tags, SUBTITLE_TAG_PREFIX);
        const format = tagSuffix(tags, FORMAT_TAG_PREFIX);
        const showing = buildShowing({
          cinema,
          date,
          time: rest.slice(0, 5),
          reading: readShowtime(version, languages, tags),
          subtitle_lang: subtitles === undefined ? undefined : normalizeSubtitleLang(subtitles),
          premium_format: format === undefined ? undefined : normalizePremiumFormat(format),
          booking_url: bookingUrl(showtime.data.data?.ticketing ?? [], ADMIT_ONE_THEATRES[cinema]),
          labels: { version, audio: languages.join(", "), subtitles, format },
        });
        if (showing !== undefined) showings.push(showing);
      }
    }
    if (showings.length > 0) {
      films.push({ film: scrapedFilm(title, undefined, showings), kinds: type ? [type] : [] });
    }
  }
  return films;
}

const VERSION_KEY = /^(original|local|dubbed)(?:_st)?$/;

/** Marks an original-version showtime, which the Mooby cinemas and Renoir file under `local`. */
const ORIGINAL_TAG = "Localization.Version.Original";

/** The languages a showing in the local language may be heard in, and their codes. */
const LOCAL_LANGUAGES: Readonly<Record<string, string>> = { SPANISH: "es", CATALAN: "ca" };

/** The key's version, `local` tagged as the original read as `original`. */
function baseVersion(key: string, tags: readonly string[]): string | undefined {
  const base = VERSION_KEY.exec(key)?.[1];
  return base === "local" && tags.includes(ORIGINAL_TAG) ? "original" : base;
}

/** A local-language key for a film whose own language may be the one heard. */
function sameLanguage(base: string, languages: readonly string[]): boolean {
  return base !== "original" && languages.some((l) => l in LOCAL_LANGUAGES);
}

/**
 * A showtime's version and audio from its version key (`original`, `local`, `dubbed`, ...), the
 * film's `languages` (`["ENGLISH"]`) and its `tags`; `undefined` for a key it can't read. An
 * original listed in English and other languages leaves the audio to the film's TMDb language.
 */
export function sensacineVersion(
  key: string,
  languages: readonly string[],
  tags: readonly string[] = [],
): VersionAudio | undefined {
  const base = baseVersion(key, tags);
  if (base === undefined) return undefined;
  if (base === "original") {
    if (!languages.includes("ENGLISH")) {
      return languages.length > 0
        ? { version: "original", audio_lang: "other" }
        : { version: "original" };
    }
    return languages.length === 1
      ? { version: "original", audio_lang: "en" }
      : { version: "original" };
  }
  if (sameLanguage(base, languages)) {
    return { version: base === "local" ? "original" : "dubbed", audio_lang: "other" };
  }
  // `local` with no film language can't tell a dub from the original.
  return base === "dubbed" || languages.length > 0
    ? { version: "dubbed", audio_lang: "other" }
    : undefined;
}

/** The language tags on a showtime, and the language each says is heard. */
const LANGUAGE_TAGS: Readonly<Record<string, string>> = {
  "Localization.Language.Catalan": "ca",
  "Localization.Language.Spanish": "es",
};

/**
 * As `sensacineVersion`, a local-language key heard in the tagged or only listed local language.
 * Rule: original only if that's the film's language; if unknown, a Catalan or Spanish film's drops.
 */
function readShowtime(
  key: string,
  languages: readonly string[],
  tags: readonly string[],
): LabelReading | undefined {
  const reading = sensacineVersion(key, languages, tags);
  const base = baseVersion(key, tags);
  if (reading === undefined || base === undefined || !sameLanguage(base, languages)) {
    return reading;
  }
  const listed = [...new Set(languages.flatMap((l) => LOCAL_LANGUAGES[l] ?? []))].sort();
  const tagged = tags.flatMap((t) => LANGUAGE_TAGS[t] ?? [])[0];
  const spoken = tagged ?? (listed.length === 1 ? listed[0] : undefined);
  return spoken === undefined ? { ...reading, spoken_either: listed } : { ...reading, spoken };
}

export interface SensacineOptions {
  /** Registry key to theatre id; narrowed in recordings. */
  ids?: Readonly<Record<string, string>>;
  /** How many days from today to ask for, at most. */
  daysAhead?: number;
  /** How many pages to ask for per theatre-day, at most. */
  pagesPerDay?: number;
}

export function sensacineProvider({
  ids = SENSACINE_IDS,
  daysAhead = WINDOW_DAYS,
  pagesPerDay = PAGES_PER_DAY,
}: SensacineOptions = {}): Provider {
  return {
    name: SENSACINE,
    fullProgramme: true,
    async fetch({ fetcher, now, registry, log, windDown }) {
      const dates = fetchDates(now, daysAhead);
      const missing = Object.keys(ids).filter((key) => !registry.has(key));
      if (missing.length > 0) {
        log.warn("sensacine_keys_not_in_registry", { provider: SENSACINE, keys: missing.sort() });
      }
      const theatres = Object.entries(ids).filter(([key]) => registry.has(key));

      let asked = 0;
      let failed = 0;

      /**
       * A theatre-day's films, page by page: `undefined` if the first page can't be read, and
       * `complete` false if a later one can't.
       */
      const fetchDay = async (cinema: string, id: string, date: string) => {
        const films: ListedFilm[] = [];
        let pages = 1;
        for (let page = 1; page <= Math.min(pages, pagesPerDay); page += 1) {
          asked += 1;
          try {
            const response = await getOk(
              fetcher,
              `${BASE_URL}/_/showtimes/theater-${id}/d-${date}/${page === 1 ? "" : `p-${String(page)}/`}`,
              { timeoutMs: TIMEOUT_MS },
            );
            const body: unknown = JSON.parse(response.text);
            const read = parsePage(body, cinema);
            if (read === undefined) throw new Error("not a showtimes page");
            films.push(...read);
            if (page === 1) pages = pageCount(body);
          } catch (error) {
            failed += 1;
            log.warn("sensacine_page_failed", {
              provider: SENSACINE,
              cinema,
              date,
              error: String(error),
            });
            return page === 1 ? undefined : { films, complete: false };
          }
        }
        return { films, complete: true };
      };

      const answered = new Set<string>();
      const lostFrom = new Map<string, string>();
      const unasked: string[] = [];
      const listed = await mapPool(theatres, CINEMA_WORKERS, async ([cinema, id]) => {
        const films: ListedFilm[] = [];
        let emptyDays = 0;
        for (const date of dates) {
          if (windDown?.aborted === true) {
            if (!lostFrom.has(cinema)) lostFrom.set(cinema, date);
            unasked.push(cinema);
            break;
          }
          const day = await fetchDay(cinema, id, date);
          if (day !== undefined) {
            answered.add(cinema);
            films.push(...day.films);
          }
          if (day?.complete !== true) {
            // A lost page says nothing about whether the listings ran out.
            emptyDays = 0;
            if (!lostFrom.has(cinema)) lostFrom.set(cinema, date);
            continue;
          }
          emptyDays = day.films.length === 0 ? emptyDays + 1 : 0;
          if (emptyDays === EMPTY_DAYS_TO_STOP) break;
        }
        return films;
      });

      reportPartialFailure(log, SENSACINE, "pages", { failed, total: asked });
      if (unasked.length > 0) {
        log.warn("sensacine_wound_down", { provider: SENSACINE, cinemas: unasked.sort() });
      }
      const all = listed.flat();
      return {
        films: filmsOnly(all, SENSACINE, log),
        cinemas: sourceCinemas(
          theatres.flatMap(([cinema]) => (answered.has(cinema) ? [cinema] : [])),
          all,
          now,
          lostFrom,
        ),
      };
    },
  };
}
