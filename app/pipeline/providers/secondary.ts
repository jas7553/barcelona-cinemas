/**
 * The shop-feed site: one page whose `window.shops` script holds every cinema's events and
 * performances, with a ticket-URL template per cinema.
 */
import { z } from "zod";
import { NotConfiguredError } from "../errors.ts";
import { type FetchResponse, getOk } from "../http.ts";
import type { Logger } from "../log.ts";
import {
  ADMIT_ONE_ENGLISH,
  normalizeAudioLang,
  normalizeSubtitleLang,
  scrapedFilm,
} from "../normalize.ts";
import { buildCinemaAliasLookup, normalizeAlias, type CinemaRegistry } from "../registry.ts";
import type { Provider, ScrapedShowing, VersionAudio } from "../types.ts";
import {
  buildShowing,
  filmsOnly,
  ProviderParseError,
  sourceCinemas,
  type LabelReading,
  type ListedFilm,
} from "./support.ts";

const SECONDARY = "secondary";

const TIMEOUT_MS = 20_000;

const WINDOW_SHOPS = /window\.shops\s*=\s*(\{.*?\});/s;

const text = z.string().optional().catch(undefined);

const Shop = z.looseObject({
  label: text,
  name: text,
  slug: text,
  code: text,
  shop_url: text,
  events: z.array(z.unknown()).optional().catch(undefined),
});

/**
 * A language label: absent is blank, and any value that isn't a string (`null` too) is written out,
 * so it reads as a language that isn't English.
 */
const languageLabel = z
  .unknown()
  .transform((value) =>
    value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value),
  );

const Event = z.looseObject({
  name: text,
  imdbid: text,
  /** "VOSE", "DOBLADA ESP". */
  version: text,
  /** The Spanish title; may carry a version the label leaves blank: "Call Me by Your Name (VOSE)". */
  locale_title: text,
  /** Comma-separated categories: "Eventos,Opera y Ballet". */
  keywords: text,
  language: languageLabel,
  subtitles_lang: languageLabel,
  performances: z.array(z.unknown()).optional().catch(undefined),
});

const Performance = z.looseObject({
  schedule_date: text,
  time: text,
  performance_code: text,
});

/** The shops by id; throws `ProviderParseError` when the page has no readable payload. */
export function extractShops(page: Pick<FetchResponse, "url" | "text">): Record<string, unknown> {
  const match = WINDOW_SHOPS.exec(page.text);
  if (match?.[1] === undefined) {
    throw new ProviderParseError("Could not find window.shops payload on listings page", { page });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(match[1]);
  } catch (error) {
    throw new ProviderParseError("Could not decode shops payload", { cause: error, page });
  }
  const shops = z.record(z.string(), z.unknown()).safeParse(payload);
  if (!shops.success) throw new ProviderParseError("Shops payload was not an object", { page });
  return shops.data;
}

/**
 * A shop's ticket template and theatre code, or `undefined` when the template lacks exactly three
 * `%s` (performance code, language, theatre) or the shop has no code.
 */
function bookingTemplate(
  shop: z.infer<typeof Shop>,
): { template: string; theatre: string } | undefined {
  const { shop_url: template, code: theatre } = shop;
  const exactlyThree = template?.split("%s").length === 4;
  return template !== undefined && exactlyThree && theatre ? { template, theatre } : undefined;
}

/**
 * Fills the three `%s` left to right by replacement, not formatting: a pre-encoded "%20" elsewhere
 * in the template must not break the fetch. Each value is substituted into the string so far, so a
 * `%s` inside a value would take the next one's place.
 */
export function fillTemplate(template: string, values: readonly string[]): string {
  return values.reduce((url, value) => url.replace("%s", () => value), template);
}

const nonEmpty = (value: string | undefined): string | undefined =>
  value === "" ? undefined : value;

/** Version labels naming only the language heard: a Spanish film in Spanish, or a dub. */
const SPOKEN: Readonly<Record<string, string>> = { ESP: "es", CAT: "ca" };

interface EventLabels {
  version: string;
  language: string;
  subtitles: string;
}

function firstWord(label: string): string {
  return (
    label
      .trim()
      .toUpperCase()
      .split(/[\s-]+/)[0] ?? ""
  );
}

/**
 * An event's version and audio from its `version` ("VOSE", "DOBLADA ESP"), `language` and
 * `subtitles_lang` labels; `undefined` when they don't say.
 */
