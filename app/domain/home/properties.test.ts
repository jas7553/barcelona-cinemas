// "Correct or absent" invariants (docs/plan.md §7.2), over generated documents, times and queries.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isEnglish } from "../../shared/english.ts";
import type { Cinema, Film, Listings, Showing } from "../../shared/listings.ts";
import { addDays, cinemaDay, madridIso } from "../../shared/madrid.ts";
import { DEFAULT_QUERY, type HomeQuery } from "./query.ts";
import { sortCards } from "./sort.ts";
import { cinema } from "./test-doc.ts";
import { type Card, type HomeView, homeView } from "./view.ts";

const HOUR = 3_600_000;
const GENRES = ["Drama", "Comedy", "Horror"] as const;
const TIMES = ["00:30", "05:59", "06:00", "10:00", "15:15", "17:00", "20:59", "21:00", "23:30"];

/** From Monday 23 November 2026 00:00 Madrid, across three days; and across the clocks going back. */
const nowArb = fc.oneof(
  fc
    .integer({ min: 0, max: 3 * 24 * 60 })
    .map((m) => new Date(Date.parse("2026-11-23T00:00:00+01:00") + m * 60_000)),
  fc
    .integer({ min: 0, max: 2 * 24 * 60 })
    .map((m) => new Date(Date.parse("2026-10-24T00:00:00+02:00") + m * 60_000)),
);

interface World {
  now: Date;
  doc: Listings;
}

const worldArb: fc.Arbitrary<World> = nowArb.chain((now) => {
  const today = cinemaDay(now);
  const cinemaArb = (id: string) =>
    fc
      .record({
        coverage: fc.constantFrom("full" as const, "english_only" as const),
        hoursAgo: fc.constantFrom(-1, 0, 1, 35, 36, 50),
        through: fc.integer({ min: 0, max: 8 }),
      })
      .map(({ coverage, hoursAgo, through }): Cinema =>
        cinema(
          id,
          {
            coverage,
            checked_at: new Date(now.getTime() - hoursAgo * HOUR).toISOString(),
            published_through: addDays(today, through),
          },
          now,
        ),
      );
  const showingArb = fc
    .record({
      cinema_id: fc.constantFrom("c0", "c1", "c2", "c3"),
      day: fc.integer({ min: -1, max: 8 }),
      time: fc.constantFrom(...TIMES),
      version: fc.constantFrom("original" as const, "dubbed" as const),
      audio: fc.constantFrom("en" as const, "other" as const, "unknown" as const),
    })
    .map(({ cinema_id, day, time, version, audio }): Showing => {
      const on = addDays(today, day);
      return {
        cinema_id,
        starts_at: madridIso(time < "06:00" ? addDays(on, 1) : on, time),
        version,
        audio,
      };
    });
  const filmArb = fc
    .record({
      showings: fc.uniqueArray(showingArb, {
        maxLength: 10,
        selector: (s) => `${s.cinema_id} ${s.starts_at} ${s.version}`,
      }),
      genres: fc.option(fc.subarray([...GENRES], { minLength: 1 }), { nil: undefined }),
      rating: fc.option(
        fc.record({
          average: fc.double({ min: 0, max: 10, noNaN: true }),
          votes: fc.integer({ min: 1, max: 50_000 }),
        }),
        { nil: undefined },
      ),
      popularity: fc.option(fc.double({ min: 0, max: 500, noNaN: true }), { nil: undefined }),
      year: fc.option(fc.integer({ min: 1950, max: 2027 }), { nil: undefined }),
    })
    .map(({ showings, genres, rating, popularity, year }): Omit<Film, "id" | "title"> => ({
      showings,
      ...(genres === undefined ? {} : { genres }),
      ...(rating === undefined ? {} : { rating }),
      ...(popularity === undefined ? {} : { popularity }),
      ...(year === undefined ? {} : { year }),
    }));
  return fc
    .tuple(
      fc.tuple(cinemaArb("c0"), cinemaArb("c1"), cinemaArb("c2"), cinemaArb("c3")),
      fc.array(filmArb, { maxLength: 8 }),
    )
    .map(([cinemas, films]) => ({
      now,
      doc: {
        schema_version: 2,
        generated_at: now.toISOString(),
        cinemas,
        films: films.map((f, i): Film => ({ id: `f${i}`, title: `Film f${i}`, ...f })),
      } satisfies Listings,
    }));
});

