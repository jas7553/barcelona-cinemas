/**
 * The film-catalog site: a page of film cards, each linking to a detail page that groups showtime
 * chips by cinema. It lists only showings in English, all in the original version: their audio
 * comes from the film's language once it's known.
 */
import { load } from "cheerio";
import { addDays, isCalendarDay, madridWallClock } from "../../shared/madrid.ts";
import { NotConfiguredError } from "../errors.ts";
import { getOk } from "../http.ts";
import { normalizePremiumFormat, scrapedFilm } from "../normalize.ts";
import { readDaily } from "../reader/daily.ts";
import type { Converse } from "../reader/reader.ts";
import { logShadow } from "../reader/shadow.ts";
import { buildCinemaAliasLookup, isDroppedCinema, normalizeAlias } from "../registry.ts";
import type { Provider, ProviderContext, ScrapedFilm, ScrapedShowing } from "../types.ts";
import { buildShowing, ProviderParseError, sourceCinemas } from "./support.ts";

const ENGLISH_CINEMA_BCN = "english_cinema_bcn";

const TIMEOUT_MS = 15_000;

const MONTHS: ReadonlyMap<string, number> = new Map(
  ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map(
    (name, index) => [name, index + 1],
  ),
);

/** A listing more than this many days in the past is next year's. */
const ROLLOVER_DAYS = 8;

function calendarDay(year: number, month: number, day: number): string | undefined {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const date = `${year}-${pad(month)}-${pad(day)}`;
  return isCalendarDay(date) ? date : undefined;
}

/**
 * A chip's `data-showtime-label`, e.g. "Sun 13 Sept 20:45", as Madrid `date` and `time`. The year
 * comes from `today` (a Madrid `YYYY-MM-DD`), rolling over to next year for a date well past. The
 * month is matched on its first three letters: the site spells September "Sept". `undefined` for
 * anything else, including a day the month lacks.
 */
export function parseShowtimeLabel(
  label: string,
  today: string,
): { date: string; time: string } | undefined {
  const parts = label.split(/\s+/).filter(Boolean);
  const [, dayText, monthText, time] = parts;
  if (parts.length !== 4 || dayText === undefined || monthText === undefined || time === undefined)
    return undefined;
  const month = MONTHS.get(monthText.slice(0, 3));
  if (month === undefined || !/^\d+$/.test(dayText)) return undefined;
  const day = Number(dayText);
  const year = Number(today.slice(0, 4));
  const candidate = calendarDay(year, month, day);
  if (candidate === undefined) return undefined;
  const resolved =
    candidate < addDays(today, -ROLLOVER_DAYS) ? calendarDay(year + 1, month, day) : candidate;
  return resolved === undefined ? undefined : { date: resolved, time };
}

export interface EnglishCinemaBcnOptions {
  /** The catalog page; kept out of the repo. */
  feedUrl: string | undefined;
  /** The page reader's model, in shadow: its films are compared with the parser's, not returned. */
  converse?: Converse;
}

/** A showtime as the site lists it: in English, in the original version, maybe in a premium format. */
function englishShowing(
  cinema: string,
  date: string,
  time: string,
  tags: readonly string[],
): ScrapedShowing | undefined {
  const premiumTag = tags.find((tag) => normalizePremiumFormat(tag) !== undefined);
  return buildShowing({
    cinema,
    date,
    time,
    reading: { version: "original" },
    premium_format: premiumTag === undefined ? undefined : normalizePremiumFormat(premiumTag),
    labels: { format: premiumTag?.trim() },
  });
}