export function secondaryVersion({
  version,
  language,
  subtitles,
}: EventLabels): VersionAudio | undefined {
  const word = firstWord(version);
  const audio_lang = normalizeAudioLang(language);
  const original: VersionAudio =
    audio_lang === undefined ? { version: "original" } : { version: "original", audio_lang };
  if (/^V\.?O/.test(word)) return original;
  // The language label is sometimes the film's own, sometimes the dub's: never a dub's audio.
  if (word === "DOBLADA") return { version: "dubbed", audio_lang: "other" };
  if (word in SPOKEN) return { version: "original", audio_lang: "other" };
  // Without a version label, subtitles still mark the original version.
  if (word === "" && audio_lang !== undefined && subtitles.trim() !== "") return original;
  return undefined;
}

/** An original-version tag closing a title, "(VOSE)" or "(V.O.)"; `""` when there is none. */
function versionInTitle(title: string | undefined): string {
  return /\((V\.?O[^)]*)\)\s*$/i.exec(title ?? "")?.[1] ?? "";
}

function readLabels(labels: EventLabels): LabelReading | undefined {
  const reading = secondaryVersion(labels);
  const spoken = SPOKEN[firstWord(labels.version)];
  return reading && spoken !== undefined ? { ...reading, spoken } : reading;
}

/**
 * Every event of every recognized shop, in any language, with its raw labels and categories; and
 * the cinemas of those shops.
 */
export function parseShops(
  shops: Readonly<Record<string, unknown>>,
  registry: CinemaRegistry,
  log: Logger,
): { films: ListedFilm[]; cinemas: string[] } {
  const aliasLookup = buildCinemaAliasLookup(registry, SECONDARY);

  const films: ListedFilm[] = [];
  const cinemas = new Set<string>();
  const unrecognized = new Set<string>();

  for (const value of Object.values(shops)) {
    const parsedShop = Shop.safeParse(value);
    if (!parsedShop.success) continue;
    const shop = parsedShop.data;

    const aliases = [shop.label ?? "", shop.name ?? "", shop.slug ?? "", shop.code ?? ""];
    const cinema = aliases
      .map((alias) => aliasLookup.get(normalizeAlias(alias)))
      .find((key) => key !== undefined);
    if (cinema === undefined) {
      for (const alias of aliases) if (alias) unrecognized.add(alias);
      continue;
    }
    cinemas.add(cinema);
    const booking = bookingTemplate(shop);

    for (const rawEvent of shop.events ?? []) {
      const event = Event.safeParse(rawEvent);
      if (!event.success) continue;
      const { name, performances, language, subtitles_lang: subtitles } = event.data;
      if (!name?.trim() || !performances || performances.length === 0) continue;

      const version = nonEmpty(event.data.version) ?? versionInTitle(event.data.locale_title);
      const reading = readLabels({ version, language, subtitles });
      const subtitle_lang = normalizeSubtitleLang(subtitles);
      const showings: ScrapedShowing[] = [];
      for (const rawPerformance of performances) {
        const performance = Performance.safeParse(rawPerformance);
        if (!performance.success) continue;
        const { schedule_date: day, time, performance_code: code } = performance.data;
        if (day?.length !== 8 || time === undefined || time.length < 12) continue;
        const showing = buildShowing({
          cinema,
          date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
          time: `${time.slice(8, 10)}:${time.slice(10, 12)}`,
          reading,
          subtitle_lang,
          booking_url:
            booking && code
              ? fillTemplate(booking.template, [code, ADMIT_ONE_ENGLISH, booking.theatre])
              : undefined,
          labels: { version, audio: language, subtitles },
        });
        if (showing !== undefined) showings.push(showing);
      }
      if (showings.length === 0) continue;
      films.push({
        film: scrapedFilm(name.trim(), nonEmpty(event.data.imdbid?.trim()), showings),
        kinds: (event.data.keywords ?? "").split(",").filter((kind) => kind.trim() !== ""),
      });
    }
  }

  if (unrecognized.size > 0) {
    log.warn("unrecognized_cinema_labels", {
      provider: SECONDARY,
      labels: [...unrecognized].sort(),
    });
  }
  return { films, cinemas: [...cinemas] };
}

export interface SecondaryOptions {
  /** The listings page; kept out of the repo. */
  listingsUrl: string | undefined;
}

export function secondaryProvider(options: SecondaryOptions): Provider {
  return {
    name: SECONDARY,
    secretUrls: true,
    fullProgramme: true,
    async fetch({ fetcher, now, registry, log }) {
      if (options.listingsUrl === undefined) {
        throw new NotConfiguredError("SECONDARY_LISTINGS_URL is not set");
      }
      const page = await getOk(fetcher, options.listingsUrl, { timeoutMs: TIMEOUT_MS });
      const shops = extractShops(page);
      const { films, cinemas } = parseShops(shops, registry, log);
      return {
        films: filmsOnly(films, SECONDARY, log),
        entry: page,
        cinemas: sourceCinemas(cinemas, films, now),
      };
    },
  };
}
