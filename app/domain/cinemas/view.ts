/** The Cinemas page as data: the document, the time and the language in. */
import type { Cinema, Film, Listings } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";

interface CinemaEntry {
  cinema: Cinema;
  /** The films with a showing listed here, in Home's relevance order; empty when there are none. */
  films: Film[];
  /** "English showings only": an `english_only` cinema, under `all`. */
  englishOnly: boolean;
}

interface ChainGroup {
  chain: Cinema["chain"];
  /** By name. */
  cinemas: CinemaEntry[];
}

export interface CinemasView {
  /** The cinemas with at least one film listed. */
  count: number;
  /** Every cinema that lists anything is stale. */
  allStale: boolean;
  /** Every cinema in the document, by chain in the schema's order; a chain with none isn't drawn. */
  groups: ChainGroup[];
}

/**
 * Every cinema, each with the films that have a showing listed there at `now`: none from a stale
 * cinema, none started, only those in `lang`.
 */
export const cinemasView: (doc: Listings, now: Date, lang: Lang) => CinemasView = () => {
  throw new Error("not implemented");
};

/** Google Maps directions to the cinema's place. */
export const directionsUrl: (cinema: Pick<Cinema, "name" | "place_id">) => string = () => {
  throw new Error("not implemented");
};
