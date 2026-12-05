/**
 * Prototype: can a small Bedrock model read listing pages in place of the providers' parsers?
 *
 *   npm run evals:llm-parse -- measure [--recording <dir>] [--restructure]
 *   npm run evals:llm-parse -- parse [--source english_cinema_bcn|verdi|all] [--model nova2lite]
 *     [--fallback <model>] [--recording <dir>] [--restructure] [--limit <pages>] [--verbose]
 *
 * `measure` prints the cleaned pages' estimated tokens and input cost without calling Bedrock.
 * `parse` has the model copy each page's showings verbatim, checks every value against the page
 * (retrying once, then the fallback model), reads them with the pipeline's own rules, and scores
 * them against the real provider replayed over the same recording. Responses are cached in
 * `.cache/llm-parse/`, so a re-run is free. `--restructure` first rewrites each page's markup, as a
 * stand-in for a redesign.
 */
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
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
import { cleanHtml, restructure } from "./clean.ts";
import { MODELS, readPage, type ModelName, type PageChecks, type PageShowing } from "./model.ts";
import { pagesOf, type Page } from "./pages.ts";
import { compare, fromProvider, type Films, type Showing } from "./score.ts";

type Source = Page["source"];
const SourceArg = z.enum(["english_cinema_bcn", "verdi"]);
const ModelArg = z.enum(["micro", "lite", "nova2lite"]);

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

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    recording: { type: "string", default: "app/pipeline/fixtures/recorded/full-2026-11-28-2124" },
    source: { type: "string", default: "all" },
    model: { type: "string", default: "nova2lite" },
    fallback: { type: "string" },
    limit: { type: "string" },
    restructure: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
  },
});
const dir = values.recording;
const pages = pagesOf(dir).map((page) => ({
  ...page,
  clean: cleanHtml(values.restructure ? restructure(page.html) : page.html),
}));
const sources = values.source === "all" ? SourceArg.options : [SourceArg.parse(values.source)];

if (positionals[0] === "measure") {
  for (const source of sources) {
    const of = pages.filter((page) => page.source === source);
    const tokens = Math.round(of.reduce((sum, page) => sum + page.clean.text.length, 0) / 4);
    const cost = (name: ModelName) => ((tokens * MODELS[name].inPerM) / 1e6).toFixed(3);
    console.log(
      `${source}: ${String(of.length)} pages, ~${String(tokens)} input tokens; ` +
        `input ~$${cost("micro")} micro, ~$${cost("lite")} lite, ~$${cost("nova2lite")} nova2lite`,
    );
  }
} else if (positionals[0] === "parse") {
  const models = [
    ModelArg.parse(values.model),
    ...(values.fallback === undefined ? [] : [ModelArg.parse(values.fallback)]),
  ];
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  const { now } = readReplayCase(dir);
  const today = now.toISOString().slice(0, 10);
  const registry = loadRegistry();
  const client = new BedrockRuntimeClient({ region: "eu-central-1" });
  const usd = new Map<ModelName, number>();
  const tokens = new Map<string, { input: number; output: number }>();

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
    let retried = 0;
    let rescued = 0;
    const of = pages.filter((page) => page.source === source).slice(0, limit);
    const started = Date.now();
    const readings = await inParallel(of, 6, (page) =>
      readPage(client, models, page.clean, today, rules),
    );
    const seconds = (Date.now() - started) / 1000;
    for (const [index, page] of of.entries()) {
      const reading = readings[index];
      if (reading === undefined) continue;
      for (const { model, inputTokens, outputTokens } of reading.attempts) {
        const cost =
          (inputTokens * MODELS[model].inPerM + outputTokens * MODELS[model].outPerM) / 1e6;
        usd.set(model, (usd.get(model) ?? 0) + cost);
        const tally = tokens.get(`${source} ${model}`) ?? { input: 0, output: 0 };
        tally.input += inputTokens;
        tally.output += outputTokens;
        tokens.set(`${source} ${model}`, tally);
      }
      if (reading.attempts.length > 1) retried += 1;
      if (reading.firstProblems > 0 && reading.problems.length === 0) rescued += 1;
      for (const problem of reading.problems) unresolved.push(`${page.url}: ${problem}`);
      const showings = reading.showings.flatMap((s) => rules.read(s, reading.title) ?? []);
      if (showings.length === 0) continue;
      const key = foldTitle(reading.title);
      const film = actual.get(key) ?? { title: reading.title, showings: [] };
      film.showings.push(...showings);
      actual.set(key, film);
    }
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
        `retitled ${String(score.retitled)}; pages retried ${String(retried)}, ` +
        `fixed by retry ${String(rescued)}, unresolved problems ${String(unresolved.length)}; ` +
        `${seconds.toFixed(0)} s with 6 at a time (cached calls are instant)`,
    );
  }
  for (const [key, { input, output }] of tokens) {
    console.log(`${key}: ${String(input)} input tokens, ${String(output)} output tokens`);
  }
  console.log(
    [...usd].map(([model, cost]) => `${model} ~$${cost.toFixed(4)}`).join(", ") +
      " (cached calls count too)",
  );
} else {
  console.error("usage: npm run evals:llm-parse -- measure | parse [options]");
  process.exitCode = 1;
}
