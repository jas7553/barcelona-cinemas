/** Which page a path is, or where it redirects: the site's URL table. */
import type { Film, Listings } from "../shared/listings.ts";

export type Route =
  | { kind: "home" }
  | { kind: "film"; film: Film }
  | { kind: "cinemas" }
  | { kind: "about" }
  | { kind: "privacy" }
  | { kind: "redirect"; status: 301 | 302; location: string }
  | { kind: "notFound" };

/** `doc` is undefined when no good document has loaded yet: the site then has no films. */
export function route(path: string, query: URLSearchParams, doc: Listings | undefined): Route {
  throw new Error("not implemented", { cause: { path, query, doc } });
}
