/** The film page's showtimes as data: the film, its cinemas, the time and the language in. */
import { CHAINS } from "../../shared/chains.ts";
import type { Cinema, Film } from "../../shared/listings.ts";
import { madridWallClock } from "../../shared/madrid.ts";
import type { Lang } from "../home/query.ts";
import { listedShowings, showingDay } from "../home/showings.ts";

/** Afternoon before 17:00; Evening 17:00–20:59; Late 21:00 and after, then 00:00–05:59. */
export type Column = "afternoon" | "evening" | "late";
const COLUMNS: readonly Column[] = ["afternoon", "evening", "late"];

function columnOf(time: string): Column {
  if (time < "06:00" || time >= "21:00") return "late";
  return time < "17:00" ? "afternoon" : "evening";
}

interface FilmShowing {
  cinema: Cinema;
  startsAt: string;
  /** Madrid wall clock, `HH:MM`. */
  time: string;
  /** It starts 00:00–05:59, on the calendar date after its cinema day. */
  afterMidnight: boolean;
  /** Its booking page, else the cinema's site. */
  href: string;
  /** `href` is the showing's booking page. */
  booking: boolean;
  dubbed: boolean;
}

interface FilmDay {
  /** A cinema day, `YYYY-MM-DD`. */
  day: string;
  /** The day is after the `published_through` of some cinema with full coverage. */
  partlyPublished: boolean;
  /** In start order: a Late column's after-midnight showings come last. */
  columns: Record<Column, FilmShowing[]>;
}

interface ChainGroup {
  chain: Cinema["chain"];
  /** By short name. */
  cinemas: Cinema[];
}

export interface FilmView {
  /** The document has no showings of the film at all. */
  ended: boolean;
  /** The days with a showing listed, in order. */
  days: FilmDay[];
  /** The columns with a showing on some day, in the order afternoon, evening, late. */
  columns: Column[];
  /** Showings `lang` alone hides: from cinemas that aren't stale, not started. 0 for `all`. */
  hiddenByLanguage: number;
  /** The cinemas of `days`' showings, by chain in the schema's order, then by name. */
  showingAt: ChainGroup[];
}

/**
 * The film's showings to list at `now`: none from a stale or unknown cinema, none started, only
 * those in `lang`; each under its cinema day and time-of-day column.
 */
export function filmView(film: Film, cinemas: readonly Cinema[], now: Date, lang: Lang): FilmView {
  const listed = listedShowings(film, cinemas, now, { lang });
  const days = new Map<string, FilmDay>();
  const shown = new Set<Cinema>();
  for (const s of listed) {
    const cinema = cinemas.find((c) => c.id === s.cinema_id);
    if (cinema === undefined) continue;
    const day = showingDay(s);
    const { time } = madridWallClock(new Date(s.starts_at));
    const row = days.get(day) ?? {
      day,
      partlyPublished: cinemas.some(
        (c) =>
          c.coverage === "full" && c.published_through !== undefined && day > c.published_through,
      ),
      columns: { afternoon: [], evening: [], late: [] },
    };
    days.set(day, row);
    row.columns[columnOf(time)].push({
      cinema,
      startsAt: s.starts_at,
      time,
      afterMidnight: time < "06:00",
      href: s.booking_url ?? cinema.website_url,
      booking: s.booking_url !== undefined,
      dubbed: s.version === "dubbed",
    });
    shown.add(cinema);
  }
  const rows = [...days.values()];
  return {
    ended: film.showings.length === 0,
    days: rows,
    columns: COLUMNS.filter((c) => rows.some((row) => row.columns[c].length > 0)),
    hiddenByLanguage:
      lang === "all"
        ? 0
        : listedShowings(film, cinemas, now, { lang: "all" }).length - listed.length,
    showingAt: CHAINS.flatMap((chain) => {
      const inChain = [...shown]
        .filter((c) => c.chain === chain)
        .sort((a, b) => a.short_name.localeCompare(b.short_name));
      return inChain.length === 0 ? [] : [{ chain, cinemas: inChain }];
    }),
  };
}

/** The cinema's Google Maps place page. */
export function mapsUrl(cinema: Pick<Cinema, "name" | "place_id">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cinema.name)}&query_place_id=${encodeURIComponent(cinema.place_id)}`;
}
