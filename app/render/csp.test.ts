import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "./csp.ts";

const TEMPLATE = readFileSync(new URL("../../template.yaml", import.meta.url), "utf8");

/** Each top-level resource of the given type, by logical id, as its raw YAML block. */
function resourcesOfType(type: string): Map<string, string> {
  const blocks = TEMPLATE.split(/^(?= {2}\w+:\n)/m);
  return new Map(
    blocks.flatMap((block) => {
      const head = /^ {2}(\w+):\n {4}Type: (\S+)/.exec(block);
      return head?.[2] === type && head[1] ? [[head[1], block] as const] : [];
    }),
  );
}

function capture(block: string, pattern: RegExp): string | undefined {
  return pattern.exec(block)?.[1];
}

/** The headers a ResponseHeadersPolicy's SecurityHeadersConfig makes CloudFront send. */
function securityHeaders(block: string): Record<string, string | undefined> {
  const csp = capture(block, /ContentSecurityPolicy: >-\n((?: {14}.+\n)+)/);
  const maxAge = capture(block, /AccessControlMaxAgeSec: (\d+)/);
  const hsts = [
    maxAge === undefined ? undefined : `max-age=${maxAge}`,
    block.includes("IncludeSubdomains: true") ? "includeSubDomains" : undefined,
    block.includes("Preload: true") ? "preload" : undefined,
  ].filter((part) => part !== undefined);
  return {
    "content-security-policy": csp
      ?.split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" "),
    "x-content-type-options": /ContentTypeOptions:\n {12}Override: true/.test(block)
      ? "nosniff"
      : undefined,
    "x-frame-options": capture(block, /FrameOption: (\w+)/),
    "referrer-policy": capture(block, /ReferrerPolicy: ([a-z-]+)$/m),
    "strict-transport-security": hsts.join("; "),
  };
}

describe("template.yaml's response headers policies", () => {
  const policies = resourcesOfType("AWS::CloudFront::ResponseHeadersPolicy");

  it("include the pages' policy", () => {
    expect([...policies.keys()]).toContain("SecurityHeadersPolicy");
  });

  it.each([...policies])("%s sends the security headers in csp.ts", (_name, block) => {
    expect(securityHeaders(block)).toEqual(SECURITY_HEADERS);
  });
});

it("allows images from TMDb and nothing else off-site", () => {
  expect(CONTENT_SECURITY_POLICY.match(/\w+:\/\/[^\s;]+/g)).toEqual(["https://image.tmdb.org"]);
});
