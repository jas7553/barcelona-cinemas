/**
 * The shadow trial: the model reader's films set against the hand-written parsers' from the same
 * pages, logged, never published.
 */
import type { Logger } from "../log.ts";
import type { ScrapedFilm } from "../types.ts";
import { compare, fromProvider } from "./compare.ts";
import type { DailyReadings } from "./daily.ts";

/** A diff line per film is plenty to find the pattern; the counts carry the rest. */
const MAX_LINES = 50;

/** Showings still to start: reused readings have dropped the rest, and the parsers may keep them. */
function upcoming(films: readonly ScrapedFilm[], now: Date): ScrapedFilm[] {
  return films.map((film) => ({
    ...film,
    showings: film.showings.filter((s) => Date.parse(s.starts_at) >= now.getTime()),
  }));
}

/**
 * Logs `reader_summary` (the counts `run` meters) and, unless the readings failed, what differs
 * from the parsers' films. Titles only: no URLs, which some sources keep secret.
 */
export function logShadow(
  log: Logger,
  now: Date,
  provider: string,
  parsed: readonly ScrapedFilm[],
  model: readonly ScrapedFilm[],
  { summary, failed }: DailyReadings,
): void {
  if (failed) {
    log.info("reader_summary", { provider, ...summary, failed });
    return;
  }
  const lines: string[] = [];
  const score = compare(
    fromProvider(upcoming(parsed, now)),
    fromProvider(upcoming(model, now)),
    (line) => {
      if (line.trim() !== "") lines.push(line.trim());
    },
  );
  const differences =
    score.missed + score.invented + score.versionWrong + score.urlWrong + score.imdbWrong;
  log.info("reader_summary", { provider, ...summary, failed, differences });
  if (differences === 0 && score.retitled === 0) return;
  log.info("reader_shadow_diff", {
    provider,
    ...score,
    // Differences on a reused reading are changes to the page since it was read.
    reused_pages: summary.reused,
    lines: lines.slice(0, MAX_LINES),
  });
}
