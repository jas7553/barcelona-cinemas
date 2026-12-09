/**
 * Turns a refresh's archive bundle into a recording directory, for the evals' `--recording`.
 *
 *   npm run corpus:unpack -- <bundle.json.gz> <out-dir>
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { unpackBundle } from "./archive.ts";

const { positionals } = parseArgs({ allowPositionals: true });
const [bundle, outDir] = positionals;
if (positionals.length !== 2 || bundle === undefined || outDir === undefined) {
  console.error("usage: npm run corpus:unpack -- <bundle.json.gz> <out-dir>");
  process.exit(1);
}
unpackBundle(readFileSync(bundle), outDir);
