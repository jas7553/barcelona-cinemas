import { describe, expect, it } from "vitest";
import { recordingLogger } from "../providers/testFetcher.ts";
import type { ArchivedPage, StoredReading } from "../types.ts";
import { readDaily, readingKey } from "./daily.ts";
import type { Converse } from "./reader.ts";

// 10:00 in Madrid on 2026-11-28.
const NOW = new Date("2026-11-28T09:00:00Z");
const TODAY = "2026-11-28";

const page = (url: string, times: readonly string[]) => ({
  url,
  html: `<html><body><h1>Alien</h1><p>${url}</p><div>dissabte 28 de novembre</div>${times
    .map((time) => `<a href="https://t.test/${time}"><time>${time}</time></a>`)
    .join("")}</body></html>`,
});

/** Answers each page with its own showtimes, or with `reply(html)` when given. */
function model(reply?: (html: string) => readonly string[] | Error): {
  converse: Converse;
  calls: () => number;
} {
  let calls = 0;
  const converse: Converse = ({ messages }) => {
    calls += 1;
    const html = JSON.stringify(messages[0]);
    const answer = reply?.(html) ?? [...html.matchAll(/>\s*(\d\d:\d\d)/g)].map(([, t]) => t ?? "");
    if (answer instanceof Error) return Promise.reject(answer);
    const links = [...html.matchAll(/href=\\"(L\d+)\\"/g)].map(([, ref]) => ref ?? "");
    return Promise.resolve({
      content: [
        {
          toolUse: {
            toolUseId: "t",
            name: "record_showings",
            input: {
              title: "Alien",
              groups: [
                {
                  cinema: "",
                  date: "dissabte 28 de novembre",
                  times: answer.map((time, i) => `${time} ${links[i] ?? ""}`.trim()),
                },
              ],
            },
          },
        },
      ],
      usage: { inputTokens: 100, outputTokens: 10 },
    });
  };
  return { converse, calls: () => calls };
}

const stored = (day: string, ...times: string[]): StoredReading => ({
  day,
  title: "Alien",
  showings: times.map((time) => ({ cinema: "", date: TODAY, time, labels: [] })),
});

const options = (converse: Converse, previous: Record<string, StoredReading> = {}) => {
  const { log, events } = recordingLogger();
  return {
    events,
    options: { converse, now: NOW, previous, checks: {}, log, provider: "p" },
  };
};

const times = (reading: { showings: { time: string }[] } | undefined) =>
  reading?.showings.map(({ time }) => time);

