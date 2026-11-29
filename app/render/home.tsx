/** Home: the lead line, the filter sentence and the sections of film cards. */
import { type ComponentChild, Fragment } from "preact";
import { EVERYTHING_SEEN, SENTENCE_START, SHOW_SEEN, leadLine } from "../domain/home/copy.ts";
import { homeHref } from "../domain/home/query.ts";
import { type Card, type HomeView, homeView } from "../domain/home/view.ts";
import type { Updated } from "../domain/updated.ts";
import type { Film } from "../shared/listings.ts";
import { SEEN_SCRIPT } from "../shared/seen.ts";
import { parseHomeQuery } from "./home-query.ts";
import { LineIcon, Octagon } from "./icons.tsx";
import { type Assets, renderDocument } from "./layout.tsx";
import type { PageContext } from "./pages.tsx";

type Picker = HomeView["pickers"][number];
type Section = HomeView["sections"][number];

/** Each picker's name, which the sentence around it doesn't give. */
const PICKER_NAMES: Readonly<Record<Picker["name"], string>> = {
  lang: "Language",
  date: "Date",
  genre: "Genre",
  sort: "Order",
  seen: "Films I’ve seen",
};
const SUBMIT = "Show films";

/** TMDb's poster widths that suit the grid's columns, phone to large monitor, at 1× to 3×. */
const POSTER_WIDTHS = [185, 342, 500, 780] as const;
/** About a column's width: two columns on a phone, three to five above. */
const POSTER_SIZES = "(min-width: 60em) 13.5rem, (min-width: 34em) 33vw, 50vw";
/** The first row loads at once; the rest as it nears the screen. */
const EAGER_POSTERS = 5;

const directorList = new Intl.ListFormat("en", { type: "conjunction" });

export function homePage(
  { now, query, doc }: PageContext,
  assets: Assets,
  updated: Updated | undefined,
): string {
  const view = homeView(doc, now, parseHomeQuery(query));
  const hide = view.query.seen === "hide" ? "" : undefined;
  let posters = 0;
  const eager = () => posters++ < EAGER_POSTERS;
  return renderDocument(
    { section: "films", updated, inlineScript: SEEN_SCRIPT },
    assets,
    <>
      <div class="home-status" aria-live="polite" data-home-status="">
        <Status view={view} />
      </div>
      {view.empty?.kind === "stale" ? null : <Filters pickers={view.pickers} />}
      <div class="home-results" data-home-results="" data-href={view.href} data-hide-seen={hide}>
        {view.sections.map((section) => (
          <HomeSection key={section.id} section={section} lang={view.query.lang} eager={eager} />
        ))}
      </div>
    </>,
  );
}

/** A film's ids, as the pre-paint script matches them against the films marked seen. */
const seenIds = (film: Film) => [film.id, ...(film.previous_ids ?? [])].join(",");

function Status({ view }: { view: HomeView }) {
  if (view.lead === undefined) {
    const fix = view.empty?.kind === "nothing" ? view.empty.fix : undefined;
    return (
      <>
        <h1 class="home-lead">{view.empty?.message}</h1>
        {fix && (
          <p class="home-fix">
            <a href={fix.href}>{fix.label}</a>
          </p>
        )}
      </>
    );
  }
  const hiding = view.query.seen === "hide";
  const films = view.sections.flatMap((s) => s.cards.map((c) => seenIds(c.film)));
  return (
    <>
      <h1
        class="home-lead"
        data-films={films.join(" ")}
        data-one={leadLine(1, view.query.lang)}
        data-many={view.lead}
        data-none={EVERYTHING_SEEN}
        data-hide-seen={hiding ? "" : undefined}
      >
        {view.lead}
      </h1>
      {hiding && (
        <p class="home-fix" data-show-seen="" hidden>
          <a href={homeHref({ ...view.query, seen: "show" })}>{SHOW_SEEN}</a>
        </p>
      )}
    </>
  );
}

function Filters({ pickers }: { pickers: readonly Picker[] }) {
  return (
    <form class="filters" action="/" method="get" data-filters="">
      <p class="sentence">
        {SENTENCE_START}
        {pickers.map((picker, i) => (
          <Fragment key={picker.name}>
            {" "}
            <span class="choice">
              <select name={picker.name} aria-label={PICKER_NAMES[picker.name]}>
                {picker.options.map((option) => (
                  <option key={option.value} value={option.value} selected={option.selected}>
                    {option.label}
                  </option>
                ))}
              </select>
              {i === pickers.length - 1 ? "." : ","}
            </span>
          </Fragment>
        ))}
      </p>
      <noscript>
        <button type="submit" class="button">
          {SUBMIT}
        </button>
      </noscript>
    </form>
  );
}

