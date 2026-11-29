/**
 * The TMDb matching eval (plan §7.3): real listed titles, each labeled with the film it is or as
 * having none, looked up offline against the TMDb responses recorded for them. Precision first: a
 * wrong match is worse than none, so the gate is against a committed baseline that may only
 * improve.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Fetcher } from "../http.ts";
import type { Logger } from "../log.ts";
import { stripCredentials, UnrecordedRequestError } from "../recordings.ts";
import { loadRegistry } from "../registry.ts";
import { enrich } from "../tmdb.ts";

const CASES_FILE = new URL("./fixtures/tmdb-cases.json", import.meta.url);
const RESPONSES_FILE = new URL("./fixtures/tmdb-responses.json", import.meta.url);
const BASELINE_FILE = new URL("./baseline.json", import.meta.url);

/** The only host the responses may come from; nothing else is stored. */
export const TMDB_ORIGIN = "https://api.themoviedb.org";

/** Requests enrichment makes for the match's extras, which don't bear on the match. */
const EXTRAS = /^\/3\/movie\/\d+\/(?:videos|credits)$/;

/**
 * Whether `url` asks TMDb for its film by imdb id. Recordings made before matching asked that have
 * no answer, so a case that needs one is reported as needing a re-record rather than failing.
 */
export const isFind = (url: string): boolean => /^\/3\/find\/[^/]+$/.test(new URL(url).pathname);

const TAGS = [
  "english-title",
  "spanish-title",
  "original-title",
  "new-release",
  "repertory",
  "documentary",
  "animation",
  "namesake",
] as const;

/**
 * The film a listed title is: by TMDb id, or by IMDb id when its TMDb id isn't in the recorded
 * responses. `null` when TMDb has no film for it.
 */
const Truth = z.union([
  z.null(),
  z.strictObject({ tmdb_id: z.int().positive() }),
  z.strictObject({ imdb_id: z.string().regex(/^tt\d+$/) }),
]);
export type Truth = z.infer<typeof Truth>;

export const TmdbCase = z.strictObject({
  /** As a source lists it: what enrichment searches for. */
  title: z.string().min(1),
  year: z.int().exactOptional(),
  /** The source's imdb id, when it gives one. */
  imdb_id: z
    .string()
    .regex(/^tt\d+$/)
    .exactOptional(),
  /** When the responses were recorded: the matcher's release windows count from it. */
  now: z.iso.datetime(),
  truth: Truth,
  tags: z.array(z.enum(TAGS)),
  /** The evidence for `truth`, where it isn't plain. */
  note: z.string().min(1).exactOptional(),
});
export type TmdbCase = z.infer<typeof TmdbCase>;

const Responses = z.record(z.url(), z.unknown());
type Responses = z.infer<typeof Responses>;

const Verdict = z.enum(["correct", "wrong", "missed", "unmatched"]);
type Verdict = z.infer<typeof Verdict>;

const Outcome = z.strictObject({ verdict: Verdict, tmdb_id: z.int().nullable() });
type Outcome = z.infer<typeof Outcome>;

const Baseline = z.strictObject({
  precision: z.number().min(0).max(1),
  recall: z.number().min(0).max(1),
  outcomes: z.record(z.string(), Outcome),
});
export type Baseline = z.infer<typeof Baseline>;

