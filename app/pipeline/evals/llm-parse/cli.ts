/**
 * Scores the model page reader (`app/pipeline/reader/`) against the films expected of each
 * recording, saved in `app/pipeline/evals/llm-parse/expected/` under the recording's name.
 *
 *   npm run evals:llm-parse -- measure [--recording <r>]...
 *   npm run evals:llm-parse -- parse [--recording <r>]...
 *     [--restructure] [--limit <pages>] [--verbose] [--offline] [--cache <dir>]
 *   npm run evals:llm-parse -- pair --recording <earlier> --recording <later> [same options]
 *
 * A recording is a directory, a run archive bundle (`.json.gz`) or one in S3 (`s3://bucket/key`);
 * by default, every `full-*` directory in `app/pipeline/fixtures/recorded/`. `measure` estimates
 * the cleaned pages' input tokens without calling Bedrock. `parse` reads each page from scratch.
 * `pair` reads the earlier recording, then the later one as a later refresh would, reusing what it
 * can; it scores the later one. Replies are cached in `--cache` (`.cache/llm-parse/`), so a re-run
 * is free; `--offline` answers only from it. `--restructure` first rewrites each page's markup, as
 * a stand-in for a redesign.
 */
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { cleanHtml } from "../../reader/clean.ts";
import { bedrockConverse } from "../../reader/reader.ts";
import { loadRegistry } from "../../registry.ts";
import { cachedConverse } from "./cache.ts";
import { pagesOf } from "./pages.ts";
import { localRecordings, recordingDir, RECORDED } from "./recording.ts";
import { restructure } from "./restructure.ts";
import { expectedFilms, scorePair, scoreParse, type SourceResult } from "./score.ts";

/** Nova 2 Lite's on-demand price per token, input and output. */
const PRICE = { input: 0.39e-6, output: 3.27e-6 };

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    recording: { type: "string", multiple: true },
    limit: { type: "string" },
    restructure: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    offline: { type: "boolean", default: false },
    cache: { type: "string", default: ".cache/llm-parse" },
  },
});
const command = positionals[0];
const specs = values.recording ?? localRecordings();
if (specs.length === 0) {
  throw new Error(
    `no recordings: copy the full-* recordings into ${RECORDED}, or pass --recording`,
  );
}
if (command === "pair" && specs.length !== 2) {
  throw new Error("pair needs exactly two --recording: the earlier, then the later");
}
if (command === "pair" && values.limit !== undefined) throw new Error("pair takes no --limit");
const recordings = await Promise.all(
  specs.map(async (spec) => {
    const dir = await recordingDir(spec);
    const pages = pagesOf(dir).map((page) => ({
      ...page,
      html: values.restructure ? restructure(page.html) : page.html,
    }));
    return { name: basename(dir), dir, pages };
  }),
);
const pct = (n: number, d: number): string => (d === 0 ? "-" : `${((n / d) * 100).toFixed(1)}%`);
const usd = (input: number, output: number): number => input * PRICE.input + output * PRICE.output;

function report(name: string, r: SourceResult): void {
  const { matched, missed, invented } = r.score;
  if (values.verbose) {
    for (const line of r.lines) console.log(line);
    for (const problem of r.problems) console.log(`unresolved ${problem}`);
  }
  const perPage = (n: number): string => (r.read === 0 ? "-" : String(Math.round(n / r.read)));
  console.log(
    `${name} (${String(r.pages)} pages, ${String(r.read)} read): ` +
      `recall ${pct(matched, matched + missed)}, precision ${pct(matched, matched + invented)} ` +
      `(matched ${String(matched)}, missed ${String(missed)}, invented ${String(invented)}); ` +
      `version wrong ${String(r.score.versionWrong)}, booking URL wrong ${String(r.score.urlWrong)}, ` +
      `IMDb id wrong ${String(r.score.imdbWrong)}, retitled ${String(r.score.retitled)}; ` +
      `retried ${String(r.retried)}, fixed by retry ${String(r.rescued)}, ` +
      `unresolved ${String(r.unresolved)}; ` +
      `tokens ${String(r.tokens.input)} in, ${String(r.tokens.output)} out ` +
      `(${perPage(r.tokens.input)} / ${perPage(r.tokens.output)} per page read), ` +
      `$${usd(r.tokens.input, r.tokens.output).toFixed(4)}; ${r.seconds.toFixed(0)} s`,
  );
}

if (command === "measure") {
  for (const { name, pages } of recordings) {
    const chars = pages.reduce((sum, p) => sum + cleanHtml(p.html).text.length, 0);
    const tokens = Math.round(chars / 4);
    console.log(
      `${name}: ${String(pages.length)} pages, ~${String(tokens)} input ` +
        `tokens, ~$${(tokens * PRICE.input).toFixed(3)} before output and retries`,
    );
  }
} else if (command === "parse" || command === "pair") {
  const registry = loadRegistry();
  const converse = cachedConverse(
    values.cache,
    values.offline
      ? undefined
      : bedrockConverse(new BedrockRuntimeClient({ region: "eu-central-1" })),
  );
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  let total = 0;
  const [first] = recordings;
  for (const target of command === "pair" ? recordings.slice(1) : recordings) {
    const name = command === "pair" ? `${first?.name ?? ""} → ${target.name}` : target.name;
    let result: SourceResult;
    try {
      const expected = expectedFilms(target.name);
      result =
        command === "pair" && first !== undefined
          ? await scorePair(first, target, expected, converse, registry)
          : await scoreParse(target.pages, target.dir, expected, converse, registry, limit);
    } catch (error) {
      console.log(`${name}: skipped (${String(error)})`);
      continue;
    }
    total += usd(result.tokens.input, result.tokens.output);
    report(name, result);
  }
  console.log(`~$${total.toFixed(4)} at Bedrock prices (cached replies count too)`);
} else {
  console.error("usage: npm run evals:llm-parse -- measure | parse | pair [options]");
  process.exitCode = 1;
}
