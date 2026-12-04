/**
 * Writes the fixture document to a file.
 *
 *   npm run fixture -- <out.json> [--now <ISO-8601 instant>|late-night] [--state all-stale]
 *
 * `--now late-night` is 23:30 Madrid on 2026-11-23: today has nothing left, tomorrow does.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { Listings } from "../shared/listings.ts";
import { buildFixture, FIXTURE_STATES, LATE_NIGHT_NOW } from "./build.ts";

const { values, positionals } = parseArgs({
  options: { now: { type: "string" }, state: { type: "string" } },
  allowPositionals: true,
});
const [out] = positionals;
const now =
  values.now === undefined
    ? new Date()
    : values.now === "late-night"
      ? LATE_NIGHT_NOW
      : new Date(values.now);
const state = FIXTURE_STATES.find((s) => s === (values.state ?? "default"));
if (
  out === undefined ||
  positionals.length > 1 ||
  Number.isNaN(now.getTime()) ||
  state === undefined
) {
  console.error(
    "usage: npm run fixture -- <out.json> [--now <ISO-8601 instant>|late-night] [--state default|all-stale]",
  );
  process.exit(1);
}

const doc = Listings.parse(buildFixture(now, state));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