const readJson = (file: URL): unknown => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file: URL, value: unknown): void => {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

export function loadCases(): TmdbCase[] {
  return z.array(TmdbCase).parse(readJson(CASES_FILE));
}

export function saveCases(cases: readonly TmdbCase[]): void {
  writeJson(
    CASES_FILE,
    [...cases].sort((a, b) => a.title.localeCompare(b.title)),
  );
}

export function loadResponses(): Responses {
  return Responses.parse(readJson(RESPONSES_FILE));
}

/** Throws if a key isn't a credential-free TMDb URL: only those may be committed. */
export function saveResponses(responses: Responses): void {
  for (const url of Object.keys(responses)) {
    if (new URL(url).origin !== TMDB_ORIGIN || stripCredentials(url) !== url) {
      throw new Error(`not a credential-free TMDb URL: ${url}`);
    }
  }
  writeJson(RESPONSES_FILE, Object.fromEntries(Object.entries(responses).sort()));
}

/** Empty before the first is written. */
export function loadBaseline(): Baseline {
  if (!existsSync(BASELINE_FILE)) return { precision: 1, recall: 0, outcomes: {} };
  return Baseline.parse(readJson(BASELINE_FILE));
}

export function saveBaseline(baseline: Baseline): void {
  writeJson(BASELINE_FILE, baseline);
}

/** Serves `responses`; the extras answer 404. Any other request is added to `missing`. */
function fixtureFetcher(responses: Responses, missing: string[]): Fetcher {
  return {
    get(url) {
      const key = stripCredentials(url);
      const body = responses[key];
      if (body !== undefined) {
        const text = JSON.stringify(body);
        return Promise.resolve({ url, status: 200, contentType: "application/json", text });
      }
      if (EXTRAS.test(new URL(url).pathname)) {
        return Promise.resolve({ url, status: 404, contentType: "application/json", text: "{}" });
      }
      missing.push(key);
      return Promise.reject(new UnrecordedRequestError(`no recorded response for ${key}`));
    },
  };
}

const ignore = (): undefined => undefined;
const silent: Logger = { info: ignore, warn: ignore, error: ignore };

export interface CaseResult {
  case: TmdbCase;
  outcome: Outcome;
  /** Search and details requests the fixture can't answer: the case needs re-recording. */
  missing: string[];
  /** The same for `isFind` requests. */
  unrecordedFinds: string[];
}

function verdictOf(truth: Truth, match: { tmdb_id?: number; imdb_id?: string }): Verdict {
  if (match.tmdb_id === undefined) return truth === null ? "unmatched" : "missed";
  if (truth === null) return "wrong";
  const right =
    "tmdb_id" in truth ? truth.tmdb_id === match.tmdb_id : truth.imdb_id === match.imdb_id;
  return right ? "correct" : "wrong";
}

/** Looks `tmdbCase` up as enrichment would, against `fetcher` instead of TMDb. */
export async function lookUpCase(
  tmdbCase: TmdbCase,
  fetcher: Fetcher,
): Promise<{ tmdb_id?: number; imdb_id?: string }> {
  const { title, year, imdb_id } = tmdbCase;
  const { films } = await enrich(
    [
      {
        title,
        ...(year !== undefined && { year }),
        ...(imdb_id !== undefined && { imdb_id }),
        showings: [],
      },
    ],
    { fetcher, now: new Date(tmdbCase.now), registry: loadRegistry(), log: silent },
    { apiKey: "eval", retry: { delaysMs: [] } },
  );
  const film = films[0];
  return {
    ...(film?.tmdb_id !== undefined && { tmdb_id: film.tmdb_id }),
    ...(film?.imdb_id !== undefined && { imdb_id: film.imdb_id }),
  };
}

export async function runCases(
  cases: readonly TmdbCase[] = loadCases(),
  responses: Responses = loadResponses(),
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const tmdbCase of cases) {
    const unanswered: string[] = [];
    const match = await lookUpCase(tmdbCase, fixtureFetcher(responses, unanswered));
    results.push({
      case: tmdbCase,
      outcome: { verdict: verdictOf(tmdbCase.truth, match), tmdb_id: match.tmdb_id ?? null },
      missing: unanswered.filter((url) => !isFind(url)),
      unrecordedFinds: unanswered.filter(isFind),
    });
  }
  return results;
}

interface Score {
  precision: number;
  recall: number;
  counts: Record<Verdict, number>;
  /** Titles TMDb has a film for. */
  findable: number;
}

const precisionOf = (verdicts: readonly Verdict[]): number => {
  const correct = verdicts.filter((verdict) => verdict === "correct").length;
  const made = correct + verdicts.filter((verdict) => verdict === "wrong").length;
  // With no matches made, none was wrong.
  return made === 0 ? 1 : correct / made;
};

