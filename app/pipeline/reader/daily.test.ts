import { describe, expect, it } from "vitest";
import { recordingLogger } from "../providers/testFetcher.ts";
import type { ArchivedPage, StoredReading } from "../types.ts";
import { readDaily, readingKey } from "./daily.ts";
import type { Converse } from "./reader.ts";

// 10:00 in Madrid on 2026-11-28.
const NOW = new Date("2026-11-28T09:00:00Z");
const TODAY = "2026-11-28";
// The refreshes at 22:00 and 17:00 in Madrid.
const LATE = new Date("2026-11-28T21:00:00Z");
const AFTERNOON = new Date("2026-11-28T16:00:00Z");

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

  describe("a page changed since today's reading", () => {
    /** Read at 10:00 Madrid, then the changed page at 22:00 or `now`. */
    async function reread(before: string, after: string, now = LATE) {
      const first = await readDaily(
        [{ url: "u", html: before }],
        options(model().converse).options,
      );
      const late = model();
      const result = await readDaily([{ url: "u", html: after }], {
        ...options(late.converse, first.stored).options,
        now,
      });
      return { calls: late.calls(), result, first };
    }
    const html = (other: string, ...showtimes: string[]) =>
      `<html><body><h1>Alien</h1><p>${other}</p><div>dissabte 28 de novembre</div>${showtimes.join("")}</body></html>`;
    const at = (cinema: string, time: string) =>
      `<h3>${cinema}</h3><a href="https://t.test/${time}" data-showtime-label="Sat 28 Nov ${time}">${time}</a>`;

    it("reuses the reading when only other text changed", async () => {
      const { calls, result, first } = await reread(
        html("Thu 18:30 · Mooby Balmes, 120 screenings", at("Verdi", "22:30")),
        html("Fri 17:00 · Mooby Balmes, 128 screenings", at("Verdi", "22:30")),
      );
      expect(calls).toBe(0);
      expect(result.stored).toEqual(first.stored);
      expect(result.summary).toMatchObject({ read: 0, reused: 1 });
    });

    it("reuses the reading when the page only lost showtimes", async () => {
      const { calls, result } = await reread(
        html("", at("Verdi", "20:00"), at("Verdi", "22:30")),
        html("", at("Verdi", "22:30")),
      );
      expect(calls).toBe(0);
      expect(times(result.pages[0])).toEqual(["22:30"]);
    });

    it("drops a showtime still to come that left the page, without asking", async () => {
      const { calls, result } = await reread(
        html("", at("Verdi", "22:30"), at("Verdi", "23:00")),
        html("", at("Verdi", "23:00")),
      );
      expect(calls).toBe(0);
      expect(times(result.pages[0])).toEqual(["23:00"]);
      expect(times(result.stored[readingKey("u")])).toEqual(["23:00"]);
    });

    it("reads the page again when a lost showtime would drop more showings than it held", async () => {
      const first = await readDaily(
        [{ url: "u", html: html("", at("Verdi", "22:30"), at("Verdi", "23:00")) }],
        options(model().converse).options,
      );
      // The model named the cinema differently from its heading, so no showing matches the page.
      const renamed = Object.fromEntries(
        Object.entries(first.stored).map(([key, reading]) => [
          key,
          { ...reading, showings: reading.showings.map((s) => ({ ...s, cinema: "Cines Verdi" })) },
        ]),
      );
      const late = model();
      const result = await readDaily([{ url: "u", html: html("", at("Verdi", "23:00")) }], {
        ...options(late.converse, renamed).options,
        now: new Date("2026-11-28T21:00:00Z"),
      });
      expect(late.calls()).toBe(1);
      expect(times(result.pages[0])).toEqual(["23:00"]);
    });

    it("reads the page again when it gained a showtime, at the 17:00 refresh", async () => {
      const { calls, result } = await reread(
        html("", at("Verdi", "22:30")),
        html("", at("Verdi", "22:30"), at("Verdi", "23:00")),
        AFTERNOON,
      );
      expect(calls).toBe(1);
      expect(times(result.pages[0])).toEqual(["22:30", "23:00"]);
    });

    it("defers a gained showtime to the 17:00 refresh, still dropping one that left", async () => {
      const before = html("", at("Verdi", "20:00"), at("Verdi", "22:30"));
      const after = html("", at("Verdi", "22:30"), at("Verdi", "23:00"));
      const first = await readDaily(
        [{ url: "u", html: before }],
        options(model().converse).options,
      );
      const noon = model();
      const deferred = await readDaily([{ url: "u", html: after }], {
        ...options(noon.converse, first.stored).options,
        now: new Date("2026-11-28T11:00:00Z"),
      });
      expect(noon.calls()).toBe(0);
      expect(times(deferred.pages[0])).toEqual(["22:30"]);
      expect(deferred.summary).toMatchObject({ read: 0, reused: 0, deferred: 1 });
      const afternoon = model();
      const result = await readDaily([{ url: "u", html: after }], {
        ...options(afternoon.converse, deferred.stored).options,
        now: AFTERNOON,
      });
      expect(afternoon.calls()).toBe(1);
      expect(times(result.pages[0])).toEqual(["22:30", "23:00"]);
    });

    it("reads the page again when it gained a showtime after other text in its element", async () => {
      const { calls } = await reread(
        html("", "<p>Sala 2<br>20:00</p>"),
        html("", "<p>Sala 2<br>20:00</p>", "<p>Sala 2<br>22:00</p>"),
        AFTERNOON,
      );
      expect(calls).toBe(1);
    });

    it("reads the page again when a showtime moved to another cinema", async () => {
      const { calls } = await reread(
        html("", at("Verdi", "22:30")),
        html("", at("Arenas", "22:30")),
        AFTERNOON,
      );
      expect(calls).toBe(1);
    });
  });

  it("reads a page again once when today's reading has no showtimes to compare", async () => {
    const { converse, calls } = model();
    const previous = { [readingKey("u")]: stored(TODAY, "20:00") };
    const result = await readDaily([page("u", ["20:00"])], options(converse, previous).options);
    expect(calls()).toBe(1);
    const again = model();
    await readDaily([page("u", ["20:00"])], options(again.converse, result.stored).options);
    expect(again.calls()).toBe(0);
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
    const reused = { ...stored(TODAY, "21:00"), showtimes: [] };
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
    expect(archived[0]?.showtimes.length).toBeGreaterThan(0);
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
