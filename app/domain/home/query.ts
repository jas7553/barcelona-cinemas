/** Home's filter choices and their addresses. */

export type Lang = "en" | "all";
export type Sort = "relevant" | "popular";
export type SeenChoice = "show" | "hide";

export interface HomeQuery {
  /** `en`: original version with English audio (the default); `all`: every showing. */
  lang: Lang;
  /** A cinema day (`YYYY-MM-DD`), or undefined for any date. */
  date: string | undefined;
  /** A genre as the film data names it, or undefined for all genres. */
  genre: string | undefined;
  sort: Sort;
  /** `hide` takes effect in the browser only: the server never hides a film as seen. */
  seen: SeenChoice;
}

export const DEFAULT_QUERY: Readonly<HomeQuery> = {
  lang: "en",
  date: undefined,
  genre: undefined,
  sort: "relevant",
  seen: "show",
};

/**
 * The query's address: `/`, then only the choices that aren't defaults, always in the order
 * `lang`, `date`, `genre`, `sort`, `seen` (`/?lang=all&date=2026-11-28&genre=Drama&sort=popular&seen=hide`).
 */
export function homeHref(query: HomeQuery): string {
  const params = (["lang", "date", "genre", "sort", "seen"] as const).flatMap((name) => {
    const value = query[name];
    return value === undefined || value === DEFAULT_QUERY[name]
      ? []
      : [`${name}=${encodeURIComponent(value)}`];
  });
  return params.length === 0 ? "/" : `/?${params.join("&")}`;
}