function scoreResults(results: readonly CaseResult[]): Score {
  const counts: Record<Verdict, number> = { correct: 0, wrong: 0, missed: 0, unmatched: 0 };
  for (const { outcome } of results) counts[outcome.verdict] += 1;
  const findable = results.filter((result) => result.case.truth !== null).length;
  return {
    precision: precisionOf(results.map((result) => result.outcome.verdict)),
    recall: findable === 0 ? 1 : counts.correct / findable,
    counts,
    findable,
  };
}

export function baselineOf(results: readonly CaseResult[]): Baseline {
  const { precision, recall } = scoreResults(results);
  const outcomes = Object.fromEntries(
    [...results]
      .sort((a, b) => a.case.title.localeCompare(b.case.title))
      .map((result) => [result.case.title, result.outcome]),
  );
  return { precision, recall, outcomes };
}

export interface Comparison {
  /** Titles whose outcome differs from the baseline's, or that it lacks. */
  changed: { title: string; before: Outcome | undefined; after: Outcome }[];
  newlyWrong: string[];
  /** Over the titles both have, so a new case can't move it. */
  precision: { before: number; after: number };
}

export function compare(baseline: Baseline, results: readonly CaseResult[]): Comparison {
  const changed: Comparison["changed"] = [];
  const before: Verdict[] = [];
  const after: Verdict[] = [];
  for (const { case: tmdbCase, outcome } of results) {
    const old = baseline.outcomes[tmdbCase.title];
    if (old?.verdict !== outcome.verdict || old.tmdb_id !== outcome.tmdb_id) {
      changed.push({ title: tmdbCase.title, before: old, after: outcome });
    }
    if (old !== undefined) {
      before.push(old.verdict);
      after.push(outcome.verdict);
    }
  }
  return {
    changed,
    newlyWrong: changed
      .filter(
        ({ before: old, after: now }) =>
          old !== undefined && old.verdict !== "wrong" && now.verdict === "wrong",
      )
      .map(({ title }) => title),
    precision: { before: precisionOf(before), after: precisionOf(after) },
  };
}

const percent = (value: number): string => `${(value * 100).toFixed(1)}%`;

const describeOutcome = (outcome: Outcome | undefined): string =>
  outcome === undefined
    ? "(new)"
    : `${outcome.verdict}${outcome.tmdb_id === null ? "" : ` ${outcome.tmdb_id}`}`;

const truthText = (truth: Truth): string =>
  truth === null ? "none" : "tmdb_id" in truth ? String(truth.tmdb_id) : truth.imdb_id;

export function report(results: readonly CaseResult[], comparison: Comparison): string {
  const { precision, recall, counts, findable } = scoreResults(results);
  const made = counts.correct + counts.wrong;
  const lines = [
    `TMDb matching: ${results.length} titles; precision ${percent(precision)} (${counts.correct}/${made}), ` +
      `recall ${percent(recall)} (${counts.correct}/${findable})`,
  ];
  for (const tag of TAGS) {
    const tagged = results.filter((result) => result.case.tags.includes(tag));
    if (tagged.length === 0) continue;
    const s = scoreResults(tagged);
    lines.push(
      `  ${tag.padEnd(14)} ${String(tagged.length).padStart(3)} titles, ` +
        `${s.counts.correct} correct, ${s.counts.wrong} wrong, ${s.counts.missed} missed, ${s.counts.unmatched} rightly unmatched`,
    );
  }
  const wrong = results.filter((result) => result.outcome.verdict === "wrong");
  if (wrong.length > 0) lines.push("Wrong matches (title: matched → right):");
  for (const { case: tmdbCase, outcome } of wrong) {
    lines.push(`  ${tmdbCase.title}: ${outcome.tmdb_id} → ${truthText(tmdbCase.truth)}`);
  }
  const unrecorded = results.filter((result) => result.unrecordedFinds.length > 0);
  if (unrecorded.length > 0) {
    lines.push(
      `Needs a re-record (no /find response, scored as its failed lookup): ${unrecorded
        .map((result) => result.case.title)
        .join(", ")}`,
    );
  }
  if (comparison.changed.length > 0) lines.push("Changed from baseline.json (before → after):");
  for (const { title, before, after } of comparison.changed) {
    lines.push(`  ${title}: ${describeOutcome(before)} → ${describeOutcome(after)}`);
  }
  return lines.join("\n");
}
