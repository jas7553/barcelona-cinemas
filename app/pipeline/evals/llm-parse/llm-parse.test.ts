/** The llm-parse eval's offline parts: recordings, the reply cache and scoring, with a fake model. */
import {
  cpSync,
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
import type { Converse } from "../../reader/reader.ts";
import { replayFetcher } from "../../recordings.ts";
import { loadRegistry } from "../../registry.ts";
import { cachedConverse, NotCachedError } from "./cache.ts";
import { pagesOf } from "./pages.ts";
import { localRecordings, recordingDir, unpackBundle } from "./recording.ts";
import { restructure } from "./restructure.ts";
import { scorePair, scoreParse } from "./score.ts";

const INLINE = "app/pipeline/fixtures/recorded/inline";
const ENGLISH = join(INLINE, "english_cinema_bcn/catalog-multi-film");
const LIVE = "app/pipeline/fixtures/recorded/live-2026-11-24";

const tempDir = (): string => mkdtempSync(join(tmpdir(), "llm-parse-test-"));

const usage = { inputTokens: 100, outputTokens: 10 };

const reply = (input: unknown) => ({
  content: [{ toolUse: { toolUseId: "t1", name: "record_showings", input } }],
  usage,
});

/** Reads the English case's film pages as they show them; finds nothing on any other page. */
const fakeModel: Converse = ({ messages }) => {
  const page = JSON.stringify(messages[0]?.content);
  if (page.includes("Mooby Gran Sarri")) {
    return Promise.resolve(
      reply({
        title: "Project Hail Mary",
        groups: [
          { cinema: "Verdi", date: "Sat 28 Mar", times: ["18:00", "18:00"] },
          { cinema: "Cinemes Verdi", date: "Sun 29 Mar", times: ["20:30 VOSE IMAX"] },
          { cinema: "Cin Diag", date: "Sat 28 Mar", times: ["21:00 IMAX"] },
          { cinema: "Mooby Gran Sarrià", date: "Mon 30 Mar", times: ["19:15"] },
          { cinema: "Nonexistent Cinema", date: "Sat 28 Mar", times: ["22:00"] },
        ],
      }),
    );
  }
  if (page.includes("Zumzeig")) {
    return Promise.resolve(
      reply({
        title: "Dune: Part Three",
        groups: [
          { cinema: "Cinesa Diagonal", date: "Tue 31 Mar", times: ["17:45"] },
          { cinema: "Zumzeig Cinema", date: "Tue 31 Mar", times: ["22:30"] },
        ],
      }),
    );
  }
  return Promise.resolve(reply({ title: "", groups: [] }));
};

describe("pagesOf", () => {
  it("keeps the English feed's film pages, not its index", () => {
    expect(pagesOf(ENGLISH).map((page) => [page.source, page.url])).toEqual([
      [
        "english_cinema_bcn",
        "https://listings.example.test/m/project-hail-mary/in-english-in-barcelona",
      ],
      [
        "english_cinema_bcn",
        "https://listings.example.test/m/dune-part-three/in-english-in-barcelona",
      ],
      ["english_cinema_bcn", "https://listings.example.test/m/ghost-film"],
    ]);
  });

  it("keeps Verdi's film pages, not the cartellera or Admit One", () => {
    const pages = pagesOf(LIVE);
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((page) => page.source === "verdi")).toBe(true);
    expect(pages.map((page) => new URL(page.url).pathname)).not.toContain("/cartellera");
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

describe("scoring", () => {
  const registry = loadRegistry();
  // The English case, with Dune's title on its page, so its reading has no problem.
  const scored = tempDir();
  cpSync(ENGLISH, scored, { recursive: true });
  const dune = readdirSync(scored).find((file) => file.includes("dune")) ?? "";
  const duneHtml = readFileSync(join(scored, dune), "utf8");
  writeFileSync(join(scored, dune), duneHtml.replace("<body>", "<body><h1>Dune: Part Three</h1>"));

  it("scores a reading against the provider, with its tokens", async () => {
    const pages = pagesOf(scored);
    const result = await scoreParse(pages, scored, "english_cinema_bcn", fakeModel, registry);
    // Six distinct showings; the unknown cinema's is left out, and so is the page only it is on.
    expect(result.score).toMatchObject({ matched: 6, missed: 0, invented: 0, versionWrong: 0 });
    expect(result.unresolved).toBe(2);
    const calls = pages.length + result.retried;
    expect(result.tokens).toEqual({ input: 100 * calls, output: 10 * calls });
  });

  it("with a limit, scores only the films on the pages read", async () => {
    // Ghost Film's page, then Dune's: Hail Mary's showings are on a page left unread.
    const pages = pagesOf(scored).reverse();
    const result = await scoreParse(pages, scored, "english_cinema_bcn", fakeModel, registry, 2);
    expect(result.pages).toBe(2);
    expect(result.score.missed).toBe(0);
    expect(result.score.matched).toBeGreaterThan(0);
  });

  it("reads Verdi with its sala lookups", async () => {
    const result = await scoreParse(pagesOf(LIVE), LIVE, "verdi", fakeModel, registry);
    expect(result.score.matched).toBe(0);
    expect(result.score.missed).toBeGreaterThan(0);
  });

  it("in a pair, reuses the earlier recording's clean readings", async () => {
    const recording = { pages: pagesOf(scored), dir: scored };
    const result = await scorePair(recording, recording, "english_cinema_bcn", fakeModel, registry);
    expect(result.score).toMatchObject({ matched: 6, missed: 0, invented: 0 });
    // Only the pages left with problems are read again.
    expect(result.read).toBe(2);
  });
});
