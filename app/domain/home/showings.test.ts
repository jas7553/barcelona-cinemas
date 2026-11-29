import { describe, expect, it } from "vitest";
import type { Showing } from "../../shared/listings.ts";
import {
  hasStarted,
  inLanguage,
  isStale,
  listedShowings,
  showingDay,
  STALE_HOURS,
} from "./showings.ts";
import { DUBBED, NOW, TODAY, cinema, day, film, showing } from "./test-doc.ts";

const at = (iso: string) => new Date(iso);

describe("isStale: hidden once no source has answered for 36 h", () => {
  it("is 36 hours", () => {
    expect(STALE_HOURS).toBe(36);
  });

  it.each([
    ["1 h ago", "2026-11-27T11:00:00+01:00", false],
    ["35:59 ago", "2026-11-26T00:01:00+01:00", false],
    ["35:59:59.999 ago", "2026-11-26T00:00:00.001+01:00", false],
    ["exactly 36 h ago", "2026-11-26T00:00:00+01:00", true],
    ["36:01 ago", "2026-11-25T23:59:00+01:00", true],
    ["a week ago", "2026-11-20T12:00:00+01:00", true],
    // A clock a little ahead of the renderer's is still an answer.
    ["a minute in the future", "2026-11-27T12:01:00+01:00", false],
  ])("checked %s: %s", (_, checkedAt, stale) => {
    expect(isStale({ checked_at: checkedAt }, NOW)).toBe(stale);
  });

  it("counts elapsed hours, not wall-clock ones, across the clocks going back", () => {
    // 2026-10-25 has 25 hours: 10:00Z on the 24th to 22:00Z on the 25th is 36 h.
    const checkedAt = "2026-10-24T12:00:00+02:00";
    expect(isStale({ checked_at: checkedAt }, at("2026-10-25T22:59:00+01:00"))).toBe(false);
    expect(isStale({ checked_at: checkedAt }, at("2026-10-25T23:00:00+01:00"))).toBe(true);
  });

  it("is stale when no source ever answered", () => {
    expect(isStale({}, NOW)).toBe(true);
  });
});

describe("hasStarted: today's past showings are hidden once they start", () => {
  const s = showing("verdi", TODAY, "15:15");
  it.each([
    ["a minute before", "2026-11-27T15:14:00+01:00", false],
    ["a millisecond before", "2026-11-27T15:14:59.999+01:00", false],
    ["at its start", "2026-11-27T15:15:00+01:00", true],
    ["after its start", "2026-11-27T15:16:00+01:00", true],
  ])("%s", (_, now, started) => {
    expect(hasStarted(s, at(now))).toBe(started);
  });

  it("reads the instant, whatever the offset it is written in", () => {
    expect(hasStarted({ starts_at: "2026-11-27T15:15+01:00" }, at("2026-11-27T14:15:00Z"))).toBe(
      true,
    );
    expect(hasStarted({ starts_at: "2026-11-27T15:15+01:00" }, at("2026-11-27T14:14:00Z"))).toBe(
      false,
    );
  });

  it("leaves tonight's after-midnight showing until it starts", () => {
    const late = showing("phenomena", TODAY, "00:30");
    expect(hasStarted(late, at("2026-11-27T23:59:00+01:00"))).toBe(false);
    expect(hasStarted(late, at("2026-11-28T00:30:00+01:00"))).toBe(true);
  });
});

describe("showingDay: the cinema day ends at 06:00", () => {
  it.each([
    ["2026-11-28T00:30+01:00", "2026-11-27"],
    ["2026-11-28T05:59+01:00", "2026-11-27"],
    ["2026-11-28T06:00+01:00", "2026-11-28"],
    ["2026-11-28T23:59+01:00", "2026-11-28"],
    // The night the clocks go back.
    ["2026-10-25T02:30+01:00", "2026-10-24"],
  ])("%s is on %s", (startsAt, cinemaDay) => {
    expect(showingDay({ starts_at: startsAt })).toBe(cinemaDay);
  });
});

describe("inLanguage", () => {
  it.each([
    ["original", "en", true, true],
    ["original", "other", false, true],
    ["original", "unknown", false, true],
    ["dubbed", "en", false, true],
    ["dubbed", "other", false, true],
    ["dubbed", "unknown", false, true],
  ] as const)("%s with %s audio: in English %s, in any language %s", (version, audio, en, all) => {
    expect(inLanguage({ version, audio }, "en")).toBe(en);
    expect(inLanguage({ version, audio }, "all")).toBe(all);
  });
});

describe("listedShowings", () => {
  const cinemas = [
    cinema("verdi"),
    cinema("texas", { checked_at: new Date(NOW.getTime() - 35 * 3_600_000).toISOString() }),
    cinema("zumzeig", { checked_at: new Date(NOW.getTime() - 36 * 3_600_000).toISOString() }),
  ];
  const key = (s: Showing) => `${s.cinema_id} ${s.starts_at} ${s.version}`;

  it("drops started showings, stale cinemas and unknown cinemas", () => {
    const f = film("f1", [
      showing("verdi", TODAY, "11:59"),
      showing("verdi", TODAY, "12:00"),
      showing("verdi", TODAY, "12:01"),
      showing("texas", TODAY, "18:00"),
      showing("zumzeig", TODAY, "18:00"),
      showing("nowhere", TODAY, "18:00"),
    ]);
    expect(listedShowings(f, cinemas, NOW, { lang: "all" }).map(key)).toEqual([
      key(showing("verdi", TODAY, "12:01")),
      key(showing("texas", TODAY, "18:00")),
    ]);
  });

  it("keeps only English original version under en, everything under all", () => {
    const f = film("f1", [
      showing("verdi", TODAY, "18:00"),
      showing("verdi", TODAY, "19:00", DUBBED),
      showing("verdi", TODAY, "20:00", { audio: "other" }),
      showing("verdi", TODAY, "21:00", { audio: "unknown" }),
    ]);
    expect(listedShowings(f, cinemas, NOW, { lang: "en" }).map(key)).toEqual([
      key(showing("verdi", TODAY, "18:00")),
    ]);
    expect(listedShowings(f, cinemas, NOW, { lang: "all" })).toHaveLength(4);
  });

  it("filters by cinema day, so an after-midnight showing counts for the day before", () => {
    const on = (startsAt: string) => ({ ...showing("verdi", TODAY, "18:00"), starts_at: startsAt });
    const f = film("f1", [
      on("2026-11-28T05:59+01:00"),
      on("2026-11-28T06:00+01:00"),
      on("2026-11-29T00:30+01:00"),
      on("2026-11-29T05:59+01:00"),
      on("2026-11-29T06:00+01:00"),
    ]);
    expect(
      listedShowings(f, cinemas, NOW, { lang: "en", date: "2026-11-28" }).map((s) => s.starts_at),
    ).toEqual(["2026-11-28T06:00+01:00", "2026-11-29T00:30+01:00", "2026-11-29T05:59+01:00"]);
  });

  it("lists in start order", () => {
    const f = film("f1", [
      showing("verdi", day(2), "18:00"),
      showing("texas", day(1), "21:00"),
      showing("verdi", day(1), "17:00"),
    ]);
    expect(listedShowings(f, cinemas, NOW, { lang: "en" }).map((s) => s.starts_at)).toEqual([
      showing("verdi", day(1), "17:00").starts_at,
      showing("texas", day(1), "21:00").starts_at,
      showing("verdi", day(2), "18:00").starts_at,
    ]);
  });

  it("lists nothing for an ended film", () => {
    expect(listedShowings(film("f1", []), cinemas, NOW, { lang: "all" })).toEqual([]);
  });
});
