/**
 * Records every live source's HTTP for replay in tests. Reads the sources' config from the
 * environment, which `npm run record` loads from `.env` (see `sourceConfigFromEnv`).
 *
 *   npm run record [-- [--max-lookups <n>] <out-dir>]
 *
 * The out dir defaults to app/pipeline/fixtures/recorded/live-<Madrid date>-<HHMM>. `--max-lookups`
 * raises TMDb's lookup cap so the recording holds every film's lookup; by default it's a cold
 * refresh's.
 */
import { parseArgs } from "node:util";
import { madridWallClock } from "../shared/madrid.ts";
import { consoleLogger } from "./log.ts";
import { loadRegistry } from "./registry.ts";
import { liveSources, recordSources, sourceConfigFromEnv } from "./sources.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "max-lookups": { type: "string" } },
});
const maxLookupsArg = values["max-lookups"];
const maxLookups = maxLookupsArg === undefined ? undefined : Number(maxLookupsArg);
if (
  positionals.length > 1 ||
  (maxLookups !== undefined && !(Number.isInteger(maxLookups) && maxLookups >= 0))
) {
  console.error("usage: npm run record [-- [--max-lookups <n>] <out-dir>]");
  process.exit(1);
}
const now = new Date();
const { date, time } = madridWallClock(now);
const outDir =
  positionals[0] ?? `app/pipeline/fixtures/recorded/live-${date}-${time.replace(":", "")}`;

const log = consoleLogger({ run: "record" });
const { config, missing } = sourceConfigFromEnv(process.env);
if (missing.length > 0) log.warn("record_config_missing", { env_vars: missing });

const failed = await recordSources(liveSources, config, {
  outDir,
  now,
  registry: loadRegistry(),
  log,
  ...(maxLookups !== undefined && { maxLookups }),
});
log.info("record_done", { out_dir: outDir, failed });
if (failed.length > 0) process.exitCode = 1;
