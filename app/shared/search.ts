/**
 * Home's search: text folded so that case, accents and punctuation don't matter, and a query that
 * matches when each of its words starts a word of the text. The renderer indexes each card's text
 * with `searchText`, which adds each word joined across apostrophes and hyphens; the client folds
 * the query with `fold`.
 */

/** Letters that have no accent to drop, as someone typing without them would write them. */
const PLAIN: Readonly<Record<string, string>> = {
  ł: "l",
  ø: "o",
  đ: "d",
  ð: "d",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ı: "i",
};

/** "Almodóvar's Mother!" → "almodovar s mother"; "Søren Łukasz" → "soren lukasz". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[łøđðßæœı]/gu, (letter) => PLAIN[letter] ?? letter)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A card's text to search: its folded words, then any new ones with apostrophes, middle dots and
 * hyphens dropped first, so "spiderman" finds "Spider-Man" as "man" does. "Ocean's" → "ocean s
 * oceans".
 */
export function searchText(text: string): string {
  const words = [...fold(text).split(" "), ...fold(text.replace(/['’ʼ·‐‑-]/gu, "")).split(" ")];
  return [...new Set(words)].join(" ");
}

/** Whether every word of `query` starts a word of `text`, both folded; an empty query matches. */
export function matches(text: string, query: string): boolean {
  if (query === "") return true;
  const words = text.split(" ");
  return query.split(" ").every((part) => words.some((word) => word.startsWith(part)));
}
