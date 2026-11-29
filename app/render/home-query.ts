import type { HomeQuery } from "../domain/home/query.ts";

/**
 * Home's query string: `lang=all`, `date=<YYYY-MM-DD calendar day>`, `genre=<non-blank text>`,
 * `sort=popular`, `seen=hide`; anything missing, unknown or malformed is the default. Whether a
 * date or genre is on offer is the view's call.
 */
export function parseHomeQuery(params: URLSearchParams): HomeQuery {
  throw new Error("not implemented", { cause: params });
}
