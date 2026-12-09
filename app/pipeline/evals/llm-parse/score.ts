/**
 * Scores the model page reader against the real providers replayed over the same recording: the
 * model's showings, interpreted with the pipeline's own rules, set against the provider's.
 */
import { cinemaDay } from "../../../shared/madrid.ts";
import { isEvent } from "../../events.ts";
import type { Logger } from "../../log.ts";
import { showingStart } from "../../normalize.ts";
import { englishCinemaBcnProvider } from "../../providers/englishCinemaBcn.ts";
import { mapPool } from "../../providers/support.ts";
import { salaMapFromFilms, verdiProvider, verdiVersion } from "../../providers/verdi.ts";
import {
  compare,
  fromProvider,
  type Films,
  type Score,
  type Showing,
} from "../../reader/compare.ts";
import { cleanHtml } from "../../reader/clean.ts";
import { readDaily } from "../../reader/daily.ts";
import { readPage, type Converse, type PageChecks, type PageShowing } from "../../reader/reader.ts";
import { replayFetcher } from "../../recordings.ts";
import { foldTitle } from "../../reconcile.ts";
import {
  buildCinemaAliasLookup,
  isDroppedCinema,
  normalizeAlias,
  type CinemaRegistry,
} from "../../registry.ts";
import { readReplayCase } from "../../sources.ts";
import type { ScrapedFilm, StoredReadings } from "../../types.ts";
import type { Page, Source } from "./pages.ts";

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** As many pages at once as the refresh reads. */
const READERS = 6;

async function providerFilms(
  source: Source,
  dir: string,
  registry: CinemaRegistry,
): Promise<ScrapedFilm[]> {
  const { now, config } = readReplayCase(dir);
  const provider =
    source === "verdi"
      ? verdiProvider(config.verdi)
      : englishCinemaBcnProvider({ feedUrl: config.listingsFeedUrl });
  const result = await provider.fetch({
    fetcher: replayFetcher(dir),
    now,
    registry,
    log: quiet,
    previousFilms: [],
  });
  return result.films;
}

/** How the pipeline's own rules read a source's verbatim showings. */
interface SourceRules extends PageChecks {
  /** A showing as the pipeline would list it; `undefined` to leave it out. */
  read: (showing: PageShowing, title: string) => Showing | undefined;
}

function rulesFor(
  source: Source,
  registry: CinemaRegistry,
  expected: readonly ScrapedFilm[],
): SourceRules {
  const at = (s: PageShowing, cinema: string, version: string): Showing | undefined => {
    const starts_at = showingStart(s.date, s.time);
    return starts_at === undefined
      ? undefined
      : {
          cinema,
          starts_at,
          version,
          ...(s.booking_url !== undefined && { booking_url: s.booking_url }),
        };
  };
  if (source === "english_cinema_bcn") {
    const aliases = buildCinemaAliasLookup(registry, source);
    return {
      knownCinema: (name) => aliases.has(normalizeAlias(name)) || isDroppedCinema(name),
      // The site lists only showings in English.
      read: (s) =>
        isDroppedCinema(s.cinema)
          ? undefined
          : at(s, aliases.get(normalizeAlias(s.cinema)) ?? `?${s.cinema}`, "original"),
    };
  }
  // Which of Verdi's cinemas a session is at comes from Admit One, which code looks up: here, the
  // provider's own lookups.
  const salas = salaMapFromFilms(expected);
  return {
    requireLink: true,
    read: (s, title) => {
      if (s.labels.some((label) => isEvent({ title, kinds: [label] }))) return undefined;
      const id = /\/seats\/(\d+)\//.exec(s.booking_url ?? "")?.[1];
      const version = s.labels.map(verdiVersion).find((reading) => reading !== undefined)?.version;
      return at(s, (id && salas.get(id)) ?? "?", version ?? "unknown");
    },
  };
}

interface Reading {
  title: string;
  imdbId?: string | undefined;
  showings: readonly PageShowing[];
}

function filmsOf(readings: readonly (Reading | undefined)[], rules: SourceRules): Films {
  const films: Films = new Map();
  for (const reading of readings) {
    if (reading === undefined) continue;
    const showings = reading.showings.flatMap((s) => rules.read(s, reading.title) ?? []);
    if (showings.length === 0) continue;
    const key = foldTitle(reading.title);
    const film = films.get(key) ?? {
      title: reading.title,
      ...(reading.imdbId !== undefined && { imdbId: reading.imdbId }),
      showings: [],
    };
    film.showings.push(...showings);
    films.set(key, film);
  }
  return films;
}

