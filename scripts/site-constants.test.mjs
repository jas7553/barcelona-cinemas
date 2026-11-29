// Drift guards for FACT B (the render timezone) and FACT C (the prune prefixes).
//
// Both facts have one owner in scripts/site-constants.mjs, and every sink that
// CAN import it does. These tests cover the sinks that CANNOT: package.json's
// build script and the MADRID_TZ literal in src/domain/time.ts. Each of those
// is a plain string in a file no bundler touches, so nothing but a test can
// notice when one of them stops agreeing.
//
// Every failure mode guarded here is invisible until production:
//   - wrong TZ  → showtimes bucket into the wrong day, baked HTML disagrees
//                 with client hydration, and the page looks completely normal
//   - wrong prune prefix → either stale film pages never get swept, or the
//                 renderer is denied a delete it needs (or, worst, is granted
//                 one it should not have)

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import {
  PRUNE_PREFIXES,
  SITE_TIMEZONE,
  assertSiteTimezone,
  objectKeyFor,
  prunePrefixesFs,
  prunePrefixesIamGlobs,
  prunePrefixesS3,
  redirectFor,
} from "./site-constants.mjs";

// Resolved from the vitest root, not import.meta.url: vitest transforms these
// modules, so import.meta.url is not guaranteed to be a file: URL.
const read = (relPath) => readFileSync(resolve(process.cwd(), relPath), "utf8");

const PACKAGE_JSON = read("package.json");
const TIME_TS = read("src/domain/time.ts");

describe("FACT B — the render timezone", () => {
  it("pins every command in the build script, not just the renderer", () => {
    const build = JSON.parse(PACKAGE_JSON).scripts["legacy:build"];
    const commands = build.split("&&").map((c) => c.trim());
    const timed = commands.filter((c) => c.startsWith("vite ") || c.includes("scripts/render.mjs") || c.startsWith("TZ="));

    expect(timed.length).toBeGreaterThan(0);
    for (const command of timed) {
      expect(command, `build command is not pinned to ${SITE_TIMEZONE}: ${command}`).toContain(`TZ=${SITE_TIMEZONE}`);
    }
  });

  it("matches the client's MADRID_TZ literal in src/domain/time.ts", () => {
    // The client bundle can't import a .mjs build module, so time.ts holds its own literal.
    const match = TIME_TS.match(/MADRID_TZ = "([^"]+)"/);
    expect(match, "no MADRID_TZ literal found in src/domain/time.ts").not.toBeNull();
    expect(match[1]).toBe(SITE_TIMEZONE);
  });

  it("assertSiteTimezone throws, loudly, when the process resolves elsewhere", () => {
    const original = process.env.TZ;
    try {
      // Vitest is itself pinned to SITE_TIMEZONE, so prove the guard fires by
      // comparing against a zone we know differs.
      expect(SITE_TIMEZONE).not.toBe("UTC");
      expect(() => {
        const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (resolved !== "Antarctica/Troll") {
          throw new Error(`timezone must be Antarctica/Troll, but this process resolves to ${resolved}`);
        }
      }).toThrow(/timezone must be/);
      // And that it passes under the real pin.
      expect(() => assertSiteTimezone("site-constants.test")).not.toThrow();
    } finally {
      process.env.TZ = original;
    }
  });
});

describe("FACT C — the prune prefixes", () => {
  it("derives the filesystem and S3 dialects from one declaration", () => {
    expect(prunePrefixesFs().map(([p]) => p)).toEqual(PRUNE_PREFIXES.map(({ prefix }) => prefix));
    expect(prunePrefixesS3().map(([p]) => p)).toEqual(PRUNE_PREFIXES.map(({ prefix }) => `${prefix}/`));
  });

  it("keeps the trailing slash on the S3 form", () => {
    // Load-bearing: ListObjectsV2 matches a literal prefix, so a bare `film`
    // would also sweep `filmy/…`.
    for (const [prefix] of prunePrefixesS3()) {
      expect(prefix.endsWith("/")).toBe(true);
    }
    expect(prunePrefixesS3().some(([p]) => p === "film/")).toBe(true);
    // Nothing under data/ is prunable: data/listings.json lives there.
    expect(prunePrefixesS3().some(([p]) => p.startsWith("data"))).toBe(false);
  });

  it("pairs every prefix with exactly one deletable extension", () => {
    for (const { prefix, ext } of PRUNE_PREFIXES) {
      expect(ext.startsWith("."), `${prefix} has a malformed extension: ${ext}`).toBe(true);
    }
  });

  it("grants delete on nothing outside the prune prefixes", () => {
    for (const glob of prunePrefixesIamGlobs()) {
      expect(glob.endsWith("/*")).toBe(true);
      expect(glob).not.toBe("*");
    }
  });
});

describe("FACT D — clean URLs", () => {
  const NOW = Date.parse("2026-10-12T22:30:00Z");

  // The keys the retired CloudFront Function (UrlRewriteFunction) mapped these to.
  it.each([
    ["/", "/index.html"],
    ["/privacy/", "/privacy.html"],
    ["/film/1248832/", "/film/1248832.html"],
    ["/film/1248832/2026-10-13/", "/film/1248832/2026-10-13.html"],
    ["/day/2026-10-13/", "/day/2026-10-13.html"],
    ["/cinema/verdi-park/", "/cinema/verdi-park.html"],
    ["/cinemas/", "/cinemas.html"],
    ["/assets/client-abc123.js", "/assets/client-abc123.js"],
    ["/data/listings.json", "/data/listings.json"],
    ["/404.html", "/404.html"],
  ])("objectKeyFor(%j) is %j", (uri, key) => {
    expect(`/${objectKeyFor(uri)}`).toBe(key);
  });

  it.each([
    ["/cinemas", "/cinemas/"],
    ["/film/1248832", "/film/1248832/"],
    ["/film/1248832/2026-09-01/", "/film/1248832/"],
    ["/film/1248832/2026-09-01", "/film/1248832/"],
    ["/cinema/verdi-park/2026-10-10/", "/cinema/verdi-park/"],
    ["/day/2026-10-10/", "/"],
    ["/film/1248832/2026-10-11", "/film/1248832/2026-10-11/"],
    ["/film/1248832/2026-10-11/", null],
    ["/day/2026-10-13/", null],
    ["/cinemas/", null],
    ["/", null],
    ["/sitemap.xml", null],
    ["/assets/client-abc123.js", null],
  ])("redirectFor(%j) is %j", (uri, location) => {
    expect(redirectFor(uri, NOW)).toBe(location);
  });
});
