/** Home's two orders: most relevant (the default) and most popular. */
import type { Film } from "../../shared/listings.ts";
import type { Sort } from "./query.ts";

export interface Rankable {
  film: Pick<Film, "id" | "title" | "rating" | "popularity">;
  /** The showings the card lists; their number breaks ties. */
  showings: readonly unknown[];
}

/** The score a film's rating is pulled toward, and what a film with no rating is given. */
export const TYPICAL_RATING = 7;
/** The votes at which a film's own average and the typical score count equally. */
const PRIOR_VOTES = 300;
/**
 * Points of rating one tenfold step in popularity is worth. Tuned with `npm run ranking`: more lets
 * a poorly rated big release pass well-rated ones, less lets a re-released classic pass the big
 * release of the week.
 */
const POPULARITY_WEIGHT = 1;

/** The rating's average, pulled toward `typical` the fewer votes it has. */
export function weightedRating(
  rating: { average: number; votes: number },
  typical: number,
): number {
  return (rating.votes * rating.average + PRIOR_VOTES * typical) / (rating.votes + PRIOR_VOTES);
}

/** Most relevant's score: the weighted rating plus popularity's order of magnitude. */
export function relevance(film: Pick<Film, "rating" | "popularity">): number {
  const rating =
    film.rating === undefined ? TYPICAL_RATING : weightedRating(film.rating, TYPICAL_RATING);
  return rating + POPULARITY_WEIGHT * Math.log10(1 + (film.popularity ?? 0));
}

/**
 * A new array in `sort` order, the same whatever order `cards` come in.
 * - `relevant`: a blend of the weighted rating and popularity, ties broken by showing count.
 * - `popular`: popularity.
 */
export function sortCards<T extends Rankable>(cards: readonly T[], sort: Sort): T[] {
  const key = sort === "relevant" ? relevance : (film: Rankable["film"]) => film.popularity ?? 0;
  const keyed = cards.map((card) => ({ card, key: key(card.film) }));
  keyed.sort(
    (a, b) =>
      b.key - a.key ||
      b.card.showings.length - a.card.showings.length ||
      compare(a.card.film.title, b.card.film.title) ||
      compare(a.card.film.id, b.card.film.id),
  );
  return keyed.map(({ card }) => card);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
