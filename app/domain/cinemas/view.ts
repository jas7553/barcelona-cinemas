/** The Cinemas page as data: the document, the time and the language in. */
import { CHAINS } from "../../shared/chains.ts";
import type { Cinema, Film, Listings } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";
import { allStale, listedShowings } from "../home/showings.ts";
import { sortCards } from "../home/sort.ts";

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
export function cinemasView(doc: Listings, now: Date, lang: Lang): CinemasView {
  const ranked = sortCards(
    doc.films.map((film) => ({ film, showings: listedShowings(film, doc.cinemas, now, { lang }) })),
    "relevant",
  );
  const entry = (cinema: Cinema): CinemaEntry => ({
    cinema,
    films: ranked
      .filter((card) => card.showings.some((s) => s.cinema_id === cinema.id))
      .map((card) => card.film),
    englishOnly: lang === "all" && cinema.coverage === "english_only",
  });
  const groups = CHAINS.flatMap((chain) => {
    const cinemas = doc.cinemas
      .filter((c) => c.chain === chain)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(entry);
    return cinemas.length === 0 ? [] : [{ chain, cinemas }];
  });
  return {
    count: groups.flatMap((g) => g.cinemas).filter((e) => e.films.length > 0).length,
    allStale: allStale(doc, now),
    groups,
  };
}

/** Google Maps directions to the cinema's place. */
export function directionsUrl(cinema: Pick<Cinema, "name" | "place_id">): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(cinema.name)}&destination_place_id=${encodeURIComponent(cinema.place_id)}`;
}
