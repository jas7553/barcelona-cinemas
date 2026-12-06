/** The film page: the film's details, Seen it?, the Showing at filter and the showtimes. */
import {
  COLUMN_LABELS,
  DUBBED,
  ENDED,
  MORE_SHOWINGS,
  NO_SHOWINGS,
  SEEN_IT,
  SHOWING_AT,
  SHOW_ALL,
  ENGLISH,
  LANGUAGE,
  allLanguages,
  dayLabel,
  hidingNote,
  showingName,
} from "../domain/film/copy.ts";
import { AFTER_MIDNIGHT } from "../domain/home/copy.ts";
import { type FilmView, filmView } from "../domain/film/view.ts";
import { mapsUrl } from "../domain/maps.ts";
import { ALL_STALE } from "../domain/home/copy.ts";
import { DEFAULT_QUERY, homeHref } from "../domain/home/query.ts";
import { allStale } from "../domain/home/showings.ts";
import type { Updated } from "../domain/updated.ts";
import type { Film } from "../shared/listings.ts";
import { cinemaDay } from "../shared/madrid.ts";
import { SEEN_SCRIPT } from "../shared/seen.ts";
import { Credit, ExternalLinks, Facts, Poster, seenIds, spaced } from "./film-parts.tsx";
import { parseHomeQuery } from "./home-query.ts";
import { CinemaIcon, ExternalIcon, Octagon, SHOWTIME_ICON } from "./icons.tsx";
import { type Assets, renderDocument } from "./layout.tsx";
import { HOME_LINK, type PageContext } from "./pages.tsx";

/** The poster's widths in site.css: the side column's on a wide page, else at most 12rem. */
const POSTER_SIZES = "(min-width: 58.5em) 15rem, min(12rem, 30vw)";

export function filmPage(
  film: Film,
  { now, query, doc }: PageContext,
  assets: Assets,
  updated: Updated | undefined,
): string {
  const { lang } = parseHomeQuery(query);
  const english = filmView(film, doc.cinemas, now, "en");
  const view = lang === "en" ? english : filmView(film, doc.cinemas, now, lang);
  const home = homeHref({ ...DEFAULT_QUERY, lang });
  return renderDocument(
    { title: film.title, section: "films", within: true, updated, inlineScript: SEEN_SCRIPT },
    assets,
    <div class="film">
      <div class="film-card" data-film-card={film.id} data-ids={seenIds(film)}>
        <div class="poster film-poster">
          <Poster film={film} sizes={POSTER_SIZES} load="high" />
        </div>
        <div class="film-head">
          <h1 class="film-title" data-film-text="">
            {film.title}
          </h1>
          {film.directors && (
            <p class="card-meta" data-film-text="">
              <Credit as="Directed by" names={film.directors} />
            </p>
          )}
          <Facts film={film} />
          {film.genres && <p class="card-meta">{film.genres.join(", ")}</p>}
          {film.tagline && (
            <p class="film-tagline" data-film-text="">
              {film.tagline}
            </p>
          )}
        </div>
        <div class="film-about">
          {film.synopsis && (
            <p class="film-synopsis" data-film-text="">
              {film.synopsis}
            </p>
          )}
          {film.cast && (
            <p class="card-meta" data-film-text="">
              <Credit as="Starring" names={film.cast} />
            </p>
          )}
        </div>
        <div class="film-actions">
          <ExternalLinks film={film} trailer />
          {/* Shown by the pre-paint script: without JavaScript nothing could keep its state. */}
          <div data-scripted="" hidden>
            <button type="button" class="button seen-it" aria-pressed="false">
              <Octagon size={20} variant="outlined" glyph="tick" />
              {SEEN_IT}
            </button>
          </div>
        </div>
      </div>
      {view.showingAt.flatMap((g) => g.cinemas).length > 1 && <ShowingAt view={view} />}
      {view.ended ? (
        <div class="showtimes">
          <p>{ENDED}</p>
          <p>
            <a href={home}>{HOME_LINK}</a>
          </p>
        </div>
      ) : (
        <Showtimes
          film={film}
          view={view}
          englishHides={english.hiddenByLanguage}
          empty={allStale(doc, now) ? ALL_STALE : NO_SHOWINGS}
          today={cinemaDay(now)}
        />
      )}
    </div>,
  );
}

