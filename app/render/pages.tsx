/** Each page's HTML. */
import type { Film, Listings } from "../shared/listings.ts";
import { type Assets, renderDocument } from "./layout.tsx";

/** What a page may render from: the request's time and query, and the document. */
export interface PageContext {
  now: Date;
  query: URLSearchParams;
  /** Undefined when no good document has loaded yet: the site then has no films. */
  doc: Listings | undefined;
}

const HOME_LINK = "Back to what's showing";

export function homePage({ doc }: PageContext, assets: Assets): string {
  return renderDocument(
    { section: "films" },
    assets,
    <>
      <h1>Films</h1>
      <ul>
        {doc?.films.map((film) => (
          <li key={film.id}>
            <h2 data-film-text="">
              <a href={`/film/${film.id}/`}>{film.title}</a>
            </h2>
          </li>
        ))}
      </ul>
    </>,
  );
}

export function filmPage(film: Film, assets: Assets): string {
  return renderDocument({ title: film.title }, assets, <h1 data-film-text="">{film.title}</h1>);
}

export function cinemasPage({ doc }: PageContext, assets: Assets): string {
  return renderDocument(
    { title: "Cinemas", section: "cinemas" },
    assets,
    <>
      <h1>Cinemas</h1>
      <ul>
        {doc?.cinemas.map((cinema) => (
          <li key={cinema.id} id={cinema.id}>
            {cinema.name}
          </li>
        ))}
      </ul>
    </>,
  );
}

export function aboutPage(assets: Assets): string {
  return renderDocument(
    { title: "About", section: "about" },
    assets,
    <>
      <h1>About</h1>
      <p>What's showing in Barcelona's cinemas over the coming weeks.</p>
    </>,
  );
}

export function privacyPage(assets: Assets): string {
  return renderDocument(
    { title: "Privacy", section: "privacy" },
    assets,
    <>
      <h1>Privacy</h1>
      <p>This site has no accounts and no analytics.</p>
    </>,
  );
}

export function notFoundPage(assets: Assets): string {
  return renderDocument(
    { title: "Page not found" },
    assets,
    <>
      <h1>This film isn't on any screen we know of.</h1>
      <p>
        <a href="/">{HOME_LINK}</a>
      </p>
    </>,
  );
}

/** Static: shown in place of any page when the renderer fails. */
export function errorPage(assets: Assets): string {
  return renderDocument(
    { title: "Something went wrong", script: false },
    assets,
    <>
      <h1>Something went wrong on our end. Try again in a minute.</h1>
      <p>
        <a href="/">{HOME_LINK}</a>
      </p>
    </>,
  );
}
