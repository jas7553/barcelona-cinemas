// The CSP lets the pre-paint script of Home and the film page run by its hash (plan §3, Browser);
// csp.test.ts pins the template's policy to csp.ts, so changing the script without the template
// fails there.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import { CONTENT_SECURITY_POLICY } from "./csp.ts";
import { respond } from "./respond.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

function inlineScripts(path: string, rawQuery = ""): string[] {
  const html = respond({ method: "GET", path, rawQuery }, NOW, DOC).body;
  return [...html.matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1] ?? "");
}

describe("the pre-paint script", () => {
  it.each([
    ["/", ""],
    ["/", "seen=hide"],
    ["/", "date=2026-11-30&sort=popular"],
    ["/film/900008/", ""],
  ])("is the page's one inline script, before the stylesheet (%s?%s)", (path, query) => {
    const html = respond({ method: "GET", path, rawQuery: query }, NOW, DOC).body;
    expect(inlineScripts(path, query)).toHaveLength(1);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('<link rel="stylesheet"'));
  });

  it("is allowed by its hash, taken from the script exactly as the page has it", () => {
    const [script = ""] = inlineScripts("/");
    const hash = createHash("sha256").update(script).digest("base64");
    const scriptSrc = /(?:^|; )script-src ([^;]+)/.exec(CONTENT_SECURITY_POLICY)?.[1];
    expect(scriptSrc).toBe(`'self' 'sha256-${hash}'`);
  });

  it.each(["/cinemas/", "/about/", "/privacy/", "/nope/"])("isn't on %s", (path) => {
    expect(inlineScripts(path)).toEqual([]);
  });
});