/** The model's reading of the film pages, logged against the parser's films. */
async function shadowRead(
  pages: readonly { url: string; html: string }[],
  parsed: readonly ScrapedFilm[],
  converse: Converse,
  { now, log, registry, previousReadings = {}, windDown, archive }: ProviderContext,
) {
  const aliasLookup = buildCinemaAliasLookup(registry, ENGLISH_CINEMA_BCN);
  const readings = await readDaily(pages, {
    converse,
    now,
    previous: previousReadings,
    checks: {
      knownCinema: (name) => aliasLookup.has(normalizeAlias(name)) || isDroppedCinema(name),
    },
    log,
    provider: ENGLISH_CINEMA_BCN,
    windDown,
    archive,
  });
  const films = readings.pages.flatMap((reading) => {
    if (reading === undefined) return [];
    const showings = reading.showings.flatMap(({ cinema: name, date, time, labels }) => {
      const cinema = aliasLookup.get(normalizeAlias(name));
      const showing = cinema === undefined ? undefined : englishShowing(cinema, date, time, labels);
      return showing ?? [];
    });
    return showings.length > 0 ? [scrapedFilm(reading.title, reading.imdbId, showings)] : [];
  });
  logShadow(log, now, ENGLISH_CINEMA_BCN, parsed, films, readings);
  return readings.stored;
}

export function englishCinemaBcnProvider(options: EnglishCinemaBcnOptions): Provider {
  return {
    name: ENGLISH_CINEMA_BCN,
    secretUrls: true,
    async fetch(ctx) {
      const { fetcher, now, registry, log } = ctx;
      if (options.feedUrl === undefined)
        throw new NotConfiguredError("LISTINGS_FEED_URL is not set");
      const feed = await getOk(fetcher, options.feedUrl, { timeoutMs: TIMEOUT_MS });
      const $feed = load(feed.text);
      const cards = $feed("a.film-card").toArray();
      if (cards.length === 0) {
        throw new ProviderParseError("Could not find film listing cards on page");
      }

      const today = madridWallClock(now).date;
      const aliasLookup = buildCinemaAliasLookup(registry, ENGLISH_CINEMA_BCN);
      const seenNames = new Set<string>();
      const answered = new Set<string>();
      const films: ScrapedFilm[] = [];
      const pages: { url: string; html: string }[] = [];

      for (const card of cards) {
        const title = $feed(card).attr("data-title")?.trim() ?? "";
        const href = $feed(card).attr("href");
        if (!title || !href) continue;

        const page = await getOk(fetcher, new URL(href, feed.url).href, { timeoutMs: TIMEOUT_MS });
        pages.push({ url: page.url, html: page.text });
        const $ = load(page.text);
        const showings: ScrapedShowing[] = [];

        for (const block of $("div.cinema-block").toArray()) {
          const name = $(block).find("h3.cinema-block-name").first();
          if (name.length === 0) continue;
          const cinemaName = name.text().trim();
          seenNames.add(cinemaName);
          const cinema = aliasLookup.get(normalizeAlias(cinemaName));
          if (cinema !== undefined) answered.add(cinema);

          for (const chip of $(block).find("a.showtime-chip").toArray()) {
            const when = parseShowtimeLabel($(chip).attr("data-showtime-label") ?? "", today);
            if (when === undefined || cinema === undefined) continue;
            const tags = $(chip)
              .find("span.showtime-tag")
              .toArray()
              .map((tag) => $(tag).text());
            const showing = englishShowing(cinema, when.date, when.time, tags);
            if (showing !== undefined) showings.push(showing);
          }
        }
        if (showings.length > 0) films.push(scrapedFilm(title, undefined, showings));
      }

      const unrecognized = [...seenNames].filter(
        (name) => !aliasLookup.has(normalizeAlias(name)) && !isDroppedCinema(name),
      );
      if (unrecognized.length > 0) {
        log.warn("unrecognized_cinema_names", {
          provider: ENGLISH_CINEMA_BCN,
          names: unrecognized.sort(),
        });
      }
      const readings = options.converse && (await shadowRead(pages, films, options.converse, ctx));
      return {
        films,
        ...(readings && { readings }),
        entry: feed,
        cinemas: sourceCinemas(
          answered,
          films.map((film) => ({ film, kinds: [] })),
          now,
        ),
      };
    },
  };
}
