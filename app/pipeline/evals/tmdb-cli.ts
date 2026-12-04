/**
 * Maintains the TMDb matching eval's fixture and baseline.
 *
 *   npm run evals:tmdb -- add --title <listed title> --truth <tmdb id | imdb id | none>
 *     --recording <dir> [--recording <dir>] [--year <year>] [--imdb <the source's imdb id>]
 *     [--tag <tag>]... [--note <evidence>]
 *   npm run evals:tmdb -- baseline
 *
 * `add` looks the title up against the recordings (the first one's `case.json` gives the instant),
 * stores what matching read and the case, replacing any of the same title; `npm run format` tidies
 * the JSON. `baseline` records the current outcomes unless precision would drop.
 */
import { parseArgs } from "node:util";
import { readReplayCase } from "../sources.ts";
import {
  baselineOf,
  compare,
  loadBaseline,
  loadCases,
  loadResponses,
  report,
  runCases,
  saveBaseline,
  saveCases,
  saveResponses,
  TmdbCase,
  type Truth,
} from "./tmdb-eval.ts";
import { captureCase } from "./tmdb-fixture.ts";

function parseTruth(value: string): Truth {
  if (value === "none") return null;
  if (/^tt\d+$/.test(value)) return { imdb_id: value };
  if (/^\d+$/.test(value)) return { tmdb_id: Number(value) };
  throw new Error(`--truth takes a TMDb id, an IMDb id or "none", not ${value}`);
}

async function add(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      title: { type: "string" },
      truth: { type: "string" },
      recording: { type: "string", multiple: true },
      year: { type: "string" },
      imdb: { type: "string" },
      tag: { type: "string", multiple: true },
      note: { type: "string" },
    },
  });
  const [first, ...rest] = values.recording ?? [];
  if (values.title === undefined || values.truth === undefined || first === undefined) {
    throw new Error("add needs --title, --truth and at least one --recording");
  }
  const tmdbCase = TmdbCase.parse({
    title: values.title,
    ...(values.year !== undefined && { year: Number(values.year) }),
    ...(values.imdb !== undefined && { imdb_id: values.imdb }),
    now: readReplayCase(first).now.toISOString(),
    truth: parseTruth(values.truth),
    tags: values.tag ?? [],
    ...(values.note !== undefined && { note: values.note }),
  });
  const { responses, match, missing, unrecordedFinds } = await captureCase(tmdbCase, [
    first,
    ...rest,
  ]);
  if (missing.length > 0) {
    throw new Error(`the recordings lack responses this lookup needs:\n  ${missing.join("\n  ")}`);
  }
  if (unrecordedFinds.length > 0) {
    console.warn(`no /find response recorded; add it again from a newer recording`);
  }
  saveResponses({ ...loadResponses(), ...responses });
  saveCases([...loadCases().filter((c) => c.title !== tmdbCase.title), tmdbCase]);
  console.log(`added "${tmdbCase.title}": matched ${match.tmdb_id ?? "none"}`);
}

async function baseline(): Promise<void> {
  const results = await runCases();
  const missing = results.flatMap((result) => result.missing);
  if (missing.length > 0) {
    throw new Error(`fixture lacks responses:\n  ${missing.join("\n  ")}`);
  }
  const comparison = compare(loadBaseline(), results);
  console.log(report(results, comparison));
  if (
    comparison.newlyWrong.length > 0 ||
    comparison.precision.after < comparison.precision.before
  ) {
    throw new Error("not recorded: precision would drop; fix the matcher instead");
  }
  saveBaseline(baselineOf(results));
  console.log("baseline.json written");
}

const [command, ...args] = process.argv.slice(2);
if (command === "add") await add(args);
else if (command === "baseline") await baseline();
else throw new Error(`unknown command ${command ?? "(none)"}: add or baseline`);
