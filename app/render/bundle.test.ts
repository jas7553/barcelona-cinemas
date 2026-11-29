/**
 * The Lambda bundle as `sam build` makes it, from template.yaml's esbuild settings, imported and
 * sent Function URL events: what a bundling setting breaks fails here rather than in production.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { build, type BuildOptions } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import type * as Handler from "./handler.ts";
import { buildProperties } from "./testing/template.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

function list(value: string | string[] | undefined): string[] {
  if (!Array.isArray(value)) throw new Error(`expected a list, got ${String(value)}`);
  return value;
}

function pairs(value: string | string[] | undefined): Record<string, string> {
  return Object.fromEntries(
    list(value).map((pair) => {
      const at = pair.indexOf("=");
      return [pair.slice(0, at), pair.slice(at + 1)] as const;
    }),
  );
}

/** The BuildProperties keys samOptions maps; any other would make this bundle differ from SAM's. */
const MAPPED = new Set([
  "EntryPoints",
  "Format",
  "Target",
  "Minify",
  "Sourcemap",
  "OutExtension",
  "External",
  "Banner",
]);

function flag(value: string | string[] | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value !== "true" && value !== "false")
    throw new Error(`expected true or false, got ${String(value)}`);
  return value === "true";
}

/** SAM's esbuild call for the function: its fixed flags, its defaults, then the template's settings. */
function samOptions(): BuildOptions {
  const props = buildProperties("RenderFunction");
  const unmapped = Object.keys(props).filter((key) => !MAPPED.has(key));
  if (unmapped.length > 0)
    throw new Error(`BuildProperties this test doesn't map: ${unmapped.join(", ")}`);
  const format = props["Format"];
  const target = props["Target"];
  if (format !== "esm" || typeof target !== "string")
    throw new Error("unexpected Format or Target");
  return {
    bundle: true,
    platform: "node",
    minify: flag(props["Minify"], true),
    entryPoints: list(props["EntryPoints"]).map((entry) => path.join(ROOT, entry)),
    format,
    target,
    sourcemap: flag(props["Sourcemap"], false),
    outExtension: pairs(props["OutExtension"]),
    external: list(props["External"]),
    banner: pairs(props["Banner"]),
  };
}

function event(method: string, rawPath: string, headers: Record<string, string> = {}) {
  return { rawPath, rawQueryString: "", headers, requestContext: { http: { method } } };
}

describe("the Lambda bundle", () => {
  let dir = "";
  let handle: ReturnType<typeof Handler.createHandler>;

  beforeAll(async () => {
    // Under node_modules, so the external @aws-sdk/* resolves, here from the repo's node_modules;
    // in production it is the runtime's SDK.
    const cache = path.join(ROOT, "node_modules/.cache");
    await mkdir(cache, { recursive: true });
    dir = await mkdtemp(path.join(cache, "render-bundle-"));
    await build({ ...samOptions(), outdir: dir, logLevel: "silent" });
    const bundle = (await import(
      pathToFileURL(path.join(dir, "handler.mjs")).href
    )) as typeof Handler;
    expect(typeof bundle.handler).toBe("function");
    handle = bundle.createHandler({
      loader: { get: () => Promise.resolve(DOC), lastReadFailed: () => false },
      now: () => NOW,
    });
  }, 30_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("renders a page, brotli-compressed and base64-encoded", async () => {
    const result = await handle(event("GET", "/", { "accept-encoding": "gzip, br" }));
    expect(result).toMatchObject({ statusCode: 200, isBase64Encoded: true });
    expect(result?.headers["content-encoding"]).toBe("br");
    const html = brotliDecompressSync(Buffer.from(result?.body ?? "", "base64")).toString("utf8");
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain(DOC.films[0]?.title);
  });

  it("redirects with no body", async () => {
    const result = await handle(event("GET", "/about", { "accept-encoding": "br" }));
    expect(result).toMatchObject({ statusCode: 301, body: "" });
    expect(result?.headers["location"]).toBe("/about/");
    expect(result?.isBase64Encoded).toBeUndefined();
  });

  it("answers HEAD with GET's status and no body", async () => {
    const result = await handle(event("HEAD", "/cinemas/", { "accept-encoding": "br" }));
    expect(result).toMatchObject({ statusCode: 200, body: "" });
    expect(result?.headers["content-encoding"]).toBeUndefined();
  });

  it("renders the 404 page", async () => {
    const result = await handle(event("GET", "/nope/"));
    expect(result?.statusCode).toBe(404);
    expect(result?.body).toMatch(/^<!doctype html>/);
  });
});
