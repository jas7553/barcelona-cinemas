// "Correct or absent" (docs/plan.md §7.2): the film view never lists a started showing, one from a
// stale cinema, or one not in English by default.
import fc from "fast-check";
import { expect, it } from "vitest";
import { isEnglish } from "../../shared/english.ts";
import type { Cinema, Showing } from "../../shared/listings.ts";
import { addDays, cinemaDay, madridIso } from "../../shared/madrid.ts";
import { isStale } from "../home/showings.ts";
import { cinema, film } from "../home/test-doc.ts";
import { filmView } from "./view.ts";

const HOUR = 3_600_000;
const TIMES = ["00:30", "05:59", "06:00", "12:00", "16:59", "17:00", "20:59", "21:00", "23:30"];
const IDS = ["c0", "c1", "c2"] as const;

/** From Monday 23 November 2026 00:00 Madrid, across three days. */
const nowArb = fc
  .integer({ min: 0, max: 3 * 24 * 60 })
  .map((m) => new Date(Date.parse("2026-11-23T00:00:00+01:00") + m * 60_000));

const worldArb = nowArb.chain((now) => {
  const today = cinemaDay(now);
  const cinemasArb = fc.tuple(
    ...IDS.map((id) =>
      fc
        .constantFrom(0, 35, 36, 50)
        .map((hoursAgo): Cinema =>
          cinema(id, { checked_at: new Date(now.getTime() - hoursAgo * HOUR).toISOString() }, now),
        ),
    ),
  );
  const showingArb = fc
    .record({
      cinema_id: fc.constantFrom(...IDS, "gone"),
      day: fc.integer({ min: -1, max: 4 }),
      time: fc.constantFrom(...TIMES),
      version: fc.constantFrom("original" as const, "dubbed" as const),
      audio: fc.constantFrom("en" as const, "other" as const, "unknown" as const),
    })
    .map(({ cinema_id, day, time, version, audio }): Showing => {
      const on = addDays(today, day);
      const date = time < "06:00" ? addDays(on, 1) : on;
      return { cinema_id, starts_at: madridIso(date, time), version, audio };
    });
  const showingsArb = fc.uniqueArray(showingArb, {
    maxLength: 12,
    selector: (s) => `${s.cinema_id} ${s.starts_at} ${s.version}`,
  });
  return fc.record({ now: fc.constant(now), cinemas: cinemasArb, showings: showingsArb });
});

it("lists no started showing, none from a stale or unknown cinema, and only English by default", () => {
  fc.assert(
    fc.property(worldArb, ({ now, cinemas, showings }) => {
      const view = filmView(film("f", showings), cinemas, now, "en");
      const listed = view.days.flatMap((d) => Object.values(d.columns).flat());
      for (const s of listed) {
        const known = cinemas.find((c) => c.id === s.cinema.id);
        expect(known && !isStale(known, now)).toBe(true);
        expect(Date.parse(s.startsAt)).toBeGreaterThan(now.getTime());
        const english = showings.some(
          (o) => o.cinema_id === s.cinema.id && o.starts_at === s.startsAt && isEnglish(o),
        );
        expect(english).toBe(true);
      }
    }),
    { numRuns: 300 },
  );
});
