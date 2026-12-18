/**
 * Espai Texas's own programme: a page of film cards, each with its version tag ("/ VOSC") and dates,
 * linking to a film page of sessions read by the page reader's model.
 */
import { load } from "cheerio";
import { NotConfiguredError } from "../errors.ts";
import { getOk } from "../http.ts";
import { scrapedFilm } from "../normalize.ts";
import { readDaily, ReaderFailedError } from "../reader/daily.ts";
import type { Converse } from "../reader/reader.ts";
import type { Provider, ScrapedFilm, SubtitleLang } from "../types.ts";
import {
  buildShowing,
  filmsOnly,
  ProviderParseError,
  sourceCinemas,
  type LabelReading,
} from "./support.ts";

const ESPAI_TEXAS = "espai_texas";
/** Registry key. */
const CINEMA = "EspaiTexas";
const PROGRAMME_URL = "https://espaitexas.cat/cartellera-cinema/";

const TIMEOUT_MS = 15_000;

const SUBTITLES: Readonly<Record<string, SubtitleLang>> = { C: "ca", E: "es", I: "en" };

/**
 * A card's version tag: "VO", "VOSC" (Catalan subtitles), "VOSE", "DOB. CAT"; `undefined` for any
 * other.
 */
export function texasVersion(
  tag: string,
): (LabelReading & { subtitle_lang?: SubtitleLang }) | undefined {
  const word = tag
    .replace(/^\s*\/\s*/, "")
    .toUpperCase()
    .replace(/[\s.]/g, "");
  if (word.startsWith("DOB")) return { version: "dubbed", audio_lang: "other" };
  const original = /^VO(?:S([CEI]))?$/.exec(word);
  if (original === null) return undefined;
  const subtitles = original[1] === undefined ? undefined : SUBTITLES[original[1]];
  return subtitles === undefined
    ? { version: "original" }
    : { version: "original", subtitle_lang: subtitles };
}

export function espaiTexasProvider(options: { converse: Converse | undefined }): Provider {
  return {
    name: ESPAI_TEXAS,
    fullProgramme: true,
    async fetch({ fetcher, now, log, previousReadings = {}, windDown, archive }) {
      if (options.converse === undefined) throw new NotConfiguredError("no page reader model");
      const programme = await getOk(fetcher, PROGRAMME_URL, { timeoutMs: TIMEOUT_MS });
      const $programme = load(programme.text);
      const cards = $programme("div.espectacle").toArray();
      if (cards.length === 0) {
        throw new ProviderParseError("Could not find film cards on the programme page", {
          page: programme,
        });
      }

      const listed: { title: string; tag: string; year?: number }[] = [];
      const pages: { url: string; html: string }[] = [];
      for (const card of cards) {
        const link = $programme(card).find(".title a").first();
        const title = link.text().trim();
        const href = link.attr("href");
        // A card without dates is announced, not yet on sale.
        if (!title || !href || $programme(card).find(".dates").text().trim() === "") continue;
        const page = await getOk(fetcher, new URL(href, programme.url).href, {
          timeoutMs: TIMEOUT_MS,
        });
        const year = /\bAny:\s*(\d{4})\b/.exec(load(page.text).text())?.[1];
        listed.push({
          title,
          tag: $programme(card).find(".d").first().text(),
          ...(year !== undefined && { year: Number(year) }),
        });
        pages.push({ url: page.url, html: page.text });
      }

      const readings = await readDaily(pages, {
        converse: options.converse,
        now,
        previous: previousReadings,
        checks: {},
        log,
        provider: ESPAI_TEXAS,
        windDown,
        archive,
      });
      if (readings.failed) throw new ReaderFailedError("the model failed to read the film pages");

      const films: ScrapedFilm[] = [];
      readings.pages.forEach((reading, index) => {
        const card = listed[index];
        if (reading === undefined || card === undefined) return;
        const version = texasVersion(card.tag);
        const showings = reading.showings.flatMap(
          ({ date, time, booking_url }) =>
            buildShowing({
              cinema: CINEMA,
              date,
              time,
              reading: version,
              subtitle_lang: version?.subtitle_lang,
              booking_url,
              labels: { version: card.tag.replace(/^\s*\/\s*/, "").trim() },
            }) ?? [],
        );
        if (showings.length === 0) return;
        const film = scrapedFilm(card.title, reading.imdbId, showings);
        films.push(card.year === undefined ? film : { ...film, year: card.year });
      });

      const listedFilms = films.map((film) => ({ film, kinds: [] }));
      return {
        films: filmsOnly(listedFilms, ESPAI_TEXAS, log),
        readings: readings.stored,
        entry: programme,
        cinemas: sourceCinemas([CINEMA], listedFilms, now),
      };
    },
  };
}
