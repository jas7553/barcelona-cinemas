import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Listings } from "../shared/listings.ts";
import { recordingLogger } from "./providers/testFetcher.ts";
import { readState } from "./state.ts";

const ROOT = join(import.meta.dirname, "../..");
const RECORDING = join(import.meta.dirname, "fixtures/recorded/live-2026-11-24");

describe("refresh:local --out --state-out, replaying a recording", () => {
  let dir = "";
  let stdout = "";

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "refresh-local-"));
    const result = await promisify(execFile)(
      join(ROOT, "node_modules/.bin/tsx"),
      [
        "app/pipeline/refresh-local.ts",
        "--replay",
        RECORDING,
        "--out",
        join(dir, "listings.json"),
        "--state-out",
        join(dir, "state.json"),
      ],
      { cwd: ROOT, env: { PATH: process.env["PATH"], TZ: process.env["TZ"] } },
    );
    stdout = result.stdout;
  }, 30_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes a document that passes the schema", async () => {
    const listings = Listings.parse(JSON.parse(await readFile(join(dir, "listings.json"), "utf8")));
    expect(listings.films.length).toBeGreaterThan(0);
    expect(stdout).toContain("written to");
  });

  it("writes the state a refresh would store with it, stamped for that document", async () => {
    const listings = Listings.parse(JSON.parse(await readFile(join(dir, "listings.json"), "utf8")));
    const { log, events } = recordingLogger();
    const state = readState(await readFile(join(dir, "state.json"), "utf8"), log);
    expect(events).toEqual([]);
    expect(state?.generated_at).toBe(listings.generated_at);
    expect(Object.keys(state?.snapshots ?? {}).length).toBeGreaterThan(0);
  });
});