const queryArb = (now: Date): fc.Arbitrary<HomeQuery> => {
  const today = cinemaDay(now);
  return fc.record({
    lang: fc.constantFrom("en" as const, "all" as const),
    date: fc.oneof(
      fc.constant(undefined),
      fc.integer({ min: -1, max: 9 }).map((d) => addDays(today, d)),
      fc.constant("not-a-day"),
    ),
    genre: fc.option(fc.constantFrom(...GENRES, "Western"), { nil: undefined }),
    sort: fc.constantFrom("relevant" as const, "popular" as const),
    seen: fc.constantFrom("show" as const, "hide" as const),
  });
};

const cases = worldArb.chain((world) => queryArb(world.now).map((query) => ({ ...world, query })));

const cards = (view: HomeView): Card[] => view.sections.flatMap((s) => s.cards);
const key = (s: Showing) => `${s.cinema_id} ${s.starts_at} ${s.version}`;
const dayOf = (s: Showing) => cinemaDay(new Date(s.starts_at));
const RUNS = { numRuns: 300 };

function cinemaOf(doc: Listings, id: string): Cinema | undefined {
  return doc.cinemas.find((c) => c.id === id);
}
function staleAt(c: Cinema | undefined, now: Date): boolean {
  return c?.checked_at === undefined || now.getTime() - Date.parse(c.checked_at) >= 36 * HOUR;
}

describe("no view ever lists", () => {
  it("a started showing, a stale cinema's, or (by default) one not in English; nor a card with none", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const view = homeView(doc, now, query);
        for (const c of cards(view)) {
          expect(c.showings.length).toBeGreaterThan(0);
          const own = new Set(doc.films.find((f) => f.id === c.film.id)?.showings.map(key));
          for (const s of c.showings) {
            expect(own.has(key(s))).toBe(true);
            expect(Date.parse(s.starts_at)).toBeGreaterThan(now.getTime());
            expect(staleAt(cinemaOf(doc, s.cinema_id), now)).toBe(false);
            if (view.query.lang === "en") expect(isEnglish(s)).toBe(true);
            if (view.query.date !== undefined) expect(dayOf(s)).toBe(view.query.date);
          }
          if (view.query.genre !== undefined) expect(c.film.genres).toContain(view.query.genre);
        }
      }),
      RUNS,
    );
  });

  it("a film twice, an empty section, or sections out of order; and the count adds up", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const view = homeView(doc, now, query);
        const ids = cards(view).map((c) => c.film.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(view.count).toBe(ids.length);
        const order = ["now-showing", "last-chance", "starting-soon"];
        const drawn = view.sections.map((s) => order.indexOf(s.id));
        expect(drawn).toEqual([...drawn].sort((a, b) => a - b));
        expect(drawn).not.toContain(-1);
        for (const s of view.sections) expect(s.cards.length).toBeGreaterThan(0);
        expect(view.empty === undefined).toBe(view.sections.length > 0);
        expect(view.lead === undefined).toBe(ids.length === 0);
      }),
      RUNS,
    );
  });
});

