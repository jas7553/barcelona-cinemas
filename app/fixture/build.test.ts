import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Listings } from "../shared/listings.ts";
import { addDays, cinemaDay, madridWallClock } from "../shared/madrid.ts";
import { buildFixture, LATE_NIGHT_NOW, NO_ENGLISH_DAY, STALE_HOURS } from "./build.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DAY_MS = 86_400_000;

// Hundreds of builds of the 19-cinema fixture outrun the 5 s default on CI's runner.
describe("validates", { timeout: 30_000 }, () => {
  it.each([
    ["the day before clocks go forward", "2026-03-28T12:00:00+01:00"],
    ["clocks going forward", "2026-03-29T01:59:00+01:00"],
    ["after clocks go forward", "2026-03-29T03:00:00+02:00"],
    ["the day before clocks go back", "2026-10-24T12:00:00+02:00"],
    ["the first 02:30 when clocks go back", "2026-10-25T02:30:00+02:00"],
    ["the second 02:30 when clocks go back", "2026-10-25T02:30:00+01:00"],
    ["05:59 Madrid", "2026-11-23T05:59:00+01:00"],
    ["06:00 Madrid", "2026-11-23T06:00:00+01:00"],
    ["23:59 Madrid", "2026-11-23T23:59:00+01:00"],
    ["midnight on New Year", "2027-01-01T00:00:00+01:00"],
    ["a leap day", "2028-02-29T12:00:00+01:00"],
  ])("at %s", (_, iso) => {
    expect(() => Listings.parse(buildFixture(new Date(iso)))).not.toThrow();
    expect(() => Listings.parse(buildFixture(new Date(iso), "all-stale"))).not.toThrow();
  });

  it("for any now", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2020-01-01T00:00:00Z"),
          max: new Date("2040-12-31T23:59:59Z"),
          noInvalidDate: true,
        }),
        (now) => {
          expect(Listings.safeParse(buildFixture(now)).error).toBeUndefined();
        },
      ),
      { numRuns: 200 },
    );
  });

  it("for any now across a year, both clock changes included, in either state", () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date("2026-01-01T00:00:00Z"),
          max: new Date("2026-12-31T23:59:59Z"),
          noInvalidDate: true,
        }),
        fc.constantFrom("default" as const, "all-stale" as const),
        (now, state) => {
          expect(Listings.safeParse(buildFixture(now, state)).error).toBeUndefined();
        },
      ),
      { numRuns: 300 },
    );
  });
});

it("is deterministic", () => {
  expect(buildFixture(new Date(NOW))).toStrictEqual(buildFixture(NOW));
});

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

