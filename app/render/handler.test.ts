import { describe, expect, it, vi } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import type { Listings } from "../shared/listings.ts";
import { createDocumentLoader, type DocumentLoader } from "./document.ts";
import { createHandler, type FunctionUrlEvent } from "./handler.ts";
import type { RenderRequest, RenderResponse } from "./respond.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

function event(method: string, rawPath: string, rawQueryString = ""): FunctionUrlEvent {
  return { rawPath, rawQueryString, requestContext: { http: { method } } };
}

function fakeLoader(doc: Listings | undefined, lastReadFailed = doc === undefined) {
  return {
    get: vi.fn<DocumentLoader["get"]>(() => Promise.resolve(doc)),
    lastReadFailed: () => lastReadFailed,
  };
}

type Respond = (request: RenderRequest, now: Date, doc: Listings | undefined) => RenderResponse;

const OK: RenderResponse = {
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8" },
  body: "<!doctype html>",
};

describe("requests", () => {
  it("passes method, path, raw query, the clock's now and the loaded document to the core", async () => {
    const respond = vi.fn<Respond>(() => OK);
    const handle = createHandler({ loader: fakeLoader(DOC), now: () => NOW, respond });
    await handle(event("GET", "/film/900008/", "lang=all"));
    expect(respond).toHaveBeenCalledWith(
      { method: "GET", path: "/film/900008/", rawQuery: "lang=all" },
      NOW,
      DOC,
    );
  });

  it("returns the core's response as statusCode, headers and body", async () => {
    const handle = createHandler({ loader: fakeLoader(DOC), now: () => NOW, respond: () => OK });
    await expect(handle(event("GET", "/"))).resolves.toMatchObject({
      statusCode: 200,
      headers: OK.headers,
      body: OK.body,
    });
  });

  it("reads the clock on every request", async () => {
    const later = new Date(NOW.getTime() + 90_000);
    const now = vi.fn<() => Date>().mockReturnValueOnce(NOW).mockReturnValueOnce(later);
    const respond = vi.fn<Respond>(() => OK);
    const handle = createHandler({ loader: fakeLoader(DOC), now, respond });
    await handle(event("GET", "/"));
    await handle(event("GET", "/"));
    expect(respond.mock.calls.map(([, at]) => at)).toEqual([NOW, later]);
  });

  it("asks the loader for the document on every request", async () => {
    const loader = fakeLoader(DOC);
    const handle = createHandler({ loader, now: () => NOW, respond: () => OK });
    await handle(event("GET", "/"));
    await handle(event("GET", "/about/"));
    expect(loader.get).toHaveBeenCalledTimes(2);
  });

  it("uses the real core by default", async () => {
    const handle = createHandler({ loader: fakeLoader(DOC), now: () => NOW });
    const result = await handle(event("GET", "/film/paper-moons/", "lang=all"));
    expect(result?.statusCode).toBe(301);
    expect(
      Object.entries(result?.headers ?? {}).find(([key]) => key.toLowerCase() === "location")?.[1],
    ).toBe("/film/900008/?lang=all");
  });

  it("with no document loaded, a listing page is a 503 rather than an error", async () => {
    const handle = createHandler({ loader: fakeLoader(undefined), now: () => NOW });
    await expect(handle(event("GET", "/"))).resolves.toMatchObject({ statusCode: 503 });
  });
});

describe("errors", () => {
  it("a rendering exception propagates out of the handler, so Lambda counts it", async () => {
    const boom = new Error("render failed");
    const handle = createHandler({
      loader: fakeLoader(DOC),
      now: () => NOW,
      respond: () => {
        throw boom;
      },
    });
    await expect(handle(event("GET", "/"))).rejects.toBe(boom);
  });
});

describe("keep-warm ping", () => {
  it("loads the document and returns without rendering", async () => {
    const loader = fakeLoader(DOC);
    const respond = vi.fn<Respond>(() => OK);
    const handle = createHandler({ loader, now: () => NOW, respond });
    await expect(handle({ source: "warm" })).resolves.toBeUndefined();
    expect(loader.get).toHaveBeenCalledTimes(1);
    expect(respond).not.toHaveBeenCalled();
  });

  it("throws while no good document has ever loaded, so Lambda counts an error", async () => {
    const handle = createHandler({ loader: fakeLoader(undefined), now: () => NOW });
    await expect(handle({ source: "warm" })).rejects.toThrow(/no good document/);
  });

  describe("after a good load, with the real loader", () => {
    function setup(...reads: (string | undefined | Error)[]) {
      let elapsed = 0;
      const loader = createDocumentLoader({
        read: () => {
          const next = reads.shift();
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        },
        now: () => new Date(NOW.getTime() + elapsed),
        log: () => undefined,
      });
      const handle = createHandler({ loader, now: () => NOW, respond: () => OK });
      return {
        handle,
        advance: (ms: number) => {
          elapsed += ms;
        },
      };
    }

    it.each([
      ["the document is missing", undefined],
      ["the read throws", new Error("AccessDenied")],
      ["the JSON fails the schema", JSON.stringify({ ...DOC, schema_version: 3 })],
    ])(
      "throws when the re-read fails (%s), while requests still get the last good document",
      async (_, failure) => {
        const { handle, advance } = setup(JSON.stringify(DOC), failure);
        await handle({ source: "warm" });
        advance(300_000);
        await expect(handle({ source: "warm" })).rejects.toThrow(/last document read failed/);
        await expect(handle(event("GET", "/"))).resolves.toMatchObject({ statusCode: 200 });
      },
    );

    it("succeeds when the re-read succeeds", async () => {
      const { handle, advance } = setup(JSON.stringify(DOC), undefined, JSON.stringify(DOC));
      await handle({ source: "warm" });
      advance(300_000);
      await expect(handle({ source: "warm" })).rejects.toThrow();
      advance(300_000);
      await expect(handle({ source: "warm" })).resolves.toBeUndefined();
    });
  });
});