/** Needs JavaScript: hidden until the pre-paint script shows it. */
function ShowingAt({ view }: { view: FilmView }) {
  return (
    <div
      class="showing-at"
      role="group"
      aria-labelledby="showing-at"
      data-showing-at=""
      data-scripted=""
      hidden
    >
      <h2 class="label" id="showing-at">
        {SHOWING_AT}
      </h2>
      {view.showingAt.map((group) => (
        <ul key={group.chain} class="toggles">
          {group.cinemas.map((cinema) => (
            <li key={cinema.id}>
              <button type="button" class="button" aria-pressed="true" data-cinema={cinema.id}>
                <CinemaIcon chain={cinema.chain} code={cinema.code} size={SHOWTIME_ICON} />
                {cinema.short_name}
                <Octagon size={20} variant="outlined" glyph="tick" />
              </button>
            </li>
          ))}
        </ul>
      ))}
      <button type="button" class="button">
        {SHOW_ALL}
      </button>
    </div>
  );
}

interface ShowtimesProps {
  film: Film;
  view: FilmView;
  englishHides: number;
  /** What it says when it lists nothing and hides nothing. */
  empty: string;
  today: string;
}

function Showtimes({ film, view, englishHides, empty, today }: ShowtimesProps) {
  const hidden = view.hiddenByLanguage;
  return (
    <section class="showtimes" aria-labelledby="showtimes">
      <div class="showtimes-head">
        <h2 class="label" id="showtimes">
          Showtimes
        </h2>
        {englishHides > 0 && (
          <nav aria-label={LANGUAGE}>
            <ul class="links">
              <li>
                <a href={`/film/${film.id}/`} aria-current={hidden > 0 ? "page" : undefined}>
                  {ENGLISH}
                </a>
              </li>
              <li>
                <a
                  href={`/film/${film.id}/?lang=all`}
                  aria-current={hidden === 0 ? "page" : undefined}
                >
                  {allLanguages(englishHides)}
                </a>
              </li>
            </ul>
          </nav>
        )}
      </div>
      {view.days.length === 0 && <p class="film-note">{hidden > 0 ? hidingNote(hidden) : empty}</p>}
      {view.days.map((row) => {
        const day = dayLabel(row.day, today);
        return (
          <div key={row.day} class="film-day" data-film-day={row.day}>
            <div class="film-day-head">
              <h3 class="film-day-name">{day}</h3>
              {row.partlyPublished && <p class="quiet film-day-more">{MORE_SHOWINGS}</p>}
            </div>
            <div class="film-columns">
              {view.columns.map((column) => (
                <div key={column}>
                  <p class="film-column-label">{COLUMN_LABELS[column]}</p>
                  <ul>
                    {row.columns[column].map((s) => (
                      <li
                        key={`${s.cinema.id} ${s.startsAt}`}
                        class="showing"
                        data-showing=""
                        data-cinema={s.cinema.id}
                      >
                        {spaced(
                          // The name link beside it says the same to a screen reader or keyboard.
                          <a
                            href={mapsUrl(s.cinema)}
                            data-place=""
                            aria-hidden="true"
                            tabindex={-1}
                          >
                            <CinemaIcon
                              chain={s.cinema.chain}
                              code={s.cinema.code}
                              size={SHOWTIME_ICON}
                            />
                          </a>,
                          <a
                            class="showing-time"
                            href={s.href}
                            aria-label={showingName({
                              time: s.time,
                              afterMidnight: s.afterMidnight,
                              cinemaName: s.cinema.name,
                              day,
                              booking: s.booking,
                              dubbed: s.dubbed,
                            })}
                            data-booking={s.booking ? "" : undefined}
                          >
                            <time datetime={s.time}>{s.time}</time>
                            {!s.booking && <ExternalIcon />}
                          </a>,
                          <a class="showing-place" href={mapsUrl(s.cinema)} data-place="">
                            {s.cinema.short_name}
                          </a>,
                          // The time link's name says these.
                          s.afterMidnight && (
                            <span class="quiet" aria-hidden="true">
                              {AFTER_MIDNIGHT}
                            </span>
                          ),
                          s.dubbed && (
                            <span class="quiet" aria-hidden="true">
                              {DUBBED}
                            </span>
                          ),
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
