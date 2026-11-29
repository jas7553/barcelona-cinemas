/** Home's three sections and the note on a Last chance or Starting soon card. */
import type { Cinema, Showing } from "../../shared/listings.ts";
import { addDays, cinemaDay, madridWallClock } from "../../shared/madrid.ts";
import { fromNote, oneShowingNote, showingsNote } from "./copy.ts";
import type { SectionId } from "./section-id.ts";
import { hasStarted, showingDay } from "./showings.ts";

export type { SectionId };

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
  const left = showings.filter((s) => !hasStarted(s, now));
  const days = left.map(showingDay).sort();
  const final = days.at(-1);
  if (final === undefined) return undefined;
  const today = cinemaDay(now);

  if (final === today || final === addDays(today, 1)) {
    const needed = addDays(final, 2);
    const published = new Map(cinemas.map((c) => [c.id, c.published_through]));
    const covered = left.every((s) => {
      const through = published.get(s.cinema_id);
      return through !== undefined && through >= needed;
    });
    if (covered) return "last-chance";
  }
  return showings.every((s) => showingDay(s) > today) ? "starting-soon" : "now-showing";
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
  const left = showings.filter((s) => !hasStarted(s, now));
  if (section === "starting-soon") {
    const first = left.map(showingDay).sort()[0];
    return first === undefined ? undefined : fromNote(first);
  }
  if (section === "now-showing") return undefined;

  const shortName = (id: string) => cinemas.find((c) => c.id === id)?.short_name;
  const [only, ...rest] = left;
  if (only === undefined) return undefined;
  if (rest.length > 0) {
    const ids = new Set(left.map((s) => s.cinema_id));
    const [id] = ids;
    return showingsNote(
      left.length,
      ids.size === 1 && id !== undefined ? shortName(id) : undefined,
    );
  }
  const name = shortName(only.cinema_id);
  const today = cinemaDay(now);
  const day = showingDay(only);
  const when = day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : undefined;
  if (name === undefined || when === undefined) return undefined;
  return oneShowingNote(when, madridWallClock(new Date(only.starts_at)).time, name);
}
