/** Home's two orders: most relevant (the default) and most popular. */
import type { Film } from "../../shared/listings.ts";
import type { Sort } from "./query.ts";

export interface Rankable {
  film: Pick<Film, "id" | "title" | "rating" | "popularity">;
  /** The showings the card lists; their number breaks ties. */
  showings: readonly unknown[];
}

/** The rating's average, pulled toward `typical` the fewer votes it has. */
export function weightedRating(
  rating: { average: number; votes: number },
  typical: number,
): number {
  throw new Error("not implemented", { cause: [rating, typical] });
}

/**
 * A new array in `sort` order, the same whatever order `cards` come in.
 * - `relevant`: a blend of the weighted rating and popularity, ties broken by showing count.
 * - `popular`: popularity.
 */
export function sortCards<T extends Rankable>(cards: readonly T[], sort: Sort): T[] {
  throw new Error("not implemented", { cause: [cards, sort] });
}
