import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { runArchive, unpackBundle } from "./archive.ts";
import { stubFetcher } from "./providers/testFetcher.ts";
import { replayFetcher } from "./recordings.ts";
import { readReplayCase } from "./sources.ts";

const FEED = "https://secret-feed.test/k9x7q2/feed";
const FILM = "https://secret-feed.test/films/alien-2026";
const NOW = new Date("2026-12-10T05:00:00Z");

const tmp = (): string => mkdtempSync(join(tmpdir(), "archive-"));

describe("runArchive", () => {
  it("bundles a recording that replays under the stand-ins, with the readings, holding no secret", async () => {
    const { fetcher } = stubFetcher({
      [FEED]: `<a href="${FILM}">Alien</a>`,
      [FILM]: "<h1>Alien</h1>",
    });
    const archive = runArchive(
      fetcher,
      { listingsFeedUrl: FEED },
      { runId: "r1", trigger: "manual", now: NOW },
    );
    await archive.fetcher.get(FEED, { timeoutMs: 1 });
    await archive.fetcher.get(FILM, { timeoutMs: 1 });
    archive.sink.page({ provider: "english", url: FILM, showtimes: [], outcome: "skipped" });
    archive.films({ english: [{ title: "Alien", showings: [] }] });

    const { key, body, pages } = archive.bundle();
    expect(key).toBe("runs/2026-12-10/0600-r1.json.gz");
    expect(pages).toBe(1);
    expect(gunzipSync(body).toString("utf8")).not.toMatch(/secret-feed|k9x7q2/);

    const dir = tmp();
    unpackBundle(body, dir);
    const { now, config } = readReplayCase(dir);
    expect(now).toEqual(NOW);
    const replay = replayFetcher(dir);
    const feed = await replay.get(config.listingsFeedUrl ?? "", { timeoutMs: 1 });
    expect(feed.text).toContain("listings-feed.example.test/films/alien-2026");
    const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as unknown;
    expect(run).toMatchObject({
      run_id: "r1",
      trigger: "manual",
      pages: [{ url: "https://listings-feed.example.test/films/alien-2026" }],
      films: { english: [{ title: "Alien" }] },
    });
  });
});

describe("unpackBundle", () => {
  it("refuses a file name that leaves the directory", () => {
    const body = gzipSync(JSON.stringify({ files: { "../escape.json": "{}" } }));
    expect(() => {
      unpackBundle(body, tmp());
    }).toThrow(/plain file name/);
  });
});
