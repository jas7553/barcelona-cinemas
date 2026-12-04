/** Google Maps links to a cinema's place. */
import type { Cinema } from "../shared/listings.ts";

/** The cinema's Google Maps place page. */
export function mapsUrl(cinema: Pick<Cinema, "name" | "place_id">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cinema.name)}&query_place_id=${encodeURIComponent(cinema.place_id)}`;
}

/** Google Maps directions to the cinema's place. */
export function directionsUrl(cinema: Pick<Cinema, "name" | "place_id">): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(cinema.name)}&destination_place_id=${encodeURIComponent(cinema.place_id)}`;
}
