/** Which page a path is, or where it redirects: the site's URL table. */
import type { Film, Listings } from "../shared/listings.ts";
import { isCalendarDay } from "../shared/madrid.ts";

export type Route =
  | { kind: "home" }
  | { kind: "film"; film: Film }
  | { kind: "cinemas" }
  | { kind: "about" }
  | { kind: "privacy" }
  | { kind: "redirect"; status: 301 | 302; location: string }
  | { kind: "notFound" }
  /** A film address, while there is no document to look its film up in. */
  | { kind: "unavailable" };

const PAGES = ["cinemas", "about", "privacy"] as const;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOT_FOUND = { kind: "notFound" } as const;

/** `doc` is undefined when no good document has loaded yet. */
export function route(path: string, query: URLSearchParams, doc: Listings | undefined): Route {
  if (path === "/") return { kind: "home" };
  if (!path.startsWith("/")) return NOT_FOUND;
  const slash = path.endsWith("/");
  const segments = path.slice(1, slash ? -1 : undefined).split("/");
  const [first = "", id, date, ...rest] = segments;
  const search = query.size > 0 ? `?${query.toString()}` : "";

  const kind = PAGES.find((page) => page === first);
  if (kind && segments.length === 1) {
    return slash ? { kind } : redirect(301, `/${kind}/${search}`);
  }

  if (id === undefined || rest.length > 0 || (date !== undefined && !isCalendarDay(date))) {
    return NOT_FOUND;
  }

  if (first === "film") {
    if (doc === undefined) return { kind: "unavailable" };
    const film = doc.films.find((f) => f.id === id);
    if (film && slash && date === undefined) return { kind: "film", film };
    const current = film ?? doc.films.find((f) => f.previous_ids?.includes(id));
    return current ? redirect(301, `/film/${current.id}/${search}`) : redirect(302, `/${search}`);
  }

  if (first === "day" && date === undefined && isCalendarDay(id)) {
    const params = new URLSearchParams(query);
    params.set("date", id);
    return redirect(301, `/?${params.toString()}`);
  }

  if (first === "cinema" && SLUG.test(id)) {
    return redirect(301, `/cinemas/${search}#${id}`);
  }

  return NOT_FOUND;
}

function redirect(status: 301 | 302, location: string): Route {
  return { kind: "redirect", status, location };
}
