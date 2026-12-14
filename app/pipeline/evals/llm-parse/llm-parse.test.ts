/** The llm-parse eval's offline parts: recordings, the reply cache and scoring, with a fake model. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { toolCall } from "../../providers/testFetcher.ts";
import { recordedModel } from "../../reader/replay.ts";
import type { Converse } from "../../reader/reader.ts";
import { replayFetcher } from "../../recordings.ts";
import { loadRegistry } from "../../registry.ts";
import type { ScrapedFilm } from "../../types.ts";
import { cachedConverse, NotCachedError } from "./cache.ts";
import { pagesOf } from "./pages.ts";
import { localRecordings, recordingDir, unpackBundle } from "./recording.ts";
import { restructure } from "./restructure.ts";
import { expectedFilms, scorePair, scoreParse } from "./score.ts";

const INLINE = "app/pipeline/fixtures/recorded/inline";
const ENGLISH = join(INLINE, "english_cinema_bcn/catalog-multi-film");

const tempDir = (): string => mkdtempSync(join(tmpdir(), "llm-parse-test-"));

const reply = (input: unknown) => ({
  content: toolCall(input),
  usage: { inputTokens: 100, outputTokens: 10 },
});

describe("pagesOf", () => {
  it("keeps the English feed's film pages, not its index", () => {
    expect(pagesOf(ENGLISH).map((page) => page.url)).toEqual([
      "https://listings.example.test/m/project-hail-mary/in-english-in-barcelona",
      "https://listings.example.test/m/dune-part-three/in-english-in-barcelona",
      "https://listings.example.test/m/ghost-film",
    ]);
  });
});

describe("restructure", () => {
  it("renames data attributes, reorders their dates and swaps containers and headings", () => {
    const html = restructure(
      '<div><h3>Verdi</h3><a data-showtime-label="Sun 29 Nov 12:00" data-sala-label="VP">12:00</a></div>',
    );
    expect(html).toContain('<section><h5>Verdi</h5><a data-v1="29 Nov (Sun) 12:00" data-v2="VP">');
    expect(html).not.toContain("data-showtime-label");
  });
});

describe("cachedConverse", () => {
  const request = { system: "s", messages: [{ role: "user" as const, content: [{ text: "p" }] }] };

  it("asks the model once, then answers from the cache", async () => {
    const dir = tempDir();
    const model = vi.fn<Converse>(() => Promise.resolve(reply({})));
    const converse = cachedConverse(dir, model);
    const first = await converse(request);
    const second = await converse(request);
    expect(model).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(await cachedConverse(dir)(request)).toEqual(first);
  });

  it("offline, refuses a request it hasn't seen", async () => {
    const dir = tempDir();
    await cachedConverse(dir, () => Promise.resolve(reply({})))(request);
    await expect(cachedConverse(dir)({ ...request, system: "other" })).rejects.toThrow(
      NotCachedError,
    );
  });
});

describe("recordings", () => {
  it("lists a root's full-* recordings, oldest first", () => {
    const root = tempDir();
    for (const name of ["full-2026-11-28-2124", "inline", "full-2026-11-24-2303"]) {
      mkdirSync(join(root, name));
    }
    expect(localRecordings(root)).toEqual([
      join(root, "full-2026-11-24-2303"),
      join(root, "full-2026-11-28-2124"),
    ]);
    expect(localRecordings(join(root, "none"))).toEqual([]);
  });

  it("unpacks a run archive bundle into a recording that replays", async () => {
    const files = Object.fromEntries(
      readdirSync(ENGLISH).map((file) => [file, readFileSync(join(ENGLISH, file), "utf8")]),
    );
    files["run.json"] = JSON.stringify({
      run_id: "run",
      trigger: "schedule",
      pages: [],
      films: {},
    });
    const file = join(tempDir(), "0600-run.json.gz");
    writeFileSync(file, gzipSync(JSON.stringify({ files })));
    const dir = await recordingDir(file);
    expect(dir).not.toBe(ENGLISH);
    expect(pagesOf(dir)).toEqual(pagesOf(ENGLISH));
    const page = await replayFetcher(dir).get("https://listings.example.test/m/ghost-film", {
      timeoutMs: 1000,
    });
    expect(page.status).toBe(200);
  });

  it("refuses a bundle naming a file outside its directory", () => {
    const bytes = Buffer.from(JSON.stringify({ files: { "../escape.json": "{}" } }));
    expect(() => unpackBundle(bytes, "bad.json")).toThrow();
  });

  it("takes a recording directory as it is", async () => {
    expect(await recordingDir(ENGLISH)).toBe(ENGLISH);
    expect(existsSync(join(ENGLISH, "manifest.json"))).toBe(true);
  });
});

describe("expectedFilms", () => {
  it("reads a recording's saved films, and refuses one with none", () => {
    const root = tempDir();
    const films = [{ title: "Alien", showings: [] }];
    writeFileSync(join(root, "full-1.json"), JSON.stringify(films));
    expect(expectedFilms("full-1", root)).toEqual(films);
    expect(() => expectedFilms("full-2", root)).toThrow("no expected films for full-2");
  });
});

describe("scoring", () => {
  const registry = loadRegistry();
  const model = recordedModel(ENGLISH);
  const snapshot = "app/pipeline/fixtures/snapshots/english_cinema_bcn/catalog-multi-film.json";
  const { films } = JSON.parse(readFileSync(snapshot, "utf8")) as { films: ScrapedFilm[] };

  it("scores a reading against the expected films, with its tokens", async () => {
    const pages = pagesOf(ENGLISH);
    const result = await scoreParse(pages, ENGLISH, films, model, registry);
    // Six distinct showings; the unknown cinema's is left out, and so is the page only it is on.
    expect(result.score).toMatchObject({ matched: 6, missed: 0, invented: 0, versionWrong: 0 });
    expect(result.unresolved).toBe(2);
    const calls = pages.length + result.retried;
    expect(result.tokens).toEqual({ input: 100 * calls, output: 10 * calls });
  });

  it("with a limit, scores only the films on the pages read", async () => {
    // Ghost Film's page, then Dune's: Hail Mary's showings are on a page left unread.
    const pages = pagesOf(ENGLISH).reverse();
    const result = await scoreParse(pages, ENGLISH, films, model, registry, 2);
    expect(result.pages).toBe(2);
    expect(result.score.missed).toBe(0);
    expect(result.score.matched).toBeGreaterThan(0);
  });

  it("in a pair, reuses the earlier recording's clean readings", async () => {
    const recording = { pages: pagesOf(ENGLISH), dir: ENGLISH };
    const result = await scorePair(recording, recording, films, model, registry);
    expect(result.score).toMatchObject({ matched: 6, missed: 0, invented: 0 });
    // Only the pages left with problems are read again.
    expect(result.read).toBe(2);
  });
});
