/**
 * What the four providers share: their failure type, a bounded-concurrency map, showing assembly,
 * and what they report beyond their films.
 */
import { addDays, cinemaDay } from "../../shared/madrid.ts";
import { isEvent } from "../events.ts";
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
 * The last of `days` before the first run of two or more days without any, counting from `today`.
 * Undefined when `today` and the day after are both empty.
 */
export function lastDayBeforeGap(days: ReadonlySet<string>, today: string): string | undefined {
  let last: string | undefined;
  let empty = 0;
  for (let day = today; empty < 2; day = addDays(day, 1)) {
    if (days.has(day)) {
      last = day;
      empty = 0;
    } else {
      empty += 1;
    }
  }
  return last;
}

/**
 * For every cinema in `answered`, the last cinema day `films` list there before a gap of two or
 * more days, from the cinema day of `now` (see `lastDayBeforeGap`): a presale months ahead says
 * nothing about the days between. Pass every film the source listed, events and unreadable labels
 * included: they are listings too.
 *
 * `lostFrom` maps a cinema to the first day the source couldn't read for it (a failed page, or one
 * never asked for): that day may hold showings, so the last day counted is the one before it.
 */
export function sourceCinemas(
  answered: Iterable<string>,
  films: readonly ScrapedFilm[],
  now: Date,
  lostFrom: ReadonlyMap<string, string> = new Map(),
): Record<string, SourceCinema> {
  const listed = new Map<string, Set<string>>();
  for (const { cinema, starts_at } of films.flatMap(({ showings }) => showings)) {
    const day = cinemaDay(new Date(starts_at));
    const lost = lostFrom.get(cinema);
    if (lost !== undefined && day >= lost) continue;
    const days = listed.get(cinema) ?? new Set<string>();
    days.add(day);
    listed.set(cinema, days);
  }
  const today = cinemaDay(now);
  return Object.fromEntries(
    [...answered].map((cinema): [string, SourceCinema] => {
      const days = listed.get(cinema);
      const day = days === undefined ? undefined : lastDayBeforeGap(days, today);
      return [cinema, day === undefined ? {} : { published_through: day }];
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
