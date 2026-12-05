/**
 * Scores the model page reader (`app/pipeline/reader/`) against the real providers replayed over
 * the same recording.
 *
 *   npm run evals:llm-parse -- measure [--recording <dir>] [--restructure]
 *   npm run evals:llm-parse -- parse [--source english_cinema_bcn|verdi|all] [--recording <dir>]
 *     [--restructure] [--limit <pages>] [--verbose]
 *
 * `measure` estimates the cleaned pages' input tokens without calling Bedrock. `parse` reads each
 * page, interprets its showings with the pipeline's own rules and scores them. Replies are cached
 * in `.cache/llm-parse/`, so a re-run is free. `--restructure` first rewrites each page's markup,
 * as a stand-in for a redesign.
 */
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { isEvent } from "../../events.ts";
import type { Logger } from "../../log.ts";
import { showingStart } from "../../normalize.ts";
import { englishCinemaBcnProvider } from "../../providers/englishCinemaBcn.ts";
import { salaMapFromFilms, verdiProvider, verdiVersion } from "../../providers/verdi.ts";
import { replayFetcher } from "../../recordings.ts";
import { foldTitle } from "../../reconcile.ts";
import {
  buildCinemaAliasLookup,
  isDroppedCinema,
  loadRegistry,
  normalizeAlias,
  type CinemaRegistry,
} from "../../registry.ts";
import { readReplayCase } from "../../sources.ts";
import type { ScrapedFilm } from "../../types.ts";
import { cleanHtml } from "../../reader/clean.ts";
import {
  bedrockConverse,
  readPage,
  READER_MODEL,
  READER_SCHEMA,
  type Converse,
  type PageChecks,
  type PageShowing,
} from "../../reader/reader.ts";
import { restructure } from "./restructure.ts";
import { pagesOf, type Page } from "./pages.ts";
import { compare, fromProvider, type Films, type Showing } from "../../reader/compare.ts";

type Source = Page["source"];
const SourceArg = z.enum(["english_cinema_bcn", "verdi"]);

const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

async function providerFilms(
  source: Source,
  dir: string,
  now: Date,
  registry: CinemaRegistry,
): Promise<ScrapedFilm[]> {
  const { config } = readReplayCase(dir);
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

/** `run` over `items`, at most `width` at a time, results in order. */
async function inParallel<T, R>(
  items: readonly T[],
  width: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) results[index] = await run(item);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}

const pct = (n: number, d: number): string => `${((n / d) * 100).toFixed(1)}%`;

/** Nova 2 Lite's on-demand price per token, input and output. */
const PRICE = { input: 0.39e-6, output: 3.27e-6 };

const CACHE = ".cache/llm-parse";

const Cached = z.object({
  content: z.array(z.unknown()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

/** `converse`, answering from `.cache/llm-parse/` when the same request was made before. */
function cached(converse: Converse): Converse {
  return async (request) => {
    const key = createHash("sha256").update(
      JSON.stringify([READER_MODEL, request.system, READER_SCHEMA, request.messages]),
    );
    const file = join(CACHE, `${key.digest("hex").slice(0, 32)}.json`);
    if (existsSync(file)) return Cached.parse(JSON.parse(readFileSync(file, "utf8")));
    const reply = await converse(request);
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, JSON.stringify(reply));
    return reply;
  };
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    recording: { type: "string", default: "app/pipeline/fixtures/recorded/full-2026-11-28-2124" },
    source: { type: "string", default: "all" },
    limit: { type: "string" },
    restructure: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
  },
});
const dir = values.recording;
const pages = pagesOf(dir).map((page) => ({
  ...page,
  html: values.restructure ? restructure(page.html) : page.html,
}));
const sources = values.source === "all" ? SourceArg.options : [SourceArg.parse(values.source)];

if (positionals[0] === "measure") {
  for (const source of sources) {
    const of = pages.filter((page) => page.source === source);
    const chars = of.reduce((sum, page) => sum + cleanHtml(page.html).text.length, 0);
    const tokens = Math.round(chars / 4);
    console.log(
      `${source}: ${String(of.length)} pages, ~${String(tokens)} input tokens, ` +
        `~$${(tokens * PRICE.input).toFixed(3)} before output and retries`,
    );
  }
} else if (positionals[0] === "parse") {
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  const { now } = readReplayCase(dir);
  const today = now.toISOString().slice(0, 10);
  const registry = loadRegistry();
  const converse = cached(bedrockConverse(new BedrockRuntimeClient({ region: "eu-central-1" })));
  let usd = 0;

  for (const source of sources) {
    let expected: ScrapedFilm[];
    try {
      expected = await providerFilms(source, dir, now, registry);
    } catch (error) {
      // Nothing to score against: the provider itself can't read this recording.
      console.log(`\n${source}: skipped, the provider fails on this recording (${String(error)})`);
      continue;
    }
    const rules = rulesFor(source, registry, expected);
    const actual: Films = new Map();
    const unresolved: string[] = [];
    const tokens = { input: 0, output: 0 };
    let retried = 0;
    let rescued = 0;
    const of = pages.filter((page) => page.source === source).slice(0, limit);
    const started = Date.now();
    const readings = await inParallel(of, 6, (page) => readPage(converse, page.html, today, rules));
    const seconds = (Date.now() - started) / 1000;
    for (const [index, page] of of.entries()) {
      const reading = readings[index];
      if (reading === undefined) continue;
      tokens.input += reading.usage.inputTokens;
      tokens.output += reading.usage.outputTokens;
      if (reading.usage.calls > 1) retried += 1;
      if (reading.firstProblems > 0 && reading.problems.length === 0) rescued += 1;
      for (const problem of reading.problems) unresolved.push(`${page.url}: ${problem}`);
      const showings = reading.showings.flatMap((s) => rules.read(s, reading.title) ?? []);
      if (showings.length === 0) continue;
      const key = foldTitle(reading.title);
      const film = actual.get(key) ?? {
        title: reading.title,
        ...(reading.imdbId !== undefined && { imdbId: reading.imdbId }),
        showings: [],
      };
      film.showings.push(...showings);
      actual.set(key, film);
    }
    usd += tokens.input * PRICE.input + tokens.output * PRICE.output;
    const lines: string[] = [];
    const score = compare(fromProvider(expected), actual, (line) => lines.push(line));
    if (values.verbose) for (const line of lines) console.log(line);
    for (const problem of unresolved) console.log(`unresolved ${problem}`);
    console.log(
      `\n${source} (${String(of.length)} pages): matched ${String(score.matched)}, ` +
        `missed ${String(score.missed)}, invented ${String(score.invented)}; ` +
        `recall ${pct(score.matched, score.matched + score.missed)}, ` +
        `precision ${pct(score.matched, score.matched + score.invented)}; ` +
        `version wrong ${String(score.versionWrong)}, booking URL wrong ${String(score.urlWrong)}, ` +
        `IMDb id wrong ${String(score.imdbWrong)}, retitled ${String(score.retitled)}; ` +
        `pages retried ${String(retried)}, fixed by retry ${String(rescued)}, ` +
        `unresolved problems ${String(unresolved.length)}; ` +
        `${String(tokens.input)} input and ${String(tokens.output)} output tokens; ` +
        `${seconds.toFixed(0)} s with 6 at a time (cached calls are instant)`,
    );
  }
  console.log(`~$${usd.toFixed(4)} (cached calls count too)`);
} else {
  console.error("usage: npm run evals:llm-parse -- measure | parse [options]");
  process.exitCode = 1;
}
