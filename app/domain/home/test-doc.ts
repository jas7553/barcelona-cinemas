/** Small hand-built documents for Home's tests. */
import type { Cinema, Film, Listings, Showing } from "../../shared/listings.ts";
import { addDays, cinemaDay, madridIso } from "../../shared/madrid.ts";

/** Friday 27 November 2026, midday in Madrid. */
export const NOW = new Date("2026-11-27T12:00:00+01:00");
export const TODAY = cinemaDay(NOW);

const HOUR = 3_600_000;

/** `days` after `today`, as a cinema day. */
export function day(days: number, today = TODAY): string {
  return addDays(today, days);
}

/** A fresh, fully covered cinema publishing 20 days past `today`. */
export function cinema(id: string, over: Partial<Cinema> = {}, now = NOW): Cinema {
  const name = id.charAt(0).toUpperCase() + id.slice(1);
  return {
    id,
    name: `Cinema ${name}`,
    short_name: name,
    chain: "Independent",
    code: `${name.charAt(0)}x`,
    neighborhood: "Gràcia",
    description: "Neighborhood cinema",
    lat: 41.4,
    lng: 2.15,
    place_id: `ChIJtest${id}`.padEnd(28, "0"),
    website_url: `https://${id}.example.com/`,
    coverage: "full",
    published_through: day(20, cinemaDay(now)),
    checked_at: new Date(now.getTime() - HOUR).toISOString(),
    ...over,
  };
}

/**
 * A showing on cinema day `on` at `time`: one before 06:00 is on the next calendar date. English by
 * default.
 */
export function showing(
  cinemaId: string,
  on: string,
  time: string,
  over: Partial<Showing> = {},
): Showing {
  const date = time < "06:00" ? addDays(on, 1) : on;
  return {
    cinema_id: cinemaId,
    starts_at: madridIso(date, time),
    version: "original",
    audio: "en",
    ...over,
  };
}

export function film(id: string, showings: Showing[], over: Partial<Film> = {}): Film {
  return { id, title: `Film ${id}`, showings, ...over };
}

export function listings(cinemas: Cinema[], films: Film[], now = NOW): Listings {
  return { schema_version: 2, generated_at: now.toISOString(), cinemas, films };
}

/** A dubbed showing. */
export const DUBBED = { version: "dubbed", audio: "other" } as const satisfies Partial<Showing>;