describe("covers", () => {
  const doc = buildFixture(NOW);
  const today = cinemaDay(NOW);
  const tomorrow = addDays(today, 1);
  const all = doc.films.flatMap((f) => f.showings.map((s) => ({ film: f, ...s })));
  const dayOf = (startsAt: string) => cinemaDay(new Date(startsAt));
  const film = (id: string) => doc.films.find((f) => f.id === id);
  const cinema = (id: string | undefined) => doc.cinemas.find((c) => c.id === id);
  const cinemasOf = (id: string) => [
    ...new Set((film(id)?.showings ?? []).map((s) => s.cinema_id)),
  ];
  const lastDay = (id: string) =>
    (film(id)?.showings ?? [])
      .map((s) => dayOf(s.starts_at))
      .sort()
      .at(-1);
  /** Days from the film's last showing to the earliest published_through among its cinemas. */
  const daysPublishedPast = (id: string) =>
    Math.min(
      ...cinemasOf(id).map(
        (c) =>
          (Date.parse(`${cinema(c)?.published_through}T00:00:00Z`) -
            Date.parse(`${lastDay(id)}T00:00:00Z`)) /
          DAY_MS,
      ),
    );
  const hoursSinceChecked = (c: { checked_at?: string | undefined }, now: Date) =>
    (now.getTime() - Date.parse(c.checked_at ?? "")) / 3_600_000;

  describe("the registry", () => {
    it("all 19 cinemas, across every chain and both coverages", () => {
      expect(doc.cinemas).toHaveLength(19);
      expect(new Set(doc.cinemas.map((c) => c.chain)).size).toBe(6);
      expect(new Set(doc.cinemas.map((c) => c.coverage))).toEqual(
        new Set(["full", "english_only"]),
      );
    });

    it("one cinema with no showings at all", () => {
      const listing = new Set(all.map((s) => s.cinema_id));
      expect(doc.cinemas.filter((c) => !listing.has(c.id)).map((c) => c.id)).toEqual(["sarria"]);
    });

    it("showings no later than each cinema's published_through, but for one cinema's presales", () => {
      const presales = all.filter(
        (s) => dayOf(s.starts_at) > (cinema(s.cinema_id)?.published_through ?? ""),
      );
      expect(new Set(presales.map((s) => s.cinema_id))).toEqual(new Set(["glories"]));
    });

    it("a cinema with presales listed after a gap past its published_through", () => {
      const through = cinema("glories")?.published_through ?? "";
      const days = new Set(
        all.filter((s) => s.cinema_id === "glories").map((s) => dayOf(s.starts_at)),
      );
      expect(through).toBe(addDays(today, 5));
      expect(days.has(through)).toBe(true);
      expect(days.has(addDays(through, 1)) || days.has(addDays(through, 2))).toBe(false);
      expect([...days].filter((d) => d > through).sort()).toEqual(
        [12, 17, 18, 19].map((d) => addDays(today, d)),
      );
    });

    it("cinemas publishing different distances, so later days are partly published", () => {
      const through = doc.cinemas.flatMap((c) =>
        c.published_through === undefined ? [] : [c.published_through],
      );
      expect(new Set(through).size).toBeGreaterThanOrEqual(5);
      expect(Math.min(...through.map((d) => Date.parse(d)))).toBe(Date.parse(addDays(today, 2)));
      expect(Math.max(...through.map((d) => Date.parse(d)))).toBe(Date.parse(addDays(today, 20)));
    });
  });

  describe("days", () => {
    it("21 days from today", () => {
      const sorted = all.map((s) => dayOf(s.starts_at)).sort();
      expect(sorted[0]).toBe(today);
      expect(sorted.at(-1)).toBe(addDays(today, 20));
    });

    it("a film starting after today (Starting soon)", () => {
      const starting = doc.films.filter(
        (f) => f.showings.length > 0 && f.showings.every((s) => dayOf(s.starts_at) > today),
      );
      expect(starting.map((f) => f.title)).toContain("The Cartographer");
    });

    it("a day with only dubbed and other-audio showings", () => {
      const quiet = all.filter((s) => dayOf(s.starts_at) === addDays(today, NO_ENGLISH_DAY));
      expect(quiet.length).toBeGreaterThan(0);
      expect(quiet.some((s) => s.version === "original" && s.audio === "en")).toBe(false);
      expect(quiet.some((s) => s.version === "dubbed")).toBe(true);
    });

    it("a genre with no showings on a day that has showings", () => {
      const horror = new Set(
        all.filter((s) => s.film.genres?.includes("Horror")).map((s) => dayOf(s.starts_at)),
      );
      const free = range(0, 13)
        .map((d) => addDays(today, d))
        .filter((d) => !horror.has(d));
      expect(horror.size).toBeGreaterThan(0);
      expect(free.length).toBeGreaterThan(0);
    });

    it("the after-midnight and time-of-day boundary showings", () => {
      const times = new Set(all.map((s) => madridWallClock(new Date(s.starts_at)).time));
      for (const time of ["00:30", "05:59", "16:59", "17:00", "20:59", "21:00"]) {
        expect(times).toContain(time);
      }
    });

    it("after-midnight showings on the previous cinema day", () => {
      for (const s of all) {
        const wall = madridWallClock(new Date(s.starts_at));
        if (wall.time < "06:00") expect(dayOf(s.starts_at) < wall.date).toBe(true);
      }
    });
  });

  describe("versions and audio", () => {
    it("original+en, original+other, original+unknown and dubbed+other", () => {
      const combos = new Set(all.map((s) => `${s.version}+${s.audio}`));
      for (const combo of ["original+en", "original+other", "original+unknown", "dubbed+other"]) {
        expect(combos).toContain(combo);
      }
    });

    it("an English original and the same film dubbed", () => {
      const english = all.filter((s) => s.version === "original" && s.audio === "en");
      const dubbed = all.filter((s) => s.version === "dubbed");
      expect(dubbed.some((d) => english.some((e) => e.film.id === d.film.id))).toBe(true);
    });

    it("showings with and without a booking link", () => {
      expect(new Set(all.map((s) => s.booking_url === undefined))).toEqual(new Set([true, false]));
    });
  });

  describe("films", () => {
    it("every optional field both missing from a film and present in another", () => {
      const optional = [
        "tmdb_id",
        "imdb_id",
        "year",
        "runtime_minutes",
        "genres",
        "rating",
        "popularity",
        "tagline",
        "directors",
        "cast",
        "synopsis",
        "poster_path",
        "trailer_youtube_key",
        "previous_ids",
      ] as const;
      for (const field of optional) {
        expect(
          doc.films.some((f) => f[field] === undefined),
          `${field} missing`,
        ).toBe(true);
        expect(
          doc.films.some((f) => f[field] !== undefined),
          `${field} present`,
        ).toBe(true);
      }
    });

    it("a film missing exactly one field for each of the 15, booking_url included", () => {
      const gaps = doc.films.filter((f) => /^(9100\d\d|gap-test-)/.test(f.id));
      expect(gaps).toHaveLength(15);
      const keys = new Set(gaps.flatMap((f) => Object.keys(f)));
      for (const f of gaps) {
        const missing = [...keys].filter((k) => !(k in f));
        expect(missing.length, f.title).toBeLessThanOrEqual(1);
      }
      expect(gaps.filter((f) => f.showings.every((s) => s.booking_url === undefined))).toHaveLength(
        1,
      );
    });

    it("an unmatched film with no poster, and a matched film with no poster", () => {
      const noPoster = doc.films.filter((f) => f.poster_path === undefined);
      expect(noPoster.some((f) => f.tmdb_id === undefined)).toBe(true);
      expect(noPoster.some((f) => f.tmdb_id !== undefined)).toBe(true);
    });

    it("a very long title, and a long title with a long unbroken word", () => {
      expect(doc.films.some((f) => f.title.length > 100)).toBe(true);
      expect(
        doc.films.some(
          (f) => f.title.length > 60 && f.title.split(/\s+/).some((w) => w.length > 40),
        ),
      ).toBe(true);
    });

    it("a film with a huge cast", () => {
      expect(Math.max(...doc.films.map((f) => f.cast?.length ?? 0))).toBeGreaterThanOrEqual(50);
    });

    it("a film with a previous id", () => {
      expect(doc.films.some((f) => f.previous_ids !== undefined)).toBe(true);
    });

    it("an ended film, with no showings", () => {
      expect(doc.films.some((f) => f.showings.length === 0)).toBe(true);
    });

    it("one film at 15 or more cinemas", () => {
      expect(Math.max(...doc.films.map((f) => cinemasOf(f.id).length))).toBeGreaterThanOrEqual(15);
    });
  });

  describe("Last chance, as data", () => {
    it("one showing left today, at a cinema publishing 2+ days past it", () => {
      expect(film("900013")?.showings).toHaveLength(1);
      expect(lastDay("900013")).toBe(today);
      expect(daysPublishedPast("900013")).toBeGreaterThanOrEqual(2);
    });

    it("several showings ending tomorrow, all at one cinema", () => {
      expect(film("900014")?.showings.length).toBeGreaterThan(2);
      expect(cinemasOf("900014")).toHaveLength(1);
      expect(lastDay("900014")).toBe(tomorrow);
      expect(daysPublishedPast("900014")).toBeGreaterThanOrEqual(2);
    });

    it("ending tomorrow at an english_only cinema published one day past it (lower bound)", () => {
      expect(lastDay("900015")).toBe(tomorrow);
      expect(cinema(cinemasOf("900015")[0])?.coverage).toBe("english_only");
      expect(daysPublishedPast("900015")).toBe(1);
    });

    it("exactly two days past: ending today, and ending tomorrow", () => {
      expect(lastDay("900016")).toBe(today);
      expect(daysPublishedPast("900016")).toBe(2);
      expect(lastDay("900018")).toBe(tomorrow);
      expect(daysPublishedPast("900018")).toBe(2);
    });

    it("ending tomorrow at a full cinema published one day past it", () => {
      expect(lastDay("900017")).toBe(tomorrow);
      expect(cinema(cinemasOf("900017")[0])?.coverage).toBe("full");
      expect(daysPublishedPast("900017")).toBe(1);
    });

    it("ending tomorrow with every cinema well past it", () => {
      expect(lastDay("900007")).toBe(tomorrow);
      expect(daysPublishedPast("900007")).toBeGreaterThanOrEqual(2);
    });
  });

  describe("time of day", () => {
    const remaining = (now: Date, day: string) =>
      buildFixture(now).films.flatMap((f) =>
        f.showings.filter(
          (s) => dayOf(s.starts_at) === day && Date.parse(s.starts_at) > now.getTime(),
        ),
      );

    it("LATE_NIGHT_NOW leaves nothing today and something tomorrow", () => {
      const day = cinemaDay(LATE_NIGHT_NOW);
      expect(madridWallClock(LATE_NIGHT_NOW).time).toBe("23:30");
      expect(remaining(LATE_NIGHT_NOW, day)).toHaveLength(0);
      expect(remaining(LATE_NIGHT_NOW, addDays(day, 1)).length).toBeGreaterThan(0);
    });

    it.each(["23:30", "23:59", "00:30", "01:00"])("late at night at %s Madrid", (time) => {
      const now = new Date(`2026-11-24T${time}:00+01:00`);
      const day = cinemaDay(now);
      expect(remaining(now, day)).toHaveLength(0);
      expect(remaining(now, addDays(day, 1)).length).toBeGreaterThan(0);
    });

    it.each(["09:00", "12:00", "18:00"])("by day at %s Madrid, today has showings left", (time) => {
      const now = new Date(`2026-11-23T${time}:00+01:00`);
      expect(remaining(now, cinemaDay(now)).length).toBeGreaterThan(0);
    });
  });

  describe("stale data", () => {
    it("a cinema past 36 h and one just under, both with showings", () => {
      const stale = doc.cinemas.filter((c) => hoursSinceChecked(c, NOW) > STALE_HOURS);
      const nearly = doc.cinemas.filter(
        (c) =>
          hoursSinceChecked(c, NOW) <= STALE_HOURS && hoursSinceChecked(c, NOW) > STALE_HOURS - 2,
      );
      expect(stale.map((c) => c.id)).toEqual(["zumzeig"]);
      expect(nearly.map((c) => c.id)).toEqual(["espai-texas"]);
      for (const c of [...stale, ...nearly]) {
        expect(all.some((s) => s.cinema_id === c.id)).toBe(true);
      }
    });

    it("all-stale: every cinema past 36 h, the films unchanged", () => {
      const stale = buildFixture(NOW, "all-stale");
      expect(stale.cinemas.every((c) => hoursSinceChecked(c, NOW) > STALE_HOURS)).toBe(true);
      expect(stale.films).toStrictEqual(doc.films);
    });
  });
});
