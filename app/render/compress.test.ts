import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import { encode, negotiate } from "./compress.ts";
import type { DocumentLoader } from "./document.ts";
import { createHandler, type FunctionUrlEvent } from "./handler.ts";
import type { RenderResponse } from "./respond.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

const PAGE: RenderResponse = {
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
  body: "<!doctype html><p>Col·lecció d’il·lusions</p>",
};

describe("negotiate", () => {
  it.each([
    ["gzip, deflate, br, zstd", "br"],
    ["gzip, deflate", "gzip"],
    ["br;q=0, gzip;q=0.5", "gzip"],
    ["*", "br"],
    ["*;q=0, gzip", "gzip"],
    ["identity", undefined],
    ["", undefined],
    [undefined, undefined],
  ])("%j picks %s", (header, wanted) => {
    expect(negotiate(header)).toBe(wanted);
  });
});

describe("encode", () => {
  it("compresses a page with brotli, and says so", () => {
    const encoded = encode(PAGE, "gzip, br");
    expect(encoded).toMatchObject({ status: 200, encoded: true });
    expect(encoded.headers).toEqual({
      ...PAGE.headers,
      "content-encoding": "br",
      vary: "accept-encoding",
    });
    expect(brotliDecompressSync(encoded.body).toString("utf8")).toBe(PAGE.body);
  });

  it("falls back to gzip", () => {
    const encoded = encode(PAGE, "gzip");
    expect(encoded.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(encoded.body).toString("utf8")).toBe(PAGE.body);
  });

  it("sends the text as it is to a client that takes neither, still varying", () => {
    const encoded = encode(PAGE, undefined);
    expect(encoded.encoded).toBe(false);
    expect(encoded.headers).toEqual({ ...PAGE.headers, vary: "accept-encoding" });
    expect(encoded.body.toString("utf8")).toBe(PAGE.body);
  });

  it("leaves a redirect, which has no body, alone", () => {
    const redirect = { status: 301, headers: { location: "/" }, body: "" };
    expect(encode(redirect, "br")).toEqual({ ...redirect, body: Buffer.from(""), encoded: false });
  });

  it("leaves HEAD's empty body uncompressed, with no Content-Encoding, still varying", () => {
    const head = encode({ ...PAGE, body: "" }, "br");
    expect(head.encoded).toBe(false);
    expect(head.headers).toEqual({ ...PAGE.headers, vary: "accept-encoding" });
    expect(head.body).toHaveLength(0);
  });
});

describe("the Lambda adapter", () => {
  const loader: DocumentLoader = { get: () => Promise.resolve(DOC), lastReadFailed: () => false };
  const handle = createHandler({ loader, now: () => NOW });
  const event = (acceptEncoding?: string): FunctionUrlEvent => ({
    rawPath: "/",
    rawQueryString: "",
    headers: acceptEncoding === undefined ? {} : { "accept-encoding": acceptEncoding },
    requestContext: { http: { method: "GET" } },
  });

  it("sends a compressed page as base64", async () => {
    const result = await handle(event("gzip, deflate, br"));
    expect(result).toMatchObject({ statusCode: 200, isBase64Encoded: true });
    expect(result?.headers["content-encoding"]).toBe("br");
    const html = brotliDecompressSync(Buffer.from(result?.body ?? "", "base64")).toString("utf8");
    expect(html).toMatch(/^<!doctype html>/);
  });

  it("sends plain text when the client takes no compression", async () => {
    const result = await handle(event());
    expect(result?.isBase64Encoded).toBeUndefined();
    expect(result?.body).toMatch(/^<!doctype html>/);
  });
});