describe("readDaily", () => {
  it("reads a page not read today and stores the reading under a key that hides the URL", async () => {
    const { converse } = model();
    const { options: o } = options(converse, { [readingKey("u")]: stored("2026-11-27", "09:00") });
    const result = await readDaily([page("u", ["20:00", "22:00"])], o);
    expect(times(result.pages[0])).toEqual(["20:00", "22:00"]);
    expect(Object.keys(result.stored)).toEqual([readingKey("u")]);
    expect(readingKey("u")).not.toContain("u");
    expect(result.stored[readingKey("u")]?.day).toBe(TODAY);
    expect(result.summary).toMatchObject({ pages: 1, read: 1, reused: 0, input_tokens: 100 });
  });

  it("reuses today's reading of an unchanged page without asking, dropping showtimes that have started", async () => {
    const first = await readDaily(
      [page("u", ["09:30", "20:00"])],
      options(model().converse).options,
    );
    const { converse, calls } = model();
    const result = await readDaily(
      [page("u", ["09:30", "20:00"])],
      options(converse, first.stored).options,
    );
    expect(calls()).toBe(0);
    expect(times(result.pages[0])).toEqual(["20:00"]);
    expect(result.stored).toEqual(first.stored);
    expect(result.summary).toMatchObject({ read: 0, reused: 1 });
  });

  it("reads a changed page again at the first refresh of a later period, not within the period", async () => {
    const at = (iso: string, converse: Converse) => ({
      ...options(converse).options,
      now: new Date(iso),
    });
    // 07:00, 11:00 and 12:00 in Madrid.
    const morning = await readDaily(
      [page("u", ["20:00"])],
      at("2026-11-28T06:00:00Z", model().converse),
    );
    const late = model();
    const sameMorning = await readDaily([page("u", ["20:30"])], {
      ...at("2026-11-28T10:00:00Z", late.converse),
      previous: morning.stored,
    });
    expect(late.calls()).toBe(0);
    expect(times(sameMorning.pages[0])).toEqual(["20:00"]);
    const noon = model();
    const result = await readDaily([page("u", ["20:30"])], {
      ...at("2026-11-28T11:00:00Z", noon.converse),
      previous: sameMorning.stored,
    });
    expect(noon.calls()).toBe(1);
    expect(times(result.pages[0])).toEqual(["20:30"]);
  });

  it("reads a page again on a new cinema day, even unchanged", async () => {
    const yesterday = await readDaily([page("u", ["20:00"])], {
      ...options(model().converse).options,
      now: new Date("2026-11-27T09:00:00Z"),
    });
    const { converse, calls } = model();
    await readDaily([page("u", ["20:00"])], options(converse, yesterday.stored).options);
    expect(calls()).toBe(1);
  });

  it("forgets readings of pages no longer listed", async () => {
    const { converse } = model();
    const previous = { [readingKey("gone")]: stored(TODAY, "20:00") };
    const result = await readDaily([], options(converse, previous).options);
    expect(result.stored).toEqual({});
  });

  it("keeps the last clean reading for a page read with problems, and reads it again next time", async () => {
    const { converse } = model(() => ["20:00"]);
    const last = stored("2026-11-27", "21:00", "23:00");
    const { options: o, events } = options(converse, { [readingKey("u")]: last });
    const result = await readDaily([page("u", ["20:00", "22:00"])], o);
    expect(times(result.pages[0])).toEqual(["21:00", "23:00"]);
    expect(result.stored[readingKey("u")]).toEqual(last);
    expect(result.summary).toMatchObject({ read: 1, retried: 1, unresolved: 1 });
    expect(events).toContainEqual(
      expect.objectContaining({
        event: "reader_unresolved",
        fields: expect.objectContaining({ kept: "previous" }) as object,
      }),
    );
  });

  it("uses a partial reading when there's no earlier one, without storing it", async () => {
    const { converse } = model(() => ["20:00"]);
    const result = await readDaily([page("u", ["20:00", "22:00"])], options(converse).options);
    expect(times(result.pages[0])).toEqual(["20:00"]);
    expect(result.stored).toEqual({});
  });

  it("falls back to the last reading when the model fails, failing the source past a quarter of pages", async () => {
    const { converse } = model((html) =>
      html.includes("bad") ? new Error("throttled") : ["20:00"],
    );
    const last = stored("2026-11-27", "21:00");
    const { options: o, events } = options(converse, { [readingKey("bad")]: last });
    const pages = [page("bad", ["20:00"]), page("ok", ["20:00"])];
    const result = await readDaily(pages, o);
    expect(times(result.pages[0])).toEqual(["21:00"]);
    expect(times(result.pages[1])).toEqual(["20:00"]);
    expect(result.stored[readingKey("bad")]).toEqual(last);
    expect(result).toMatchObject({ failed: true, summary: { errors: 1, read: 1 } });
    expect(events.map(({ event }) => event)).toContain("reader_failed");
  });

  it("starts no read once the collection is winding down", async () => {
    const { converse, calls } = model();
    const windDown = AbortSignal.abort();
    const last = stored("2026-11-27", "21:00");
    const result = await readDaily([page("u", ["20:00"])], {
      ...options(converse, { [readingKey("u")]: last }).options,
      windDown,
    });
    expect(calls()).toBe(0);
    expect(times(result.pages[0])).toEqual(["21:00"]);
    expect(result.summary).toMatchObject({ skipped: 1, read: 0 });
  });

  it("archives each page with what came of it, every reply of a retried reading included", async () => {
    const { converse } = model((html) =>
      html.includes("bad") ? new Error("throttled") : ["20:00"],
    );
    const reused = { ...stored(TODAY, "21:00"), period: 0 };
    const archived: ArchivedPage[] = [];
    await readDaily([page("short", ["20:00", "22:00"]), page("same", []), page("bad", [])], {
      ...options(converse, { [readingKey("same")]: reused }).options,
      archive: { page: (entry) => archived.push(entry) },
    });
    expect(archived).toMatchObject([
      { provider: "p", url: "short", outcome: "read", reading: { problems: [expect.any(String)] } },
      { url: "same", outcome: "reused", reading: reused },
      { url: "bad", outcome: "error", error: "Error: throttled" },
    ]);
    expect(archived[0]?.replies).toHaveLength(2);
    expect(archived[0]?.page).toMatch(/^[0-9a-f]{32}$/);
  });

  it("leaves behind a read still running when the collection winds down", async () => {
    const wind = new AbortController();
    const converse: Converse = () => {
      wind.abort();
      return new Promise(() => undefined);
    };
    const result = await readDaily([page("u", ["20:00"])], {
      ...options(converse).options,
      windDown: wind.signal,
    });
    expect(result.pages).toEqual([undefined]);
    expect(result.summary).toMatchObject({ skipped: 1 });
  });
});
