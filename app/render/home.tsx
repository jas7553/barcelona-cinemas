/** Home: the lead line, the filter sentence and the sections of film cards. */
import { Fragment } from "preact";
import {
  EVERYTHING_SEEN,
  SEARCH_PLACEHOLDER,
  SENTENCE_START,
  SHOW_SEEN,
  leadLine,
} from "../domain/home/copy.ts";
import { homeHref } from "../domain/home/query.ts";
import { type Card, type HomeView, homeView } from "../domain/home/view.ts";
import type { Updated } from "../domain/updated.ts";
import type { Film } from "../shared/listings.ts";
import { searchText } from "../shared/search.ts";
import { LAYOUTS, type Layout } from "../shared/layout.ts";
import { PRE_PAINT_SCRIPT } from "../shared/pre-paint.ts";
import { parseHomeQuery } from "./home-query.ts";
import {
  Credit,
  ExternalLinks,
  Facts,
  Poster,
  type PosterLoad,
  SeenToggle,
  seenIds,
  spaced,
} from "./film-parts.tsx";
import { LineIcon } from "./icons.tsx";
import { type Assets, renderDocument } from "./layout.tsx";
import type { PageContext } from "./pages.tsx";

type Picker = HomeView["pickers"][number];
type Section = HomeView["sections"][number];

/** Each picker's name, which the sentence around it doesn't give. */
const PICKER_NAMES: Readonly<Record<Picker["name"], string>> = {
  lang: "Language",
  date: "Date",
  sort: "Order",
  seen: "Films I’ve seen",
};
const SUBMIT = "Show films";

/** A column's width: must follow .grid's columns, gaps and gutters in site.css. */
const POSTER_SIZES =
  "(min-width: 74em) 12.8rem, (min-width: 60em) calc(20vw - 2rem), (min-width: 48.5em) calc(25vw - 2.125rem), (min-width: 34em) calc(33.4vw - 1.4rem), calc(50vw - 1.5rem)";
/** The posters a phone shows before scrolling; the first is the LCP. */
const EAGER_POSTERS = 2;
/** Each layout's name and icon, as its radio in the toggle. */
const LAYOUT_NAMES: Readonly<Record<Layout, string>> = { grid: "Posters", list: "List" };

export function homePage(
  { now, query, doc }: PageContext,
  assets: Assets,
  updated: Updated | undefined,
): string {
  const view = homeView(doc, now, parseHomeQuery(query));
  const hide = view.query.seen === "hide" ? "" : undefined;
  let posters = 0;
  const load = (film: Film): PosterLoad => {
    if (film.poster_path === undefined) return undefined;
    const n = posters++;
    return n === 0 ? "high" : n < EAGER_POSTERS ? undefined : "lazy";
  };
  return renderDocument(
    { section: "films", updated, inlineScript: PRE_PAINT_SCRIPT },
    assets,
    <>
      <div class="home-head">
        <div class="home-status" aria-live="polite" data-home-status="">
          <Status view={view} />
        </div>
        {view.empty?.kind === "stale" ? null : (
          <>
            <Filters pickers={view.pickers} />
            <div class="home-tools">
              <Search />
              <LayoutToggle />
            </div>
          </>
        )}
      </div>
      <div class="home-results" data-home-results="" data-href={view.href} data-hide-seen={hide}>
        {view.sections.map((section) => (
          <HomeSection key={section.id} section={section} lang={view.query.lang} load={load} />
        ))}
      </div>
    </>,
  );
}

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

/**
 * Posters or List, kept on the device (shared/layout.ts). Needs JavaScript: hidden until the
 * pre-paint script shows it. Outside the filter form, so a change fetches nothing.
 */
function LayoutToggle() {
  return (
    <div class="layout-toggle" data-scripted="" hidden>
      <div class="layout" role="radiogroup" aria-label="Layout">
        {LAYOUTS.map((layout) => (
          <label key={layout} title={LAYOUT_NAMES[layout]}>
            <input
              type="radio"
              name="layout"
              value={layout}
              checked={layout === "grid"}
              aria-label={LAYOUT_NAMES[layout]}
            />
            <LineIcon name={layout} />
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * Needs JavaScript: hidden until the pre-paint script shows it. Outside the filter form, so a
 * search never joins the address the pickers submit.
 */
function Search() {
  return (
    <div class="search" role="search" data-scripted="" hidden>
      <label>
        <LineIcon name="search" />
        <input
          type="search"
          aria-label={SEARCH_PLACEHOLDER}
          placeholder={SEARCH_PLACEHOLDER}
          autocomplete="off"
          spellcheck={false}
          enterkeyhint="search"
          data-search-field=""
        />
      </label>
    </div>
  );
}

interface SectionProps {
  section: Section;
  lang: HomeView["query"]["lang"];
  load: (film: Film) => PosterLoad;
}

function HomeSection({ section, lang, load }: SectionProps) {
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
          <FilmCard key={card.film.id} card={card} lang={lang} load={load(card.film)} />
        ))}
      </ul>
    </section>
  );
}

interface CardProps {
  card: Card;
  lang: HomeView["query"]["lang"];
  load: PosterLoad;
}

function FilmCard({ card, lang, load }: CardProps) {
  const { film, note, year } = card;
  const href = `/film/${film.id}/${lang === "all" ? "?lang=all" : ""}`;
  return (
    <li
      class="card"
      data-film-card={film.id}
      data-ids={seenIds(film)}
      data-search={searchText([film.title, ...(film.directors ?? [])].join(" "))}
      data-search-cast={film.cast && searchText(film.cast.join(" "))}
    >
      {spaced(
        <div class="poster">
          <Poster film={film} sizes={POSTER_SIZES} load={load} />
          <SeenToggle film={film} />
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
        film.synopsis && (
          <p class="card-synopsis" data-film-text="">
            {film.synopsis}
          </p>
        ),
        film.tagline && (
          <p class="card-tagline" data-film-text="">
            {film.tagline}
          </p>
        ),
        film.directors && (
          <p class="card-meta" data-film-text="">
            <Credit as="Directed by" names={film.directors} />
          </p>
        ),
        film.cast && (
          <p class="card-meta" data-card-cast="" hidden>
            <Credit as="Starring" names={film.cast} />
          </p>
        ),
        <ExternalLinks film={film} />,
      )}
    </li>
  );
}

/** A note's clock times ("Today 15:15 at Phenomena") as `<time>`. */
function withTimes(note: string) {
  return note
    .split(/(\b\d{2}:\d{2}\b)/)
    .map((part, i) => (i % 2 === 1 ? <time datetime={part}>{part}</time> : part));
}
