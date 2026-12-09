/**
 * The model reader across a refresh: a page is read once a cinema day, and again at the first
 * refresh of a later reading period if it has changed; otherwise the refresh reuses its reading,
 * minus the showtimes that have started. A reading with problems, or a page the model couldn't read, falls back to the page's
 * last clean reading.
 */
import { createHash } from "node:crypto";
import { cinemaDay, madridWallClock } from "../../shared/madrid.ts";
import { MAX_FAILED_SHARE } from "../errors.ts";
import type { Logger } from "../log.ts";
import { showingStart } from "../normalize.ts";
import { mapPool } from "../providers/support.ts";
import type { ArchiveSink, StoredReading, StoredReadings } from "../types.ts";
import { cleanHtml } from "./clean.ts";
import { readPage, type Converse, type PageChecks, type PageShowing } from "./reader.ts";

/** A page URL's key in `StoredReadings`: some sources' URLs are secrets, kept out of the state. */
export function readingKey(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 32);
}

/** A digest of what the model would read on the page, so markup it never sees changes nothing. */
function pageDigest(html: string): string {
  const { text, links } = cleanHtml(html);
  return createHash("sha256")
    .update(text)
    .update("\0")
    .update(links.join("\n"))
    .digest("hex")
    .slice(0, 32);
}

/**
 * Where the cinema day's reading periods begin (Madrid time). Cinemas change showtimes during the
 * day, but reading every change at every refresh costs too much: a changed page waits for the next
 * period, so a page is read at most three times a day.
 */
const PERIOD_STARTS = ["12:00", "17:00"];

function readingPeriod(now: Date): number {
  const { time } = madridWallClock(now);
  if (time < "06:00") return PERIOD_STARTS.length;
  return PERIOD_STARTS.filter((start) => time >= start).length;
}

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
  /** Today's clean reading, reused: the page is unchanged, or was read this period. */
  reused: number;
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
  | { kind: "reused"; reading: StoredReading }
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
  const period = readingPeriod(now);
  const digests = pages.map(({ html }) => pageDigest(html));
  const outcomes: (Outcome | undefined)[] = pages.map(({ url }, index) => {
    const stored = previous[readingKey(url)];
    return stored?.day === today && (stored.page === digests[index] || stored.period === period)
      ? { kind: "reused", reading: stored }
      : undefined;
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
      summary.reused += 1;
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
      period,
      page: digests[index] ?? "",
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
      page: digests[index] ?? "",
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
  return { pages: usedPages, stored, summary, failed };
}
