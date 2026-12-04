/**
 * Settles the showings whose source named only the language heard (`spoken`, or `spoken_either`):
 * Verdi's "CASTELLÀ" is a Spanish film in Spanish or a dub, and only the film's TMDb language tells
 * which.
 */
import type { Logger } from "./log.ts";
import type { EnrichedFilm } from "./tmdb.ts";
import type { ScrapedShowing } from "./types.ts";

/**
 * `films` with each `spoken` showing's version set: the original when it is the film's language on
 * TMDb, dubbed when it isn't. A `spoken_either` showing is dubbed when the film's language isn't
 * among them, and dropped when it is. An unmatched film's, or one TMDb gives no language for, are
 * dropped, as is a film left with no showings. Other showings pass through.
 */
export function resolveVersions<F extends EnrichedFilm>(films: readonly F[], log: Logger): F[] {
  let original = 0;
  let dubbed = 0;
  const unresolved = new Map<string, number>();
  const resolved = films.flatMap((film) => {
    const language = film.tmdb_id === undefined ? undefined : film.original_lang;
    const showings = film.showings.flatMap((showing): ScrapedShowing[] => {
      const { spoken, spoken_either, ...rest } = showing;
      if (spoken === undefined && spoken_either === undefined) return [showing];
      if (language === undefined || spoken_either?.includes(language) === true) {
        unresolved.set(film.title, (unresolved.get(film.title) ?? 0) + 1);
        return [];
      }
      const version = spoken === language ? "original" : "dubbed";
      if (version === "original") original += 1;
      else dubbed += 1;
      return [{ ...rest, ...(spoken !== undefined && { spoken }), version }];
    });
    return showings.length > 0 ? [{ ...film, showings }] : [];
  });
  log.info("versions_resolved", {
    original_count: original,
    dubbed_count: dubbed,
    dropped_count: [...unresolved.values()].reduce((sum, n) => sum + n, 0),
    dropped_titles: [...unresolved.keys()].sort(),
  });
  return resolved;
}