describe("Last chance", () => {
  it("is never granted unless every cinema showing it has published two days past its final showing", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const view = homeView(doc, now, query);
        const today = cinemaDay(now);
        for (const c of view.sections.find((s) => s.id === "last-chance")?.cards ?? []) {
          const left = (doc.films.find((f) => f.id === c.film.id)?.showings ?? []).filter(
            (s) =>
              Date.parse(s.starts_at) > now.getTime() &&
              !staleAt(cinemaOf(doc, s.cinema_id), now) &&
              (view.query.lang === "all" || isEnglish(s)),
          );
          const final = left.map(dayOf).sort().at(-1);
          expect(final).toBeDefined();
          expect([today, addDays(today, 1)]).toContain(final);
          for (const s of left) {
            const through = cinemaOf(doc, s.cinema_id)?.published_through;
            expect(through !== undefined && through >= addDays(final ?? today, 2)).toBe(true);
          }
        }
      }),
      RUNS,
    );
  });
});

describe("filters only ever remove, never add", () => {
  const relaxations: [string, (q: HomeQuery) => HomeQuery][] = [
    ["any language", (q) => ({ ...q, lang: "all" })],
    ["any date", (q) => ({ ...q, date: undefined })],
    ["all genres", (q) => ({ ...q, genre: undefined })],
  ];

  it.each(relaxations)("relaxing to %s keeps every film and showing", (_, relax) => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const narrow = homeView(doc, now, query);
        const wide = homeView(doc, now, relax(query));
        const wider = new Map(cards(wide).map((c) => [c.film.id, new Set(c.showings.map(key))]));
        for (const c of cards(narrow)) {
          const showings = wider.get(c.film.id);
          expect(showings).toBeDefined();
          for (const s of c.showings) expect(showings?.has(key(s))).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it("a film's section and note don't depend on the date or genre", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const narrow = homeView(doc, now, query);
        const wide = homeView(doc, now, { ...query, date: undefined, genre: undefined });
        const placed = (view: HomeView) =>
          new Map(
            view.sections.flatMap((s) =>
              s.cards.map((c) => [c.film.id, `${s.id} ${c.note ?? ""}`]),
            ),
          );
        const wider = placed(wide);
        for (const [id, place] of placed(narrow)) expect(wider.get(id)).toBe(place);
      }),
      RUNS,
    );
  });

  it("the seen choice changes nothing the server draws but the address", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const shown = homeView(doc, now, { ...query, seen: "show" });
        const hidden = homeView(doc, now, { ...query, seen: "hide" });
        expect(hidden.sections).toEqual(shown.sections);
        expect(hidden.lead).toEqual(shown.lead);
      }),
      RUNS,
    );
  });
});

describe("the fix", () => {
  it("changes one choice, and always shows something", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const view = homeView(doc, now, query);
        if (view.empty?.kind !== "nothing" || view.empty.fix === undefined) return;
        const { fix } = view.empty;
        const changed = (Object.keys(DEFAULT_QUERY) as (keyof HomeQuery)[]).filter(
          (k) => fix.query[k] !== view.query[k],
        );
        expect(changed.length).toBe(1);
        expect(["lang", "date", "genre"]).toContain(changed[0]);
        expect(homeView(doc, now, fix.query).count).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });
});

describe("sorting", () => {
  it("puts every section in the query's order, the same whatever order the films come in", () => {
    fc.assert(
      fc.property(cases, ({ doc, now, query }) => {
        const view = homeView(doc, now, query);
        const reversed = homeView({ ...doc, films: [...doc.films].reverse() }, now, query);
        expect(reversed.sections.map((s) => s.cards.map((c) => c.film.id))).toEqual(
          view.sections.map((s) => s.cards.map((c) => c.film.id)),
        );
        for (const s of view.sections) {
          expect(s.cards.map((c) => c.film.id)).toEqual(
            sortCards([...s.cards].reverse(), view.query.sort).map((c) => c.film.id),
          );
        }
      }),
      RUNS,
    );
  });
});

it("the defaults are what no query gives", () => {
  expect(DEFAULT_QUERY).toEqual({
    lang: "en",
    date: undefined,
    genre: undefined,
    sort: "relevant",
    seen: "show",
  });
});
