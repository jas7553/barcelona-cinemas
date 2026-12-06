/** The Cinemas page: the lead line, the map, the names, then each cinema's entry by chain. */
import {
  DIRECTIONS,
  ENGLISH_ONLY,
  JUMP_TO,
  WEBSITE,
  chainHeading,
  leadLine,
  mapLabel,
  nothingListed,
} from "../domain/cinemas/copy.ts";
import { cinemaMap } from "../domain/cinemas/map.ts";
import { cinemasView } from "../domain/cinemas/view.ts";
import { ALL_STALE } from "../domain/home/copy.ts";
import type { Lang } from "../domain/home/query.ts";
import { directionsUrl } from "../domain/maps.ts";
import type { Updated } from "../domain/updated.ts";
import type { Cinema, Film } from "../shared/listings.ts";
import { Poster } from "./film-parts.tsx";
import { parseHomeQuery } from "./home-query.ts";
import { CinemaIcon, ExternalIcon, LineIcon } from "./icons.tsx";
import { type Assets, renderDocument } from "./layout.tsx";
import type { PageContext } from "./pages.tsx";

/** The map's frame and pin size: 20px pins at a phone's width, and larger as it scales up. */
const MAP = { width: 358, height: 240, pin: 20 };
/** About a thumbnail's width in site.css, whose grid tracks stretch to fill the row. */
const POSTER_SIZES = "6rem";
const POSTER_WIDTHS = [92, 154, 185];
const NAME_ICON = 24;
const ENTRY_ICON = 32;

export function cinemasPage(
  { now, query, doc }: PageContext,
  assets: Assets,
  updated: Updated | undefined,
): string {
  const { lang } = parseHomeQuery(query);
  const view = cinemasView(doc, now, lang);
  const cinemas = view.groups.flatMap((g) => g.cinemas.map((e) => e.cinema));
  return renderDocument(
    { title: "Cinemas", section: "cinemas", updated },
    assets,
    <>
      <h1 class="home-lead">{view.allStale ? ALL_STALE : leadLine(view.count, lang)}</h1>
      <div class="cinemas-top">
        <CinemaMap cinemas={cinemas} />
        <nav aria-label={JUMP_TO}>
          {view.groups.map((group) => (
            <ul key={group.chain} class="cinema-names">
              {group.cinemas.map(({ cinema }) => (
                <li key={cinema.id}>
                  <a href={`#${cinema.id}`}>
                    <CinemaIcon chain={cinema.chain} code={cinema.code} size={NAME_ICON} />
                    {cinema.short_name}
                  </a>
                </li>
              ))}
            </ul>
          ))}
        </nav>
      </div>
      {view.groups.map((group) => (
        <section key={group.chain} class="chain" aria-labelledby={`chain-${group.chain}`}>
          <h2 class="label" id={`chain-${group.chain}`}>
            {chainHeading(group.chain)}
          </h2>
          {group.cinemas.map((entry) => (
            <CinemaEntry key={entry.cinema.id} lang={lang} allStale={view.allStale} {...entry} />
          ))}
        </section>
      ))}
    </>,
  );
}

function CinemaMap({ cinemas }: { cinemas: Cinema[] }) {
  const map = cinemaMap(cinemas, MAP.width, MAP.height, MAP.pin);
  return (
    <svg
      class="cinema-map"
      viewBox={`0 0 ${map.width} ${map.height}`}
      width={map.width}
      height={map.height}
      role="img"
      aria-label={mapLabel(cinemas.length)}
      data-cinema-map=""
    >
      {map.parks.map((d) => (
        <path key={d} class="map-park" d={d} />
      ))}
      <path class="map-sea" d={map.sea} />
      {map.pins.map(({ cinema, x, y }) => {
        const corner = (n: number) => (n - MAP.pin / 2).toFixed(1);
        return (
          <g key={cinema.id} transform={`translate(${corner(x)} ${corner(y)})`}>
            <CinemaIcon chain={cinema.chain} code={cinema.code} size={MAP.pin} />
          </g>
        );
      })}
    </svg>
  );
}

interface EntryProps {
  cinema: Cinema;
  films: Film[];
  englishOnly: boolean;
  lang: Lang;
  allStale: boolean;
}

function CinemaEntry({ cinema, films, englishOnly, lang, allStale }: EntryProps) {
  const query = lang === "all" ? "?lang=all" : "";
  return (
    <article class="cinema" id={cinema.id}>
      <div class="cinema-about">
        <h3 class="cinema-name">
          <CinemaIcon chain={cinema.chain} code={cinema.code} size={ENTRY_ICON} />
          {cinema.name}
        </h3>
        <p class="cinema-place">{cinema.neighborhood}</p>
        <p class="card-meta">{cinema.description}</p>
        {englishOnly && <p class="card-meta">{ENGLISH_ONLY}</p>}
        <p class="cinema-links">
          <a class="button" href={directionsUrl(cinema)}>
            <LineIcon name="pin" />
            {DIRECTIONS}
            <ExternalIcon />
          </a>
          <a class="button" href={cinema.website_url}>
            {WEBSITE}
            <ExternalIcon />
          </a>
        </p>
      </div>
      {films.length > 0 ? (
        <ul class="cinema-posters">
          {films.map((film) => (
            <li key={film.id}>
              <a class="poster" href={`/film/${film.id}/${query}`} aria-label={film.title}>
                <Poster film={film} sizes={POSTER_SIZES} widths={POSTER_WIDTHS} load="lazy" />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        !allStale && <p class="quiet">{nothingListed(lang)}</p>
      )}
    </article>
  );
}
