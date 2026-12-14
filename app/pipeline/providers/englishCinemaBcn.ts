/**
 * The film-catalog site: a page of film cards, each linking to a detail page that groups showtimes
 * by cinema, read by the page reader's model. It lists only showings in English, all in the original
 * version: their audio comes from the film's language once it's known.
 */
import { load } from "cheerio";
import { NotConfiguredError } from "../errors.ts";
import { getOk } from "../http.ts";
import { normalizePremiumFormat, scrapedFilm } from "../normalize.ts";
import { readDaily, ReaderFailedError } from "../reader/daily.ts";
import type { Converse } from "../reader/reader.ts";
import { buildCinemaAliasLookup, isDroppedCinema, normalizeAlias } from "../registry.ts";
import type { Provider, ScrapedFilm, ScrapedShowing } from "../types.ts";
import { buildShowing, ProviderParseError, sourceCinemas } from "./support.ts";

const ENGLISH_CINEMA_BCN = "english_cinema_bcn";

const TIMEOUT_MS = 15_000;

export interface EnglishCinemaBcnOptions {
  /** The catalog page; kept out of the repo. */
  feedUrl: string | undefined;
  converse: Converse | undefined;
}

/**
 * A showtime as the site lists it: in English, in the original version, maybe in a premium format.
 * The site prints each tag as one word ("VOSE", "IMAX"), which the model joins into one label.
 */
function englishShowing(
  cinema: string,
  date: string,
  time: string,
  labels: readonly string[],
): ScrapedShowing | undefined {
  const premiumTag = labels
    .flatMap((label) => label.split(/\s+/))
    .find((tag) => normalizePremiumFormat(tag) !== undefined);
  return buildShowing({
    cinema,
    date,
    time,
    reading: { version: "original" },
    premium_format: premiumTag === undefined ? undefined : normalizePremiumFormat(premiumTag),
    labels: { format: premiumTag?.trim() },
  });
}

export function englishCinemaBcnProvider(options: EnglishCinemaBcnOptions): Provider {
  return {
    name: ENGLISH_CINEMA_BCN,
    secretUrls: true,
    async fetch({ fetcher, now, registry, log, previousReadings = {}, windDown, archive }) {
      if (options.feedUrl === undefined)
        throw new NotConfiguredError("LISTINGS_FEED_URL is not set");
      if (options.converse === undefined) throw new NotConfiguredError("no page reader model");
      const feed = await getOk(fetcher, options.feedUrl, { timeoutMs: TIMEOUT_MS });
      const $feed = load(feed.text);
      const cards = $feed("a.film-card").toArray();
      if (cards.length === 0) {
        throw new ProviderParseError("Could not find film listing cards on page");
      }

      const titles: string[] = [];
      const pages: { url: string; html: string }[] = [];
      for (const card of cards) {
        const title = $feed(card).attr("data-title")?.trim() ?? "";
        const href = $feed(card).attr("href");
        if (!title || !href) continue;
        const page = await getOk(fetcher, new URL(href, feed.url).href, { timeoutMs: TIMEOUT_MS });
        titles.push(title);
        pages.push({ url: page.url, html: page.text });
      }

      const aliasLookup = buildCinemaAliasLookup(registry, ENGLISH_CINEMA_BCN);
      const readings = await readDaily(pages, {
        converse: options.converse,
        now,
        previous: previousReadings,
        checks: {},
        log,
        provider: ENGLISH_CINEMA_BCN,
        windDown,
        archive,
      });
      if (readings.failed) throw new ReaderFailedError("the model failed to read the film pages");

      const seenNames = new Set<string>();
      const answered = new Set<string>();
      const films: ScrapedFilm[] = [];
      readings.pages.forEach((reading, index) => {
        if (reading === undefined) return;
        const showings = reading.showings.flatMap(({ cinema: name, date, time, labels }) => {
          seenNames.add(name);
          const cinema = aliasLookup.get(normalizeAlias(name));
          if (cinema === undefined) return [];
          answered.add(cinema);
          return englishShowing(cinema, date, time, labels) ?? [];
        });
        if (showings.length > 0) {
          films.push(scrapedFilm(titles[index] ?? reading.title, reading.imdbId, showings));
        }
      });

      const unrecognized = [...seenNames].filter(
        (name) => !aliasLookup.has(normalizeAlias(name)) && !isDroppedCinema(name),
      );
      if (unrecognized.length > 0) {
        log.warn("unrecognized_cinema_names", {
          provider: ENGLISH_CINEMA_BCN,
          names: unrecognized.sort(),
        });
      }
      return {
        films,
        readings: readings.stored,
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
