/**
 * What the four providers share: their failure type, a bounded-concurrency map, showing assembly,
 * and what they report beyond their films.
 */
import { addDays, cinemaDay } from "../../shared/madrid.ts";
import { isEvent } from "../events.ts";
import type { FetchResponse } from "../http.ts";
import type { Logger } from "../log.ts";
import { showingStart } from "../normalize.ts";
import type {
  PremiumFormat,
  ScrapedFilm,
  ScrapedShowing,
  SourceCinema,
  SubtitleLang,
  VersionAudio,
} from "../types.ts";

/** A source's page did not have the shape the provider reads. */
export class ProviderParseError extends Error {
  override readonly name = "ProviderParseError";
  /** The response it read, for diagnostics. */
  readonly page: Pick<FetchResponse, "url" | "text"> | undefined;

  constructor(
    message: string,
    options: ErrorOptions & { page?: Pick<FetchResponse, "url" | "text"> } = {},
  ) {
    super(message, options);
    this.page = options.page;
  }
}

/** `fn` over `items`, at most `limit` at a time; results in the order of `items`. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const pending = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of pending) results[index] = await fn(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A showing's version and audio as its labels read, and `ScrapedShowing.spoken` when they name it. */
export interface LabelReading extends VersionAudio {
  spoken?: string;
  spoken_either?: readonly string[];
}

export interface ShowingParts {
  cinema: string;
  /** Madrid `YYYY-MM-DD` and `HH:MM`. */
  date: string;
  time: string;
  /** From the labels; `undefined` when they can't be read. */
  reading: LabelReading | undefined;
  subtitle_lang?: SubtitleLang | undefined;
  premium_format?: PremiumFormat | undefined;
  booking_url?: string | undefined;
  /** The source's own words; blank ones are left out. */
  labels?: {
    version?: string | undefined;
    audio?: string | undefined;
    subtitles?: string | undefined;
    format?: string | undefined;
  };
}

/** `undefined` when the date and time are not a Madrid wall-clock time. */
export function buildShowing(parts: ShowingParts): ScrapedShowing | undefined {
  const starts_at = showingStart(parts.date, parts.time);
  if (starts_at === undefined) return undefined;
  const { version, audio, subtitles, format } = parts.labels ?? {};
  const labels = {
    ...(version && { version }),
    ...(audio && { audio }),
    ...(subtitles && { subtitles }),
    ...(format && { format }),
  };
  const { reading } = parts;
  return {
    cinema: parts.cinema,
    starts_at,
    ...(reading !== undefined && { version: reading.version }),
    ...(reading?.audio_lang !== undefined && { audio_lang: reading.audio_lang }),
    ...(reading?.spoken !== undefined && { spoken: reading.spoken }),
    ...(reading?.spoken_either !== undefined && { spoken_either: reading.spoken_either }),
    ...(parts.subtitle_lang !== undefined && { subtitle_lang: parts.subtitle_lang }),
    ...(parts.premium_format !== undefined && { premium_format: parts.premium_format }),
    ...(parts.booking_url !== undefined && { booking_url: parts.booking_url }),
    ...(Object.keys(labels).length > 0 && { labels }),
  };
}

/** A parsed item, and the source's labels for what kind of item it is (see `isEvent`). */
export interface ListedFilm {
  film: ScrapedFilm;
  kinds: readonly string[];
}

/**
 * The last of `days` from `today` before the programme stops: at two empty days in a row, or at one
 * empty day the next two days don't both follow, as a lone day after it is likely a presale. An
 * empty `today` is passed over. Undefined when nothing is listed before the stop.
 */
export function lastDayBeforeGap(days: ReadonlySet<string>, today: string): string | undefined {
  let last: string | undefined;
  for (let day = today; ; day = addDays(day, 1)) {
    if (days.has(day)) {
      last = day;
      continue;
    }
    const next = addDays(day, 1);
    const resumes =
      last === undefined
        ? day === today && days.has(next)
        : days.has(next) && days.has(addDays(next, 1));
    if (!resumes) return last;
  }
}

/**
 * For every cinema in `answered`, the last cinema day `listed` holds films there before the
 * programme stops, from the cinema day of `now` (see `lastDayBeforeGap`): a presale months ahead
 * says nothing about the days between. Events don't count (see `isEvent`): a concert after the
 * films run out doesn't publish the days before it. Films with unreadable labels do.
 *
 * `lostFrom` maps a cinema to the first day the source couldn't read for it (a failed page, or one
 * never asked for): that day may hold showings, so the last day counted is the one before it, and
 * the cinema reports it.
 */
export function sourceCinemas(
  answered: Iterable<string>,
  listed: readonly ListedFilm[],
  now: Date,
  lostFrom: ReadonlyMap<string, string> = new Map(),
): Record<string, SourceCinema> {
  const filmDays = new Map<string, Set<string>>();
  const films = listed.flatMap(({ film, kinds }) =>
    isEvent({ title: film.title, kinds }) ? [] : [film],
  );
  for (const { cinema, starts_at } of films.flatMap(({ showings }) => showings)) {
    const day = cinemaDay(new Date(starts_at));
    const lost = lostFrom.get(cinema);
    if (lost !== undefined && day >= lost) continue;
    const days = filmDays.get(cinema) ?? new Set<string>();
    days.add(day);
    filmDays.set(cinema, days);
  }
  const today = cinemaDay(now);
  return Object.fromEntries(
    [...answered].map((cinema): [string, SourceCinema] => {
      const days = filmDays.get(cinema);
      const day = days === undefined ? undefined : lastDayBeforeGap(days, today);
      const lost = lostFrom.get(cinema);
      return [
        cinema,
        {
          ...(day !== undefined && { published_through: day }),
          ...(lost !== undefined && { lost_from: lost }),
        },
      ];
    }),
  );
}

/**
 * The films `listed` holds, events and showings whose version the labels don't give left out, and
 * films left with no showings dropped. Logs what it left out.
 */
export function filmsOnly(
  listed: readonly ListedFilm[],
  provider: string,
  log: Logger,
): ScrapedFilm[] {
  const events = new Set<string>();
  const unknown = new Map<string, number>();
  const films = listed.flatMap(({ film, kinds }) => {
    if (isEvent({ title: film.title, kinds })) {
      events.add(film.title);
      return [];
    }
    const showings = film.showings.filter((showing) => {
      if (showing.version !== undefined) return true;
      const label = JSON.stringify(showing.labels ?? {});
      unknown.set(label, (unknown.get(label) ?? 0) + 1);
      return false;
    });
    return showings.length > 0 ? [{ ...film, showings }] : [];
  });
  if (events.size > 0) log.info("events_excluded", { provider, titles: [...events].sort() });
  if (unknown.size > 0) {
    log.warn("version_unknown", {
      provider,
      showing_count: [...unknown.values()].reduce((sum, n) => sum + n, 0),
      labels: Object.fromEntries([...unknown].sort(([, a], [, b]) => b - a)),
    });
  }
  return films;
}
