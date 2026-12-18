/**
 * The model reader across a refresh: a page is read once a cinema day, and again at the afternoon
 * refresh if it has gained a showtime since; otherwise the refresh reuses its reading, minus the
 * showtimes that have started or left the page. Showtimes a page gains at other refreshes wait for
 * the afternoon one, or the next day's read: re-reads were over half the reader's cost. A reading with problems, or a page the model couldn't read, falls back to the page's
 * last clean reading.
 */
import { load } from "cheerio";
import { createHash } from "node:crypto";
import { cinemaDay, madridWallClock } from "../../shared/madrid.ts";
import { MAX_FAILED_SHARE } from "../errors.ts";
import type { Logger } from "../log.ts";
import { showingStart } from "../normalize.ts";
import { mapPool } from "../providers/support.ts";
import type { ArchiveSink, StoredReading, StoredReadings } from "../types.ts";
import { cleanHtml } from "./clean.ts";
import { parseDateText } from "./dates.ts";
import { readPage, type Converse, type PageChecks, type PageShowing } from "./reader.ts";

/** A page URL's key in `StoredReadings`: some sources' URLs are secrets, kept out of the state. */
export function readingKey(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 32);
}

/** As in the reader's count check: an element with a text that starts with a time is a showtime. */
const SHOWTIME = /^\s*(\d{1,2})[:.h](\d{2})\b/;

/** A showtime element on the page: its hash, and what a stored showing is matched to it by. */
interface PageShowtime {
  hash: string;
  heading: string;
  time: string;
  /** The date its own attributes give, if any. */
  date: string | undefined;
}

const fold = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Each showtime on the page, hashed short: the element as the model sees it (its attributes carry
 * the date) with its link and the nearest heading before it (the cinema). Other text changes nothing.
 */
function pageShowtimes(html: string, today: string): PageShowtime[] {
  const { text, links } = cleanHtml(html);
  const $ = load(text);
  const found: PageShowtime[] = [];
  let heading = "";
  $("*").each((_, element) => {
    if (!("tagName" in element)) return;
    if (/^h[1-6]$/.test(element.tagName)) heading = $(element).text().trim();
    const match = element.children
      .map((child) => ("data" in child ? SHOWTIME.exec(child.data) : null))
      .find((m) => m !== null);
    if (!match) return;
    const block = $.html(element).replace(/href="L(\d+)"/g, (_, ref: string) => {
      return `href="${links[Number(ref)] ?? ""}"`;
    });
    const hash = createHash("sha256")
      .update(block)
      .update("\0")
      .update(heading)
      .digest("base64url")
      .slice(0, 8);
    const date = Object.entries(element.attribs)
      .filter(([name]) => name !== "href")
      .map(([, value]) => parseDateText(value, today))
      .find((d) => d !== undefined);
    const time = `${(match[1] ?? "").padStart(2, "0")}:${match[2] ?? ""}`;
    found.push({ hash, heading: fold(heading), time, date });
  });
  return found;
}

/** Whether every showtime on the page was on it when it was read, so the reading still holds. */
function nothingGained(now: readonly string[], read: readonly string[]): boolean {
  const left = new Map<string, number>();
  for (const hash of read) left.set(hash, (left.get(hash) ?? 0) + 1);
  return now.every((hash) => {
    const count = left.get(hash) ?? 0;
    left.set(hash, count - 1);
    return count > 0;
  });
}

/**
 * A reused reading of a page that lost showtimes since, without the showings no showtime left on the
 * page matches: same time, under its cinema's heading, and on its date where the element gives one.
 * `undefined` when that drops more showings than the page lost: the match missed, so read it again.
 */
function withoutLost(
  reading: StoredReading,
  page: readonly PageShowtime[],
): StoredReading | undefined {
  const hashes = page.map(({ hash }) => hash);
  const lost = (reading.showtimes?.length ?? 0) - hashes.length;
  if (lost === 0) return reading;
  const showings = stillListed(reading, page);
  if (reading.showings.length - showings.length > lost) return undefined;
  return { ...reading, showtimes: hashes, showings };
}

