import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_QUERY, type HomeQuery, homeHref } from "../domain/home/query.ts";
import { parseHomeQuery } from "./home-query.ts";

const parse = (query: string) => parseHomeQuery(new URLSearchParams(query));
const q = (over: Partial<HomeQuery>): HomeQuery => ({ ...DEFAULT_QUERY, ...over });

describe("parseHomeQuery", () => {
  it("is the defaults for an empty query", () => {
    expect(parse("")).toEqual(DEFAULT_QUERY);
  });

  it.each([
    ["lang=all", { lang: "all" }],
    ["lang=en", {}],
    ["date=2026-11-28", { date: "2026-11-28" }],
    ["genre=Drama", { genre: "Drama" }],
    ["genre=Science+Fiction", { genre: "Science Fiction" }],
    ["genre=Science%20Fiction", { genre: "Science Fiction" }],
    ["sort=popular", { sort: "popular" }],
    ["sort=relevant", {}],
    ["seen=hide", { seen: "hide" }],
    ["seen=show", {}],
    [
      "lang=all&date=2026-11-28&genre=Drama&sort=popular&seen=hide",
      {
        lang: "all",
        date: "2026-11-28",
        genre: "Drama",
        sort: "popular",
        seen: "hide",
      },
    ],
  ] as const)("reads %s", (query, over) => {
    expect(parse(query)).toEqual(q(over));
  });

  it.each([
    // The noscript form sends the default choices as empty values.
    "lang=&date=&genre=&sort=&seen=",
    "lang=fr",
    "lang=",
    "date=2026-02-30",
    "date=2026-13-01",
    "date=28-11-2026",
    "date=2026-11-28T00:00",
    "date=today",
    "genre=",
    "genre=%20%20",
    "sort=rating",
    "seen=yes",
    "page=2&utm_source=x",
  ])("falls back to the defaults for %s", (query) => {
    expect(parse(query)).toEqual(DEFAULT_QUERY);
  });

  it("reads back whatever homeHref writes", () => {
    const query = fc.record({
      lang: fc.constantFrom("en" as const, "all" as const),
      date: fc.option(
        fc
          .date({
            min: new Date("2026-01-01T00:00:00Z"),
            max: new Date("2030-12-31T00:00:00Z"),
            noInvalidDate: true,
          })
          .map((d) => d.toISOString().slice(0, 10)),
        { nil: undefined },
      ),
      genre: fc.option(
        fc.oneof(
          fc.constantFrom("Drama", "Science Fiction", "Action & Adventure", "Ciència-ficció"),
          fc.string({ minLength: 1 }).filter((s) => s.trim() === s && s !== ""),
        ),
        { nil: undefined },
      ),
      sort: fc.constantFrom("relevant" as const, "popular" as const),
      seen: fc.constantFrom("show" as const, "hide" as const),
    });
    fc.assert(
      fc.property(query, (query) => {
        const href = homeHref(query);
        expect(parse(href.slice(href.indexOf("?") + 1))).toEqual(
          href === "/" ? DEFAULT_QUERY : query,
        );
      }),
    );
  });
});
