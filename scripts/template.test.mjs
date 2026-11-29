// Drift guard for FACT A: the CSP sha256 allowances. template.yaml now carries
// the new site's CSP; e2e/serve.mjs builds the old site's from cspScriptHashes().

import { describe, it, expect } from "vitest";
import {
  EXPIRED_REDIRECT_SCRIPT,
  INLINE_SCRIPTS,
  PREFS_SCRIPT,
  SEEN_SCRIPT,
  ORDER_SCRIPT,
  SPECULATION_RULES,
  cspScriptHashes,
  renderDocument,
} from "./template.mjs";
import { PREF_KEYS } from "../src/domain/prefs.ts";

function samplePage({ notFound = false } = {}) {
  return renderDocument({
    title: "t",
    headExtra: "",
    bodyHtml: "<main></main>",
    data: { a: 1 },
    entrySrc: "/assets/x.js",
    notFound,
  });
}

/** Bodies of the executable inline scripts in a document (inert data blocks excluded). */
function inlineScripts(html) {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => ({ tag: m[0], body: m[1] }))
    // Inert data blocks (the hydration payload, ld+json) are not executed, so
    // CSP never evaluates them and they need no allowance.
    .filter(({ tag }) => !/type="application\/(json|ld\+json)"/.test(tag))
    .map(({ body }) => body);
}

describe("CSP inline-script hashes", () => {
  it("covers exactly the inline scripts the rendered documents actually contain", () => {
    // Guards the case where someone adds an inline <script> to the template
    // but not to INLINE_SCRIPTS — the hash set above would still be "complete".
    const shipped = new Set([...inlineScripts(samplePage()), ...inlineScripts(samplePage({ notFound: true }))]);
    expect([...shipped].sort()).toEqual(Object.values(INLINE_SCRIPTS).sort());
  });
});

describe("pre-paint prefs script", () => {
  it("reads the same key the prefs store writes", () => {
    expect(PREFS_SCRIPT).toContain(`"${PREF_KEYS.home}"`);
    expect(SEEN_SCRIPT).toContain(`"${PREF_KEYS.seen}"`);
    expect(ORDER_SCRIPT).toContain(`"${PREF_KEYS.home}"`);
    expect(ORDER_SCRIPT).toContain(`"${PREF_KEYS.favourites}"`);
  });
});

describe("404 document", () => {
  it("carries the expired-page redirect, ahead of everything else in <head>", () => {
    const html = samplePage({ notFound: true });
    expect(inlineScripts(html)[0]).toBe(EXPIRED_REDIRECT_SCRIPT);
    expect(inlineScripts(samplePage())).not.toContain(EXPIRED_REDIRECT_SCRIPT);
  });

  /** Where the redirect sends a path, or null when it leaves the 404 alone. */
  function redirectFor(pathname) {
    let target = null;
    new Function("location", EXPIRED_REDIRECT_SCRIPT)({
      pathname,
      replace: (to) => {
        target = to;
      },
    });
    return target;
  }

  it.each([
    ["/day/2026-09-30/", "/"],
    ["/day/2026-09-30", "/"],
    ["/film/1248832/2026-09-30/", "/film/1248832/"],
    ["/cinema/verdi-park/2026-09-30", "/cinema/verdi-park/"],
  ])("sends the expired page %s on to %s", (from, to) => {
    expect(redirectFor(from)).toBe(to);
  });

  it.each(["/film/1248832/", "/nope", "/day/", "/day/tomorrow/", "/film/1/2/2026-09-30/", "/privacy/"])(
    "leaves %s on the 404",
    (path) => {
      expect(redirectFor(path)).toBeNull();
    },
  );
});

describe("cspScriptHashes()", () => {
  it("derives from the body, so editing a script changes its hash", () => {
    // Sanity: the hashes are computed, not constants that happen to look right.
    expect(cspScriptHashes().PREFS_SCRIPT).toMatch(/^'sha256-[A-Za-z0-9+/]+={0,2}'$/);
    expect(cspScriptHashes().SPECULATION_RULES).not.toBe(cspScriptHashes().PREFS_SCRIPT);
    expect(INLINE_SCRIPTS.SPECULATION_RULES).toBe(SPECULATION_RULES);
  });
});