/** The reading's showings that some showtime on the page still matches. */
const stillListed = (reading: StoredReading, page: readonly PageShowtime[]): PageShowing[] =>
  reading.showings.filter((showing) =>
    page.some(
      ({ heading, time, date }) =>
        time === showing.time &&
        heading.includes(fold(showing.cinema)) &&
        (date === undefined || date === showing.date),
    ),
  );

/**
 * Whether a refresh at `now` reads again a page that gained showtimes since today's reading: only
 * the scheduled 17:00 Madrid one (template.yaml's RefreshSchedule).
 */
const rereads = (now: Date): boolean => madridWallClock(now).time.startsWith("17:");

/** What a refresh's pages gave: its own reading, a reused one, or none. */
interface UsedReading {
  title: string;
  imdbId?: string;
  showings: PageShowing[];
}

interface ReaderSummary {
  pages: number;
  /** Read by the model in this refresh. */
  read: number;
  /** Today's clean reading, reused: the page has gained no showtime since. */
  reused: number;
  /** Today's reading, reused though the page gained showtimes: this refresh doesn't read again. */
  deferred: number;
  /** Read twice because the first reading failed a check. */
  retried: number;
  /** Read with problems left after the retry. */
  unresolved: number;
  errors: number;
  /** Not read: the collection was winding down. */
  skipped: number;
  input_tokens: number;
  output_tokens: number;
}

export interface DailyReadings {
  /** Per page in order; `undefined` for a page with neither a reading nor a stored one. */
  pages: (UsedReading | undefined)[];
  /** The next refresh's `previousReadings`, for the pages listed this time. */
  stored: Record<string, StoredReading>;
  summary: ReaderSummary;
  /** Too many model calls failed for the readings to stand for the source. */
  failed: boolean;
}

/** Too many of a source's pages failed to read for its readings to stand for it. */
export class ReaderFailedError extends Error {
  override readonly name = "ReaderFailedError";
}

export interface DailyOptions {
  converse: Converse;
  now: Date;
  previous: StoredReadings;
  checks: PageChecks;
  log: Logger;
  provider: string;
  /** When it aborts, no new page is read and pages still being read are left behind. */
  windDown?: AbortSignal | undefined;
  archive?: ArchiveSink | undefined;
}

/** About 10 s for a source's pages; more at once risks Bedrock throttling. */
const READERS = 6;

const used = (reading: StoredReading, now: Date): UsedReading => {
  const cutoff = Math.floor(now.getTime() / 60_000) * 60_000;
  return {
    title: reading.title,
    ...(reading.imdb_id !== undefined && { imdbId: reading.imdb_id }),
    showings: reading.showings.filter(({ date, time }) => {
      const start = showingStart(date, time);
      return start !== undefined && Date.parse(start) >= cutoff;
    }),
  };
};

type Outcome =
  | { kind: "reused"; reading: StoredReading; deferred?: true }
  | { kind: "read"; reading: Awaited<ReturnType<typeof readPage>> }
  | { kind: "error"; error: unknown }
  | { kind: "skipped" };

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

