import { describe, expect, it, vi } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import { createDocumentLoader } from "./document.ts";

const START = new Date("2026-11-23T18:00:00+01:00").getTime();
const FIRST = buildFixture(new Date(START));
const SECOND = buildFixture(new Date(START + 3_600_000));
const SECOND_TEXT = JSON.stringify(SECOND);

type Read = () => Promise<string | undefined>;

function setup(...results: (string | undefined | Error)[]) {
  let elapsed = 0;
  const read = vi.fn<Read>(() => {
    const next = results.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const log = vi.fn<(message: string) => void>();
  const loader = createDocumentLoader({ read, now: () => new Date(START + elapsed), log });
  return {
    loader,
    read,
    log,
    advance: (ms: number) => {
      elapsed += ms;
    },
  };
}

function deferred() {
  let resolve: (value: string | undefined) => void = () => undefined;
  const promise = new Promise<string | undefined>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("loading", () => {
  it("the first request reads and parses the document", async () => {
    const { loader, read } = setup(JSON.stringify(FIRST));
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("nothing is read before the first request", () => {
    const { read } = setup(JSON.stringify(FIRST));
    expect(read).not.toHaveBeenCalled();
  });

  it("requests within 60 s reuse the document without reading", async () => {
    const { loader, read, advance } = setup(JSON.stringify(FIRST), SECOND_TEXT);
    await loader.get();
    advance(59_999);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a request once the document is over 60 s old re-reads it and gets the new one", async () => {
    const { loader, read, advance } = setup(JSON.stringify(FIRST), SECOND_TEXT);
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("the 60 s count again from the re-read", async () => {
    const { loader, read, advance } = setup(JSON.stringify(FIRST), SECOND_TEXT, SECOND_TEXT);
    await loader.get();
    advance(60_001);
    await loader.get();
    advance(59_999);
    await loader.get();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("a failed re-read keeps the last good document, and logs", () => {
  it.each([
    ["the document is missing", undefined],
    ["the read throws", new Error("S3 is down")],
    ["the text isn't JSON", "{"],
    ["the JSON fails the schema", JSON.stringify({ ...FIRST, schema_version: 3 })],
  ])("when %s", async (_, failure) => {
    const { loader, log, advance } = setup(JSON.stringify(FIRST), failure);
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(log).toHaveBeenCalled();
  });

  it("and tries again 60 s later, not on every request", async () => {
    const { loader, read, advance } = setup(JSON.stringify(FIRST), undefined, SECOND_TEXT);
    await loader.get();
    advance(60_001);
    await loader.get();
    advance(1_000);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(read).toHaveBeenCalledTimes(2);
    advance(60_000);
    await expect(loader.get()).resolves.toEqual(SECOND);
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe("no good document yet", () => {
  it.each([
    ["the document is missing", undefined],
    ["the read throws", new Error("S3 is down")],
    ["the JSON fails the schema", JSON.stringify({ ...FIRST, cinemas: [] })],
  ])("when %s, resolves to undefined rather than rejecting, and logs", async (_, failure) => {
    const { loader, log } = setup(failure);
    await expect(loader.get()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });

  it("the first good read 60 s later is served", async () => {
    const { loader, advance } = setup(undefined, SECOND_TEXT);
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
  });
});

describe("concurrent requests share one read", () => {
  it("on the first load", async () => {
    const pending = deferred();
    const read = vi.fn<Read>(() => pending.promise);
    const loader = createDocumentLoader({ read, now: () => new Date(START), log: vi.fn() });
    const both = Promise.all([loader.get(), loader.get()]);
    pending.resolve(JSON.stringify(FIRST));
    await expect(both).resolves.toEqual([FIRST, FIRST]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("on a re-read, and both get the new document", async () => {
    let elapsed = 0;
    const pending = deferred();
    const read = vi
      .fn<Read>()
      .mockResolvedValueOnce(JSON.stringify(FIRST))
      .mockImplementationOnce(() => pending.promise);
    const loader = createDocumentLoader({
      read,
      now: () => new Date(START + elapsed),
      log: vi.fn(),
    });
    await loader.get();
    elapsed = 60_001;
    const both = Promise.all([loader.get(), loader.get()]);
    pending.resolve(SECOND_TEXT);
    await expect(both).resolves.toEqual([SECOND, SECOND]);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
