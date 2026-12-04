import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Film } from "../shared/listings.ts";
import { filmId } from "./film-id.ts";

/** A listed title: trimmed and non-empty, in any script. */
const listedTitle = fc
  .string({ unit: "grapheme", minLength: 1 })
  .map((s) => s.trim())
  .filter((s) => s !== "");

const isFilmId = (id: string): boolean => Film.shape.id.safeParse(id).success;

describe("filmId", () => {
  it("is the TMDb id when the film is matched", () => {
    expect(filmId({ title: "Dune", tmdb_id: 438631 })).toBe("438631");
  });

  it.each([
    ["The Cat in the Hat", "the-cat-in-the-hat"],
    ["Mirall trencat", "mirall-trencat"],
    ["Dune: Part Three", "dune-part-three"],
    ["  Spaced  Out!  ", "spaced-out"],
  ])("slugs the title of an unmatched film: %j", (title, slug) => {
    expect(filmId({ title })).toBe(slug);
  });

  it.each([
    ["an all-digit title", "1917"],
    ["a non-Latin title", "東京物語"],
    ["a Cyrillic title", "Левиафан"],
    ["an accented title", "Àlies Maldà"],
    ["an all-punctuation title", "?!"],
  ])("gives %s a slug with a letter, the same every time", (_, title) => {
    const id = filmId({ title });
    expect(isFilmId(id)).toBe(true);
    expect(id).not.toMatch(/^\d+$/);
    expect(filmId({ title })).toBe(id);
  });

  it("gives any unmatched title a valid, deterministic id that can't pass for a TMDb id", () => {
    fc.assert(
      fc.property(listedTitle, (title) => {
        const id = filmId({ title });
        expect(isFilmId(id)).toBe(true);
        expect(id).not.toMatch(/^\d+$/);
        expect(filmId({ title })).toBe(id);
      }),
    );
  });
});