interface SectionProps {
  section: Section;
  lang: HomeView["query"]["lang"];
  eager: () => boolean;
}

function HomeSection({ section, lang, eager }: SectionProps) {
  return (
    <section
      class="home-section"
      aria-labelledby={section.id}
      data-films={section.cards.map((c) => seenIds(c.film)).join(" ")}
    >
      <h2 class="label" id={section.id}>
        {section.heading}
      </h2>
      <ul class="grid">
        {section.cards.map((card) => (
          <FilmCard key={card.film.id} card={card} lang={lang} eager={eager()} />
        ))}
      </ul>
    </section>
  );
}

interface CardProps {
  card: Card;
  lang: HomeView["query"]["lang"];
  eager: boolean;
}

function FilmCard({ card, lang, eager }: CardProps) {
  const { film, note, year } = card;
  const href = `/film/${film.id}/${lang === "all" ? "?lang=all" : ""}`;
  return (
    <li class="card" data-film-card={film.id} data-ids={seenIds(film)}>
      {spaced(
        <div class="poster">
          <Poster film={film} eager={eager} />
          {/* Shown by the pre-paint script: without JavaScript nothing could keep its state. */}
          <button
            type="button"
            class="seen-toggle"
            aria-pressed="false"
            aria-label={`Seen: ${film.title}`}
            hidden
          >
            <Octagon size={28} variant="outlined" glyph="tick" />
          </button>
        </div>,
        note && <p class="card-note">{withTimes(note)}</p>,
        <h3 class="card-title">
          {spaced(
            <a href={href} data-film-text="">
              {film.title}
            </a>,
            year && <span class="card-year">{year}</span>,
          )}
        </h3>,
        <Facts film={film} />,
        film.genres && <p class="card-meta">{film.genres.join(", ")}</p>,
        film.tagline && (
          <p class="card-tagline" data-film-text="">
            {film.tagline}
          </p>
        ),
        film.directors && (
          <p class="card-meta" data-film-text="">
            Directed by {directorList.format(film.directors)}
          </p>
        ),
        <ExternalLinks film={film} />,
      )}
    </li>
  );
}

function Poster({ film, eager }: { film: Film; eager: boolean }) {
  if (film.poster_path === undefined) {
    // The title is drawn where the poster would be, so the grid holds; the heading below names it.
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
      srcset={POSTER_WIDTHS.map((w) => `${url(w)} ${w}w`).join(", ")}
      sizes={POSTER_SIZES}
      width={342}
      height={513}
      alt=""
      loading={eager ? undefined : "lazy"}
      decoding="async"
    />
  );
}

/** Rating and runtime, each beside its icon; nothing when neither is known. */
function Facts({ film }: { film: Film }) {
  const { rating, runtime_minutes: minutes } = film;
  if (rating === undefined && minutes === undefined) return null;
  return (
    <p class="card-facts">
      {spaced(
        rating && (
          <span class="fact">
            <LineIcon name="star" label="Rating" />
            {rating.average.toFixed(1)}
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

/** "1h 45m", "2h", "48m". */
function runtime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}

function ExternalLinks({ film }: { film: Film }) {
  const imdb = film.imdb_id && `https://www.imdb.com/title/${film.imdb_id}/`;
  const letterboxd =
    film.tmdb_id !== undefined
      ? `https://letterboxd.com/tmdb/${film.tmdb_id}/`
      : film.imdb_id && `https://letterboxd.com/imdb/${film.imdb_id}/`;
  if (!imdb && !letterboxd) return null;
  return (
    <p class="card-links">
      {spaced(
        imdb && <a href={imdb}>IMDb ↗</a>,
        letterboxd && <a href={letterboxd}>Letterboxd ↗</a>,
      )}
    </p>
  );
}

/** A note's clock times ("Today 15:15 at Phenomena") as `<time>`. */
function withTimes(note: string) {
  return note
    .split(/(\b\d{2}:\d{2}\b)/)
    .map((part, i) => (i % 2 === 1 ? <time datetime={part}>{part}</time> : part));
}

/**
 * The parts that are there, a space between each, so the card's text reads as words when copied
 * or searched; between blocks and flex items the space isn't drawn.
 */
function spaced(...parts: (ComponentChild | undefined)[]): ComponentChild[] {
  return parts
    .filter((part) => part !== undefined && part !== null && part !== false && part !== "")
    .flatMap((part, i) => (i === 0 ? [part] : [" ", part]));
}
