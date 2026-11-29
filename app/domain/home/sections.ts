/** Home's three sections and the note on a Last chance or Starting soon card. */
import type { Cinema, Showing } from "../../shared/listings.ts";

export type SectionId = "now-showing" | "last-chance" | "starting-soon";

/** The order Home draws them in. */
export const SECTION_ORDER: readonly SectionId[] = ["now-showing", "last-chance", "starting-soon"];

/**
 * Which section a film goes in, from its showings with stale cinemas and other languages already
 * removed; started showings may still be among them. Undefined when none is left to start.
 *
 * - Last chance: its last showing still to start is today or tomorrow, and every cinema with one
 *   still to start has published at least two days past that day. A cinema with no
 *   `published_through`, or one that is a lower bound, can only withhold it.
 * - Starting soon: nothing today, started or not; its first showing is after today.
 * - A film that is both is Last chance; everything else is Now showing.
 */
export function sectionOf(
  showings: readonly Showing[],
  cinemas: readonly Cinema[],
  now: Date,
): SectionId | undefined {
  throw new Error("not implemented", { cause: [showings, cinemas, now] });
}

/**
 * The card's note, from the same showings as `sectionOf`, counting only those still to start:
 * Last chance "Today 15:15 at Phenomena", "3 showings, all at Maldà" or "3 showings"; Starting
 * soon "From Fri 20". Undefined for Now showing.
 */
export function cardNote(
  section: SectionId,
  showings: readonly Showing[],
  cinemas: readonly Cinema[],
  now: Date,
): string | undefined {
  throw new Error("not implemented", { cause: [section, showings, cinemas, now] });
}
