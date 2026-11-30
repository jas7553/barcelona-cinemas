import { z } from "zod";
import { DEFAULT_QUERY, type HomeQuery } from "../domain/home/query.ts";
import { isCalendarDay } from "../shared/madrid.ts";

const Lang = z.enum(["en", "all"]).catch(DEFAULT_QUERY.lang);
const Day = z.string().refine(isCalendarDay).optional().catch(undefined);
const Genre = z
  .string()
  .refine((value) => value.trim() !== "")
  .optional()
  .catch(undefined);
const Sort = z.enum(["relevant", "popular"]).catch(DEFAULT_QUERY.sort);
const Seen = z.enum(["show", "hide"]).catch(DEFAULT_QUERY.seen);

/**
 * Home's query string: `lang=all`, `date=<YYYY-MM-DD calendar day>`, `genre=<non-blank text>`,
 * `sort=popular`, `seen=hide`; anything missing, unknown or malformed is the default. Whether a
 * date or genre is on offer is the view's call.
 */
export function parseHomeQuery(params: URLSearchParams): HomeQuery {
  const get = (name: keyof HomeQuery) => params.get(name) ?? undefined;
  return {
    lang: Lang.parse(get("lang")),
    date: Day.parse(get("date")),
    genre: Genre.parse(get("genre")),
    sort: Sort.parse(get("sort")),
    seen: Seen.parse(get("seen")),
  };
}
