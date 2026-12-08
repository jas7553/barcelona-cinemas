import { describe, expect, it, vi } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import { createDocumentLoader, type DocumentRead } from "./document.ts";

const START = new Date("2026-11-23T18:00:00+01:00").getTime();
const FIRST = buildFixture(new Date(START));
const SECOND = buildFixture(new Date(START + 3_600_000));
const SECOND_TEXT = JSON.stringify(SECOND);

type Read = (etag: string | undefined) => Promise<DocumentRead>;

/** A string other than "not-modified" is a document without an ETag. */
function setup(...results: (Exclude<DocumentRead, "not-modified"> | string | Error)[]) {
  let elapsed = 0;
  const read = vi.fn<Read>(() => {
    const next = results.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(
      typeof next === "string" && next !== "not-modified" ? { text: next } : next,
    );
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
  let resolve: (value: DocumentRead) => void = () => undefined;
  const promise = new Promise<DocumentRead>((r) => {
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

describe("re-reading only a changed document", () => {
  const first = { text: JSON.stringify(FIRST), etag: '"first"' };
  const second = { text: SECOND_TEXT, etag: '"second"' };

  it("the first read sends no ETag; a re-read sends the last good document's", async () => {
    const { loader, read, advance } = setup(first, second, "not-modified");
    await loader.get();
    advance(60_001);
    await loader.get();
    advance(60_001);
    await loader.get();
    expect(read.mock.calls).toEqual([[undefined], ['"first"'], ['"second"']]);
  });

  it("unchanged keeps the document and isn't a failure", async () => {
    const { loader, log, advance } = setup(first, "not-modified");
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(loader.lastReadFailed()).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it("unchanged after a failed read clears the failure", async () => {
    const { loader, advance } = setup(first, new Error("S3 is down"), "not-modified");
    await loader.get();
    advance(60_001);
    await loader.get();
    expect(loader.lastReadFailed()).toBe(true);
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(loader.lastReadFailed()).toBe(false);
  });

  it.each([
    ["fails the schema", { text: JSON.stringify({ ...FIRST, schema_version: 3 }), etag: '"bad"' }],
    ["isn't JSON", { text: "{", etag: '"bad"' }],
  ])("a document that %s keeps the last good ETag, so it is fetched again", async (_, bad) => {
    const { loader, read, advance } = setup(first, bad, second);
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(FIRST);
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
    expect(read.mock.calls).toEqual([[undefined], ['"first"'], ['"first"']]);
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
    expect(loader.lastReadFailed()).toBe(true);
  });

  it("and the next good read clears the failure", async () => {
    const { loader, advance } = setup(JSON.stringify(FIRST), undefined, SECOND_TEXT);
    await loader.get();
    expect(loader.lastReadFailed()).toBe(false);
    advance(60_001);
    await loader.get();
    expect(loader.lastReadFailed()).toBe(true);
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
    expect(loader.lastReadFailed()).toBe(false);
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
    expect(loader.lastReadFailed()).toBe(true);
  });

  it("the first good read 60 s later is served", async () => {
    const { loader, advance } = setup(undefined, SECOND_TEXT);
    await loader.get();
    advance(60_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
  });

  it("tries again after 5 s, not on every request", async () => {
    const { loader, read, advance } = setup(undefined, undefined, SECOND_TEXT);
    await loader.get();
    advance(4_999);
    await loader.get();
    expect(read).toHaveBeenCalledTimes(1);
    advance(2);
    await loader.get();
    expect(read).toHaveBeenCalledTimes(2);
    advance(5_001);
    await expect(loader.get()).resolves.toEqual(SECOND);
  });

  it("once one has loaded, waits 60 s again", async () => {
    const { loader, read, advance } = setup(undefined, JSON.stringify(FIRST), SECOND_TEXT);
    await loader.get();
    advance(5_001);
    await loader.get();
    advance(59_999);
    await expect(loader.get()).resolves.toEqual(FIRST);
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("a read that doesn't answer", () => {
  it("counts as failed after the timeout, keeping the last good document", async () => {
    vi.useFakeTimers();
    try {
      let elapsed = 0;
      const read = vi
        .fn<Read>()
        .mockResolvedValueOnce({ text: JSON.stringify(FIRST) })
        .mockImplementationOnce(() => new Promise(() => undefined));
      const log = vi.fn<(message: string) => void>();
      const loader = createDocumentLoader({
        read,
        now: () => new Date(START + elapsed),
        log,
        readTimeoutMs: 4_000,
      });
      await loader.get();
      elapsed = 60_001;
      const stalled = loader.get();
      await vi.advanceTimersByTimeAsync(4_000);
      await expect(stalled).resolves.toEqual(FIRST);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/no answer in 4000 ms/));
      expect(loader.lastReadFailed()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answering after the timeout changes nothing until the next read", async () => {
    vi.useFakeTimers();
    try {
      let elapsed = 0;
      const late = deferred();
      const read = vi
        .fn<Read>()
        .mockResolvedValueOnce({ text: JSON.stringify(FIRST) })
        .mockImplementationOnce(() => late.promise)
        .mockResolvedValueOnce({ text: SECOND_TEXT });
      const loader = createDocumentLoader({
        read,
        now: () => new Date(START + elapsed),
        log: vi.fn(),
        readTimeoutMs: 4_000,
      });
      await loader.get();
      elapsed = 60_001;
      const stalled = loader.get();
      await vi.advanceTimersByTimeAsync(4_000);
      await stalled;
      late.resolve({ text: SECOND_TEXT });
      await vi.advanceTimersByTimeAsync(0);
      elapsed += 1_000;
      await expect(loader.get()).resolves.toEqual(FIRST);
      expect(loader.lastReadFailed()).toBe(true);
      expect(read).toHaveBeenCalledTimes(2);
      elapsed += 60_000;
      await expect(loader.get()).resolves.toEqual(SECOND);
      expect(read).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("concurrent requests share one read", () => {
  it("on the first load", async () => {
    const pending = deferred();
    const read = vi.fn<Read>(() => pending.promise);
    const loader = createDocumentLoader({ read, now: () => new Date(START), log: vi.fn() });
    const both = Promise.all([loader.get(), loader.get()]);
    pending.resolve({ text: JSON.stringify(FIRST) });
    await expect(both).resolves.toEqual([FIRST, FIRST]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("on a re-read, and both get the new document", async () => {
    let elapsed = 0;
    const pending = deferred();
    const read = vi
      .fn<Read>()
      .mockResolvedValueOnce({ text: JSON.stringify(FIRST) })
      .mockImplementationOnce(() => pending.promise);
    const loader = createDocumentLoader({
      read,
      now: () => new Date(START + elapsed),
      log: vi.fn(),
    });
    await loader.get();
    elapsed = 60_001;
    const both = Promise.all([loader.get(), loader.get()]);
    pending.resolve({ text: SECOND_TEXT });
    await expect(both).resolves.toEqual([SECOND, SECOND]);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
