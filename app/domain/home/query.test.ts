import { describe, expect, it } from "vitest";
import { DEFAULT_QUERY, type HomeQuery, homeHref } from "./query.ts";

const q = (over: Partial<HomeQuery>): HomeQuery => ({ ...DEFAULT_QUERY, ...over });

/** The query's parameters as a form would read them back (`+` and `%20` are both a space). */
function params(href: string): [string, string][] {
  const query = href.split("?")[1] ?? "";
  return query
    .split("&")
    .filter((pair) => pair !== "")
    .map((pair) => {
      const [name = "", value = ""] = pair.split("=");
      const decode = (s: string) => decodeURIComponent(s.replaceAll("+", " "));
      return [decode(name), decode(value)];
    });
}

describe("homeHref", () => {
  it("is / for the defaults", () => {
    expect(homeHref(DEFAULT_QUERY)).toBe("/");
  });

  it.each([
    [{ lang: "all" }, "/?lang=all"],
    [{ date: "2026-11-28" }, "/?date=2026-11-28"],
    [{ genre: "Drama" }, "/?genre=Drama"],
    [{ sort: "popular" }, "/?sort=popular"],
    [{ seen: "hide" }, "/?seen=hide"],
  ] as const)("carries only what isn't a default: %o", (over, href) => {
    expect(homeHref(q(over))).toBe(href);
  });

  it("orders the parameters lang, date, genre, sort, seen", () => {
    expect(
      homeHref({ seen: "hide", sort: "popular", genre: "Drama", date: "2026-11-28", lang: "all" }),
    ).toBe("/?lang=all&date=2026-11-28&genre=Drama&sort=popular&seen=hide");
    expect(homeHref(q({ seen: "hide", date: "2026-11-28" }))).toBe("/?date=2026-11-28&seen=hide");
  });

  it("encodes a genre so it reads back whole", () => {
    for (const genre of ["Science Fiction", "TV Movie", "Action & Adventure", "Ciència-ficció"]) {
      const href = homeHref(q({ genre, sort: "popular" }));
      expect(href).toMatch(/^\/\?genre=[^&#\s]+&sort=popular$/);
      expect(params(href)).toEqual([
        ["genre", genre],
        ["sort", "popular"],
      ]);
    }
  });
});