export async function readDaily(
  pages: readonly { url: string; html: string }[],
  { converse, now, previous, checks, log, provider, windDown, archive }: DailyOptions,
): Promise<DailyReadings> {
  const today = cinemaDay(now);
  const found = pages.map(({ html }) => pageShowtimes(html, today));
  const showtimes = found.map((page) => page.map(({ hash }) => hash));
  const reread = rereads(now);
  const outcomes: (Outcome | undefined)[] = pages.map(({ url }, index): Outcome | undefined => {
    const stored = previous[readingKey(url)];
    if (stored?.day !== today || stored.showtimes === undefined) return undefined;
    const page = found[index] ?? [];
    if (nothingGained(showtimes[index] ?? [], stored.showtimes)) {
      const kept = withoutLost(stored, page);
      return kept && { kind: "reused", reading: kept };
    }
    if (reread) return undefined;
    // Its read hashes stay, so the afternoon refresh still sees the gain.
    return {
      kind: "reused",
      reading: { ...stored, showings: stillListed(stored, page) },
      deferred: true,
    };
  });
  const replies: unknown[][][] = pages.map(() => []);
  const toRead = pages.flatMap((page, index) => (outcomes[index] ? [] : [{ ...page, index }]));
  const pool = mapPool(toRead, READERS, async ({ html, index }) => {
    if (windDown?.aborted) {
      outcomes[index] = { kind: "skipped" };
      return;
    }
    const reading: Converse = async (request) => {
      const reply = await converse(request);
      replies[index]?.push(reply.content);
      return reply;
    };
    try {
      outcomes[index] = { kind: "read", reading: await readPage(reading, html, today, checks) };
    } catch (error) {
      outcomes[index] = { kind: "error", error };
    }
  });
  await (windDown
    ? Promise.race([
        pool,
        new Promise<void>((resolve) => {
          if (windDown.aborted) resolve();
          windDown.addEventListener("abort", () => {
            resolve();
          });
        }),
      ])
    : pool);

  const summary: ReaderSummary = {
    pages: pages.length,
    read: 0,
    reused: 0,
    deferred: 0,
    retried: 0,
    unresolved: 0,
    errors: 0,
    skipped: 0,
    input_tokens: 0,
    output_tokens: 0,
  };
  const errors: string[] = [];
  const stored: Record<string, StoredReading> = {};
  const usedPages = pages.map(({ url }, index): UsedReading | undefined => {
    const key = readingKey(url);
    const last = previous[key];
    const outcome = outcomes[index] ?? { kind: "skipped" };
    if (outcome.kind === "reused") {
      if (outcome.deferred) summary.deferred += 1;
      else summary.reused += 1;
      stored[key] = outcome.reading;
      return used(outcome.reading, now);
    }
    if (last !== undefined) stored[key] = last;
    if (outcome.kind === "skipped") summary.skipped += 1;
    if (outcome.kind === "error") {
      summary.errors += 1;
      errors.push(outcome.error instanceof Error ? outcome.error.name : String(outcome.error));
    }
    if (outcome.kind !== "read") return last && used(last, now);
    const { reading } = outcome;
    summary.read += 1;
    summary.input_tokens += reading.usage.inputTokens;
    summary.output_tokens += reading.usage.outputTokens;
    if (reading.usage.calls > 1) summary.retried += 1;
    const fresh: StoredReading = {
      day: today,
      showtimes: showtimes[index] ?? [],
      title: reading.title,
      ...(reading.imdbId !== undefined && { imdb_id: reading.imdbId }),
      showings: reading.showings,
    };
    if (reading.problems.length === 0) {
      stored[key] = fresh;
      return used(fresh, now);
    }
    // Not stored: the next refresh reads the page again.
    summary.unresolved += 1;
    log.warn("reader_unresolved", {
      provider,
      title: reading.title,
      kept: last === undefined ? "partial" : "previous",
      problems: reading.problems.slice(0, 10),
    });
    return used(last ?? fresh, now);
  });
  pages.forEach(({ url }, index) => {
    const outcome = outcomes[index] ?? { kind: "skipped" };
    archive?.page({
      provider,
      url,
      showtimes: showtimes[index] ?? [],
      outcome: outcome.kind,
      ...((outcome.kind === "read" || outcome.kind === "reused") && { reading: outcome.reading }),
      ...((outcome.kind === "read" || outcome.kind === "error") && {
        replies: replies[index] ?? [],
      }),
      ...(outcome.kind === "error" && { error: errorText(outcome.error) }),
    });
  });
  const attempted = summary.read + summary.errors;
  const failed = attempted > 0 && summary.errors > attempted * MAX_FAILED_SHARE;
  if (summary.errors > 0) {
    log.warn(failed ? "reader_failed" : "reader_partial_failure", {
      provider,
      error_count: summary.errors,
      attempted_count: attempted,
      errors: [...new Set(errors)].sort(),
    });
  }
  log.info("reader_summary", { provider, ...summary, failed });
  return { pages: usedPages, stored, summary, failed };
}
