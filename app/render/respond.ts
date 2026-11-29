/** The renderer's core: a request, the time and the document in, a response out. */
import type { Listings } from "../shared/listings.ts";
import assets from "./assets.json" with { type: "json" };
import {
  aboutPage,
  cinemasPage,
  filmPage,
  homePage,
  notFoundPage,
  type PageContext,
  privacyPage,
} from "./pages.tsx";
import { type Route, route } from "./router.ts";

export interface RenderRequest {
  method: string;
  path: string;
  /** Without the leading `?`. */
  rawQuery: string;
}

export interface RenderResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Pages aren't cached anywhere, but `no-cache` (unlike `no-store`) leaves Back to the bfcache. */
const NOT_CACHED = "no-cache";
const HTML = "text/html; charset=utf-8";

export function respond(
  request: RenderRequest,
  now: Date,
  doc: Listings | undefined,
): RenderResponse {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return {
      status: 405,
      headers: {
        allow: "GET, HEAD",
        "content-type": "text/plain; charset=utf-8",
        "cache-control": NOT_CACHED,
      },
      body: "Method not allowed\n",
    };
  }
  const query = new URLSearchParams(request.rawQuery);
  const response = responseFor(route(request.path, query, doc), { now, query, doc });
  return request.method === "HEAD" ? { ...response, body: "" } : response;
}

function responseFor(target: Route, context: PageContext): RenderResponse {
  switch (target.kind) {
    case "redirect":
      return {
        status: target.status,
        headers: {
          location: target.location,
          // A 302 (an unknown film) may point elsewhere once the film is listed.
          "cache-control": target.status === 301 ? "max-age=3600" : NOT_CACHED,
        },
        body: "",
      };
    case "notFound":
      return page(404, notFoundPage(assets));
    case "home":
      return page(200, homePage(context, assets));
    case "film":
      return page(200, filmPage(target.film, assets));
    case "cinemas":
      return page(200, cinemasPage(context, assets));
    case "about":
      return page(200, aboutPage(assets));
    case "privacy":
      return page(200, privacyPage(assets));
  }
}

function page(status: number, body: string): RenderResponse {
  return { status, headers: { "content-type": HTML, "cache-control": NOT_CACHED }, body };
}
