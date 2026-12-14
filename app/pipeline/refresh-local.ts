/**
 * Runs collection, enrichment and the document stage from a cold start, live or from a recording,
 * and prints what each provider gave and what the document lists. Nothing is stored; once the
 * document passes the schema, `--out` writes it to a file and `--state-out` the state a refresh
 * would store beside it. The sources' config and the TMDb key come from the environment (see
 * `sourceConfigFromEnv`); a recording's `case.json`, when it has one, supplies the instant and the
 * narrowing it was recorded with. The English feed's pages are read by the model's replies the
 * recording saved, or with `--model` by the page reader's model on Bedrock, with whatever AWS
 * credentials the SDK finds; with neither, that source isn't configured. Log events go to stderr,
 * the summary to stdout.
 *
 *   npm run refresh:local -- [--replay <recording-dir>] [--model] [--out <file>] [--state-out <file>]
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Listings } from "../shared/listings.ts";
import { CollectionError, realTimer, type ProviderReport, type Timer } from "./collect.ts";
import { buildDocument, cinemaFacts } from "./document.ts";
import { liveFetcher } from "./http.ts";
import type { Logger, LogFields } from "./log.ts";
import { localBedrockConverse } from "./reader/reader.ts";
import { hasReplies, recordedModel } from "./reader/replay.ts";
import { countShowings } from "./reconcile.ts";
import { replayFetcher } from "./recordings.ts";
import { collectAndEnrich, type Refreshed } from "./refresh.ts";
import { loadRegistry } from "./registry.ts";
import { liveSources, readReplayCase, sourceConfigFromEnv } from "./sources.ts";
import { serializeState } from "./state.ts";

const { values } = parseArgs({
  options: {
    replay: { type: "string" },
    model: { type: "boolean" },
    out: { type: "string" },
    "state-out": { type: "string" },
  },
});
const startedAt = performance.now();
/** About what a production run gets: its 300 s limit less `COLLECTION_RESERVE_MS`. */
const COLLECTION_DEADLINE_MS = 150_000;

function stderrLogger(): Logger {
  const write =
    (level: string) =>
    (event: string, fields: LogFields = {}) => {
      process.stderr.write(`${JSON.stringify({ level, event, ...fields })}\n`);
    };
  return { info: write("info"), warn: write("warn"), error: write("error") };
}

const { config: envConfig, missing } = sourceConfigFromEnv(process.env);
const replay = values.replay;
const replayCase =
  replay !== undefined && existsSync(join(replay, "case.json"))
    ? readReplayCase(replay)
    : undefined;
const converse = values.model
  ? localBedrockConverse()
  : replay !== undefined && hasReplies(replay)
    ? recordedModel(replay)
    : undefined;
const config = { ...envConfig, ...replayCase?.config, ...(converse && { converse }) };
const now = replayCase?.now ?? new Date();
// A recording answers at once, so a retry there needn't wait.
const timer: Timer =
  replay === undefined ? realTimer : { ...realTimer, sleep: () => Promise.resolve() };

function note({ failure, fallback }: ProviderReport): string {
  const parts: string[] = [];
  if (failure) parts.push(`${failure.outcome}: ${failure.error}`);
  else if (fallback) parts.push("zero films");
  if (fallback?.used) {
    parts.push(
      `snapshot from ${fallback.snapshot_fetched_at}, ${fallback.past_showings_dropped} past showings dropped`,
    );
  } else if (fallback) {
    parts.push(fallback.reason === "stale" ? "snapshot too old" : "no snapshot");
  }
  return parts.join("; ");
}

function providerTable(reports: readonly ProviderReport[]): string {
  const rows = [
    ["provider", "source", "attempts", "films", "showings", "duration", "note"],
    ...reports.map((report) => [
      report.provider,
      report.source,
      String(report.attempts),
      String(report.film_count),
      String(report.showing_count),
      `${report.duration_ms} ms`,
      note(report),
    ]),
  ];
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((row) => row[i]?.length ?? 0))) ?? [];
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

function tmdbLine({ films, stats }: Refreshed): string {
  if (stats.tmdb_enriched_count === undefined) return "TMDb: skipped (no TMDB_API_KEY)";
  const matched = films.filter((film) => film.tmdb_id !== undefined).length;
  return [
    `TMDb: ${matched} matched, ${films.length - matched} unmatched`,
    `${stats.tmdb_enriched_count} looked up (${stats.tmdb_reenriched_count ?? 0} again)`,
    `${stats.tmdb_cache_hit_count ?? 0} reused, ${stats.tmdb_failure_count ?? 0} failed`,
  ].join("; ");
}

function documentLines({ films, cinemas }: Listings): string[] {
  const showings = films.flatMap((f) => f.showings);
  const byKind = new Map<string, number>();
  for (const { version, audio } of showings) {
    const kind = `${version}/${audio}`;
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  }
  const ended = films.filter((f) => f.showings.length === 0).length;
  return [
    `document: ${films.length} films (${ended} ended), ${showings.length} showings: ` +
      [...byKind.entries()]
        .sort()
        .map(([kind, n]) => `${kind} ${n}`)
        .join(", "),
    ...cinemas.map(
      (c) => `  ${c.id.padEnd(28)} ${c.coverage.padEnd(12)} through ${c.published_through ?? "-"}`,
    ),
  ];
}

const mode = replay === undefined ? "live" : `replay ${replay}`;
console.log(`refresh:local (${mode}) at ${now.toISOString()}`);
if (replay === undefined && missing.length > 0) console.log(`unset: ${missing.join(", ")}`);
console.log();

try {
  const registry = loadRegistry();
  const refreshed = await collectAndEnrich(
    {
      fetcher: replay === undefined ? liveFetcher() : replayFetcher(replay),
      now,
      registry,
      log: stderrLogger(),
    },
    {
      providers: liveSources.providers.map((build) => build(config)),
      tmdbApiKey: config.tmdbApiKey,
      timer,
      collectionDeadlineMs: COLLECTION_DEADLINE_MS,
    },
  );
  const { stats, films } = refreshed;
  console.log(providerTable(refreshed.providers));
  console.log();
  console.log(
    `reconcile: ${stats.raw_movie_count} films in, ${stats.collection_merged_count} merged: ${films.length} films, ` +
      `${countShowings(films)} showings`,
  );
  console.log(tmdbLine(refreshed));
  const built = buildDocument({
    now,
    cinemas: cinemaFacts(registry),
    cinemaStatus: refreshed.cinemaStatus,
    films,
  });
  const { listings } = built;
  console.log(documentLines(listings).join("\n"));
  const parsed = Listings.safeParse(listings);
  if (!parsed.success) {
    console.log(`the document fails the schema, nothing written: ${parsed.error.message}`);
    process.exitCode = 1;
  } else {
    if (values.out !== undefined) {
      writeFileSync(values.out, `${JSON.stringify(parsed.data, null, 2)}\n`);
      console.log(`written to ${values.out}`);
    }
    const stateOut = values["state-out"];
    if (stateOut !== undefined) {
      writeFileSync(
        stateOut,
        serializeState({
          snapshots: refreshed.snapshots,
          enrichment: refreshed.enriched,
          document: built.state,
        }),
      );
      console.log(`state written to ${stateOut}`);
    }
  }
} catch (error) {
  if (!(error instanceof CollectionError)) throw error;
  console.log(providerTable(error.providers));
  console.log();
  console.log(`collection failed: ${error.message}`);
  process.exitCode = 1;
}
console.log(`total: ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
