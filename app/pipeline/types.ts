/**
 * What the providers produce, before reconciliation and enrichment. These are the pipeline's own
 * types, not the published document's: slice 3 maps them to `app/shared/listings.ts`.
 */
import type { Showing } from "../shared/listings.ts";
import type { Fetcher } from "./http.ts";
import type { Logger } from "./log.ts";
import type { PageReading, PageShowing } from "./reader/reader.ts";
import type { CinemaRegistry } from "./registry.ts";

/** `none`: there is no dialogue, so the film's language says nothing about what's heard. */
export type AudioLang = "en" | "other" | "none";
type Version = Showing["version"];

/** A showing's version, and the language heard when its source says. */
export interface VersionAudio {
  version: Version;
  audio_lang?: AudioLang;
}
export type SubtitleLang = "en" | "es" | "ca";

/** Premium large formats, matched as substrings of source labels by `normalizePremiumFormat`. */
export const PREMIUM_FORMATS = ["imax"] as const;
export type PremiumFormat = (typeof PREMIUM_FORMATS)[number];

/** A source's own words for a showing, kept so later stages can re-read them. */
interface SourceLabels {
  /** e.g. Verdi's "V.O.S.E.", SensaCine's "original". */
  version?: string;
  audio?: string;
  subtitles?: string;
  format?: string;
}

export interface ScrapedShowing {
  /** Registry key, e.g. `"VP"`. */
  cinema: string;
  /** Madrid wall clock at Madrid's offset, from `showingStart()`. */
  starts_at: string;
  /** From the source's labels; a showing without one is never published. */
  version?: Version;
  audio_lang?: AudioLang;
  /**
   * The language heard (`"es"`), when the source names only that and it may be the film's own: a
   * Spanish film in Spanish, or a dub. `version` is then provisional until `resolveVersions`.
   */
  spoken?: string;
  /**
   * Like `spoken`, when the source lists the film in several languages it may be heard in and
   * doesn't say which: it's one of these.
   */
  spoken_either?: readonly string[];
  subtitle_lang?: SubtitleLang;
  premium_format?: PremiumFormat;
  booking_url?: string;
  /** Kept in the refresh state, never published. */
  sold_out?: true;
  labels?: SourceLabels;
  /** The providers that listed it, by name; set by `collect`. */
  sources?: readonly string[];
}

export interface ScrapedFilm {
  /** As the source lists it. */
  title: string;
  imdb_id?: string;
  /** Release year, when the source gives one: it picks between same-title films on TMDb. */
  year?: number;
  showings: ScrapedShowing[];
}

/** The page a provider's listings hang off, for telling a blocked host from an empty programme. */
interface EntryPage {
  url: string;
  status: number;
  contentType: string;
  text: string;
}

/** What a source listed at one registry cinema, whatever the language or kind of each item. */
export interface SourceCinema {
  /**
   * The last cinema day it lists films there before the programme stops (see `sourceCinemas`);
   * absent when it lists none there.
   */
  published_through?: string;
  /** The first day it couldn't read there, which may hold showings. */
  lost_from?: string;
}

export interface ProviderResult {
  films: ScrapedFilm[];
  entry?: EntryPage;
  /** Registry key to what the source listed there, for every cinema it answered for. */
  cinemas?: Readonly<Record<string, SourceCinema>>;
  /** The model reader's page readings, for the next refresh's `previousReadings`. */
  readings?: StoredReadings;
}

/** Everything a pipeline stage reads from outside itself. */
export interface PipelineContext {
  fetcher: Fetcher;
  /** The refresh's instant; nothing below the entry point reads the clock. */
  now: Date;
  registry: CinemaRegistry;
  log: Logger;
}

export interface ProviderContext extends PipelineContext {
  /** Every film the previous refresh's providers returned; empty on a cold start. */
  previousFilms: readonly ScrapedFilm[];
  /** This provider's page readings from the previous refresh; empty on a cold start. */
  previousReadings?: StoredReadings;
  /**
   * Aborts shortly before the collection deadline, past which a provider still running is cut off:
   * one that can return part of its listings stops asking and returns what it read.
   */
  windDown?: AbortSignal;
  /** Where the model reader's pages go for the run's archive. */
  archive?: ArchiveSink;
}

/** A page the model reader was given, and what came of it. */
export interface ArchivedPage {
  provider: string;
  url: string;
  /** The page's showtime fingerprint as the model read it. */
  showtimes: string[];
  outcome: "read" | "reused" | "error" | "skipped";
  /** Read: with the problems left after any retry. Reused: the stored reading. */
  reading?: PageReading | StoredReading;
  /** Each reply's content in turn, retries included. */
  replies?: unknown[][];
  error?: string;
}

export interface ArchiveSink {
  page(entry: ArchivedPage): void;
}

export interface Provider {
  readonly name: string;
  /** Its URLs are secrets: logs name neither them nor their host. */
  readonly secretUrls?: boolean;
  /** It lists every showing at the cinemas it answers for, not just some of them. */
  readonly fullProgramme?: boolean;
  fetch(ctx: ProviderContext): Promise<ProviderResult>;
}

/** A page's last clean reading, as the refresh state stores it. */
export interface StoredReading {
  /** The cinema day it was read. */
  day: string;
  /** The page's showtimes as the model read it, hashed (`pageShowtimes`). */
  showtimes?: string[];
  title: string;
  imdb_id?: string;
  showings: PageShowing[];
}

/** Keyed by `readingKey` of the page's URL. */
export type StoredReadings = Readonly<Record<string, StoredReading>>;
