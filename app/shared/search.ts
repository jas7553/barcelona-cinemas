/**
 * Home's search: text folded so that case, accents and punctuation don't matter, and a query that
 * matches when each of its words starts a word of the text. The renderer folds each card's text
 * and the client folds the query, with the same function.
 */

/** "Almodóvar's Mother!" → "almodovar s mother". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether every word of `query` starts a word of `text`, both folded; an empty query matches. */
export function matches(text: string, query: string): boolean {
  if (query === "") return true;
  const words = text.split(" ");
  return query.split(" ").every((part) => words.some((word) => word.startsWith(part)));
}