export interface SourceResult {
  pages: number;
  /** Pages the model read; in a pair, the rest reused the first recording's reading. */
  read: number;
  score: Score;
  /** Per film, what differs. */
  lines: string[];
  tokens: { input: number; output: number };
  retried: number;
  /** Retried and left with no problem. */
  rescued: number;
  /** Pages left with problems after the retry. */
  unresolved: number;
  /** The problems, by page, where known. */
  problems: string[];
  seconds: number;
}

/** Reads every page from scratch, or the first `limit`, scored only on the films they name. */
export async function scoreParse(
  allPages: readonly Page[],
  dir: string,
  source: Source,
  converse: Converse,
  registry: CinemaRegistry,
  limit = Infinity,
): Promise<SourceResult> {
  const pages = allPages.slice(0, limit);
  const expected = await providerFilms(source, dir, registry);
  let scored = expected;
  if (pages.length < allPages.length) {
    const texts = pages.map((page) => foldTitle(cleanHtml(page.html).text));
    scored = expected.filter((film) => texts.some((text) => text.includes(foldTitle(film.title))));
  }
  const rules = rulesFor(source, registry, expected);
  const today = cinemaDay(readReplayCase(dir).now);
  const started = Date.now();
  const readings = await mapPool(pages, READERS, (page) =>
    readPage(converse, page.html, today, rules),
  );
  const seconds = (Date.now() - started) / 1000;
  const lines: string[] = [];
  const score = compare(fromProvider(scored), filmsOf(readings, rules), (line) => lines.push(line));
  return {
    pages: pages.length,
    read: pages.length,
    score,
    lines,
    tokens: {
      input: readings.reduce((sum, r) => sum + r.usage.inputTokens, 0),
      output: readings.reduce((sum, r) => sum + r.usage.outputTokens, 0),
    },
    retried: readings.filter((r) => r.usage.calls > 1).length,
    rescued: readings.filter((r) => r.firstProblems > 0 && r.problems.length === 0).length,
    unresolved: readings.filter((r) => r.problems.length > 0).length,
    problems: readings.flatMap((r, i) => r.problems.map((p) => `${pages[i]?.url ?? ""}: ${p}`)),
    seconds,
  };
}

const upcoming = (films: readonly ScrapedFilm[], now: Date): ScrapedFilm[] =>
  films.map((film) => ({
    ...film,
    showings: film.showings.filter((s) => Date.parse(s.starts_at) >= now.getTime()),
  }));

/**
 * The refresh's own path over two recordings of a source: `first` read from scratch, then `second`
 * read the way a later refresh would, reusing what it can of the first reading. Scores the second
 * against the provider on it, counting only showings still to start, as the shadow trial does.
 */
export async function scorePair(
  first: { pages: readonly Page[]; dir: string },
  second: { pages: readonly Page[]; dir: string },
  source: Source,
  converse: Converse,
  registry: CinemaRegistry,
): Promise<SourceResult> {
  const read = async (
    { pages, dir }: { pages: readonly Page[]; dir: string },
    rules: SourceRules,
    previous: StoredReadings,
  ) =>
    readDaily(pages, {
      converse,
      now: readReplayCase(dir).now,
      previous,
      checks: rules,
      log: quiet,
      provider: source,
    });
  const before = await read(
    first,
    rulesFor(source, registry, await providerFilms(source, first.dir, registry)),
    {},
  );
  const expected = await providerFilms(source, second.dir, registry);
  const rules = rulesFor(source, registry, expected);
  const started = Date.now();
  const after = await read(second, rules, before.stored);
  const seconds = (Date.now() - started) / 1000;
  // The refresh carries on past a failed read; a score with one would measure the failure.
  const errors = before.summary.errors + after.summary.errors;
  if (errors > 0) throw new Error(`${String(errors)} page reads failed`);
  const lines: string[] = [];
  const score = compare(
    fromProvider(upcoming(expected, readReplayCase(second.dir).now)),
    filmsOf(after.pages, rules),
    (line) => lines.push(line),
  );
  const { summary } = after;
  return {
    pages: summary.pages,
    read: summary.read,
    score,
    lines,
    tokens: { input: summary.input_tokens, output: summary.output_tokens },
    retried: summary.retried,
    rescued: Math.max(0, summary.retried - summary.unresolved),
    unresolved: summary.unresolved,
    problems: [],
    seconds,
  };
}
