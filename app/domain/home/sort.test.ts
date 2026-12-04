import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Rankable, sortCards, weightedRating } from "./sort.ts";

type Card = Rankable & { film: { id: string; title: string } };

function card(id: string, over: Partial<Card["film"]> = {}, showings = 1): Card {
  return { film: { id, title: `Film ${id}`, ...over }, showings: Array.from({ length: showings }) };
}

const ids = (cards: readonly Card[]) => cards.map((c) => c.film.id);

const rating = fc.record({
  average: fc.double({ min: 0, max: 10, noNaN: true }),
  votes: fc.integer({ min: 1, max: 1_000_000 }),
});
const typical = fc.double({ min: 4, max: 8, noNaN: true });

describe("weightedRating: films with few votes are pulled toward the typical score", () => {
  it("lies between the film's average and the typical score", () => {
    fc.assert(
      fc.property(rating, typical, (r, t) => {
        const w = weightedRating(r, t);
        expect(w).toBeGreaterThanOrEqual(Math.min(r.average, t) - 1e-9);
        expect(w).toBeLessThanOrEqual(Math.max(r.average, t) + 1e-9);
      }),
    );
  });

  it("is pulled toward the typical score with a single vote", () => {
    fc.assert(
      fc.property(rating, typical, (r, t) => {
        fc.pre(Math.abs(r.average - t) > 0.01);
        const w = weightedRating({ ...r, votes: 1 }, t);
        expect(Math.abs(w - t)).toBeLessThan(Math.abs(r.average - t));
      }),
    );
  });

  it("moves toward the film's own average as votes grow", () => {
    fc.assert(
      fc.property(rating, typical, fc.integer({ min: 1, max: 100_000 }), (r, t, more) => {
        const fewer = weightedRating(r, t);
        const plenty = weightedRating({ ...r, votes: r.votes + more }, t);
        expect(Math.abs(plenty - r.average)).toBeLessThanOrEqual(
          Math.abs(fewer - r.average) + 1e-9,
        );
      }),
    );
  });

  it("is close to the average once votes are plentiful", () => {
    fc.assert(
      fc.property(rating, typical, (r, t) => {
        expect(weightedRating({ ...r, votes: 10_000_000 }, t)).toBeCloseTo(r.average, 1);
      }),
    );
  });
});

describe("sortCards, most relevant", () => {
  it("ranks a higher rating first at equal votes and popularity", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.double({ min: 0, max: 1000, noNaN: true }),
        (a, b, votes, popularity) => {
          fc.pre(Math.abs(a - b) > 0.01);
          const [hi, lo] = a > b ? [a, b] : [b, a];
          const cards = [
            card("lo", { rating: { average: lo, votes }, popularity }),
            card("hi", { rating: { average: hi, votes }, popularity }),
          ];
          expect(ids(sortCards(cards, "relevant"))).toEqual(["hi", "lo"]);
        },
      ),
    );
  });

  it("ranks the more popular first at equal ratings", () => {
    fc.assert(
      fc.property(
        rating,
        fc.double({ min: 0, max: 1000, noNaN: true }),
        fc.double({ min: 0, max: 1000, noNaN: true }),
        (r, a, b) => {
          fc.pre(Math.abs(a - b) > 0.01);
          const [hi, lo] = a > b ? [a, b] : [b, a];
          const cards = [
            card("lo", { rating: r, popularity: lo }),
            card("hi", { rating: r, popularity: hi }),
          ];
          expect(ids(sortCards(cards, "relevant"))).toEqual(["hi", "lo"]);
        },
      ),
    );
  });

  it("breaks a tie by showing count", () => {
    const same = { rating: { average: 7, votes: 300 }, popularity: 20 };
    const cards = [card("few", same, 2), card("many", same, 9), card("some", same, 5)];
    expect(ids(sortCards(cards, "relevant"))).toEqual(["many", "some", "few"]);
  });
});

describe("sortCards, most popular", () => {
  it("ranks by popularity alone", () => {
    const cards = [
      card("acclaimed", { rating: { average: 9.1, votes: 50_000 }, popularity: 5 }),
      card("big", { rating: { average: 5.2, votes: 900 }, popularity: 400 }),
      card("middling", { rating: { average: 7, votes: 300 }, popularity: 40 }),
    ];
    expect(ids(sortCards(cards, "popular"))).toEqual(["big", "middling", "acclaimed"]);
  });
});

describe("sortCards is total and stable", () => {
  const anyCard = fc.record({
    id: fc.stringMatching(/^[a-z0-9]{1,6}$/),
    title: fc.constantFrom("A", "B", "The Same Title"),
    rating: fc.option(
      fc.record({
        average: fc.constantFrom(0, 5, 6.5, 7, 10),
        votes: fc.constantFrom(1, 10, 300, 98_000),
      }),
      { nil: undefined },
    ),
    popularity: fc.option(fc.constantFrom(0, 3.1, 20, 412.8), { nil: undefined }),
    showings: fc.integer({ min: 1, max: 4 }),
  });
  const cards = fc.uniqueArray(anyCard, { selector: (c) => c.id, maxLength: 12 }).map((list) =>
    list.map(({ id, title, rating, popularity, showings }) =>
      card(
        id,
        {
          title,
          ...(rating === undefined ? {} : { rating }),
          ...(popularity === undefined ? {} : { popularity }),
        },
        showings,
      ),
    ),
  );
  const sort = fc.constantFrom("relevant" as const, "popular" as const);

  it("gives one order whatever order the cards come in, missing ratings and popularity included", () => {
    fc.assert(
      fc.property(cards, sort, fc.infiniteStream(fc.nat()), (list, s, picks) => {
        const rest = [...list];
        const shuffled: Card[] = [];
        const it = picks[Symbol.iterator]();
        while (rest.length > 0) {
          const [picked] = rest.splice((it.next().value ?? 0) % rest.length, 1);
          if (picked) shuffled.push(picked);
        }
        expect(ids(sortCards(shuffled, s))).toEqual(ids(sortCards(list, s)));
      }),
    );
  });

  it("keeps every card once, sorts what it is given into a new array, and is idempotent", () => {
    fc.assert(
      fc.property(cards, sort, (list, s) => {
        const before = ids(list);
        const sorted = sortCards(list, s);
        expect(ids(list)).toEqual(before);
        expect([...ids(sorted)].sort()).toEqual([...before].sort());
        expect(ids(sortCards(sorted, s))).toEqual(ids(sorted));
      }),
    );
  });
});
