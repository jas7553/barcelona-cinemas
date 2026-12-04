/** Every word the Cinemas page says, in one place. */
import { LANG_LABELS } from "../home/copy.ts";
import type { Cinema } from "../../shared/listings.ts";
import type { Lang } from "../home/query.ts";

type Chain = Cinema["chain"];

/** On an `english_only` cinema's entry, under `?lang=all`. */
export const ENGLISH_ONLY = "English showings only";

/** The lead line: how many cinemas are showing films in `lang`. */
export function leadLine(count: number, lang: Lang): string {
  const cinemas = `${count} ${count === 1 ? "cinema" : "cinemas"} showing films`;
  return lang === "en" ? `${cinemas} ${LANG_LABELS.en}` : cinemas;
}

/** The map's name for assistive tech: every pin on it is in the list of names beside it. */
export function mapLabel(count: number): string {
  return `Map of Barcelona’s ${count} cinemas`;
}

export const JUMP_TO = "Jump to a cinema";

/** On an entry with no films listed. */
export function nothingListed(lang: Lang): string {
  return lang === "en"
    ? `Nothing ${LANG_LABELS.en} listed right now.`
    : "Nothing listed right now.";
}

export const DIRECTIONS = "Directions";
export const WEBSITE = "Website";

/** A chain's heading over its cinemas. */
export function chainHeading(chain: Chain): string {
  return chain === "Independent" ? "Independent cinemas" : chain;
}
