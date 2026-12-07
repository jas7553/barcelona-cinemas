/** A film's poster, seen toggle, facts and links, as Home's cards and the film page both show them. */
import type { ComponentChild } from "preact";
import type { Film } from "../shared/listings.ts";
import { SEEN_TIPS } from "../shared/seen.ts";
import { ExternalIcon, LineIcon, Octagon } from "./icons.tsx";

/** Up to w500: slightly under a 3× phone's widest poster, at a fraction of w780's bytes. */
const POSTER_WIDTHS = [185, 342, 500] as const;

const nameList = new Intl.ListFormat("en", { type: "conjunction" });

/** A film's ids, as the pre-paint script matches them against the films marked seen. */
export const seenIds = (film: Film) => [film.id, ...(film.previous_ids ?? [])].join(",");

interface PosterProps {
  film: Film;
  /** The `sizes` of the column it fills. */
  sizes: string;
  /** Smaller widths, where the column is narrow. */
  widths?: readonly number[];
  /** "lazy" loads it as it nears the screen; "high" is the page's LCP. */
  load?: PosterLoad;
}

export type PosterLoad = "lazy" | "high" | undefined;

export function Poster({ film, sizes, widths = POSTER_WIDTHS, load }: PosterProps) {
  if (film.poster_path === undefined) {
    // The title is drawn where the poster would be, so the layout holds; a heading names it.
    return (
      <div class="poster-none" aria-hidden="true" data-film-text="">
        {film.title}
      </div>
    );
  }
  const url = (width: number) => `https://image.tmdb.org/t/p/w${width}${film.poster_path ?? ""}`;
  return (
    <img
      src={url(342)}
      srcset={widths.map((w) => `${url(w)} ${w}w`).join(", ")}
      sizes={sizes}
      width={342}
      height={513}
      alt=""
      loading={load === "lazy" ? "lazy" : undefined}
      fetchpriority={load === "high" ? "high" : undefined}
      decoding="async"
    />
  );
}

/** Rating, named by its source, and runtime, each beside its icon; nothing when neither is known. */
export function Facts({ film }: { film: Film }) {
  const { rating, runtime_minutes: minutes } = film;
  if (rating === undefined && minutes === undefined) return null;
  return (
    <p class="card-facts">
      {spaced(
        rating && (
          <span class="fact">
            <LineIcon name="star" label="Rating" />
            TMDb {rating.average.toFixed(1)}
          </span>
        ),
        minutes && (
          <span class="fact">
            <LineIcon name="clock" label="Runtime" />
            {runtime(minutes)}
          </span>
        ),
      )}
    </p>
  );
}

/** "Directed by" or "Starring", set as a label, then the names. */
export function Credit({ as, names }: { as: string; names: readonly string[] }) {
  return (
    <>
      <span class="label">{as}</span> {nameList.format(names)}
    </>
  );
}

/** "1h 45m", "2h", "48m". */
function runtime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

/** The seen toggle, in the poster's corner. */
export function SeenToggle({ film }: { film: Film }) {
  return (
    // Shown by the pre-paint script: without JavaScript nothing could keep its state.
    <button
      type="button"
      class="seen-toggle"
      aria-pressed="false"
      aria-label={`Seen: ${film.title}`}
      title={SEEN_TIPS.off}
      hidden
    >
      <Octagon size={28} variant="outlined" glyph="tick" />
    </button>
  );
}

/** IMDb and Letterboxd, and with `trailer` the film's YouTube trailer first. */
export function ExternalLinks({ film, trailer = false }: { film: Film; trailer?: boolean }) {
  const youtube =
    trailer && film.trailer_youtube_key
      ? `https://www.youtube.com/watch?v=${film.trailer_youtube_key}`
      : undefined;
  const imdb = film.imdb_id && `https://www.imdb.com/title/${film.imdb_id}/`;
  const letterboxd =
    film.tmdb_id !== undefined
      ? `https://letterboxd.com/tmdb/${film.tmdb_id}/`
      : film.imdb_id && `https://letterboxd.com/imdb/${film.imdb_id}/`;
  if (!youtube && !imdb && !letterboxd) return null;
  return (
    <p class="card-links">
      {spaced(
        youtube && (
          <a href={youtube}>
            <LineIcon name="play" />
            Trailer
            <ExternalIcon />
          </a>
        ),
        imdb && (
          <a href={imdb}>
            IMDb
            <ExternalIcon />
          </a>
        ),
        letterboxd && (
          <a href={letterboxd}>
            Letterboxd
            <ExternalIcon />
          </a>
        ),
      )}
    </p>
  );
}

/**
 * The parts that are there, a space between each, so the text reads as words when copied or
 * searched; between blocks and flex items the space isn't drawn.
 */
export function spaced(...parts: (ComponentChild | undefined)[]): ComponentChild[] {
  return parts
    .filter((part) => part !== undefined && part !== null && part !== false && part !== "")
    .flatMap((part, i) => (i === 0 ? [part] : [" ", part]));
}
