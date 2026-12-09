/**
 * The model reader across a refresh: a page is read once a cinema day, and again whenever it gains a
 * showtime; otherwise the refresh reuses its reading, minus the showtimes that have started. A
 * reading with problems, or a page the model couldn't read, falls back to the page's last clean
 * reading.
 */
import { load } from "cheerio";
import { createHash } from "node:crypto";
import { cinemaDay } from "../../shared/madrid.ts";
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

/**
 * A short hash per showtime on the page: the element as the model sees it (its attributes carry the
 * date) with its link and the nearest heading before it (the cinema). Other text changes nothing,
 * nor do the positional `T`/`C` ids, so a showtime dropping off leaves the others' hashes alone.
 */
function pageShowtimes(html: string): string[] {
  const { text, links } = cleanHtml(html);
  const $ = load(text);
  const hashes: string[] = [];
  let heading = "";
  $("*").each((_, element) => {
    if (!("tagName" in element)) return;
    if (/^h[1-6]$/.test(element.tagName)) heading = $(element).text().trim();
    if (!/^T\d+$/.test(element.attribs["id"] ?? "")) return;
    // A showtime sharing its element is wrapped in a bare span; the element's attributes carry its date.
    const wrapped = element.tagName === "span" && Object.keys(element.attribs).length === 1;
    const parent = wrapped && element.parent && "attribs" in element.parent ? element.parent : null;
    const shared = parent ? JSON.stringify({ ...parent.attribs, id: undefined }) : "";
    const block = (shared + $.html(element))
      .replace(/ id="[TC]\d+"/g, "")
      .replace(/href="L(\d+)"/g, (_, ref: string) => `href="${links[Number(ref)] ?? ""}"`);
    hashes.push(
      createHash("sha256")
        .update(block)
        .update("\0")
        .update(heading)
        .digest("base64url")
        .slice(0, 8),
    );
  });
  return hashes;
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
  const showtimes = pages.map(({ html }) => pageShowtimes(html));
  const outcomes: (Outcome | undefined)[] = pages.map(({ url }, index) => {
    const stored = previous[readingKey(url)];
    return stored?.day === today &&
      stored.showtimes !== undefined &&
      nothingGained(showtimes[index] ?? [], stored.showtimes)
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
      ...(outcome.kind === "read" && { replies: replies[index] ?? [] }),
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
