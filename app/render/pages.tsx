/** Each page's HTML. */
import type { Updated } from "../domain/updated.ts";
import type { Film, Listings } from "../shared/listings.ts";
import { type Assets, renderDocument } from "./layout.tsx";

/** What a page may render from: the request's time and query, and the document. */
export interface PageContext {
  now: Date;
  query: URLSearchParams;
  doc: Listings;
}

type MaybeUpdated = Updated | undefined;

const HOME_LINK = "Back to what's showing";
const TMDB_NOTICE = "This product uses the TMDB API but is not endorsed or certified by TMDB.";
/** The TMDb logo's own aspect ratio, at a height well under the site's logo. */
const TMDB_LOGO = { width: 100, height: 13 };

export function homePage({ doc }: PageContext, assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { section: "films", updated },
    assets,
    <>
      <h1>Films</h1>
      <ul>
        {doc.films.map((film) => (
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

export function filmPage(film: Film, assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { title: film.title, updated },
    assets,
    <h1 data-film-text="">{film.title}</h1>,
  );
}

export function cinemasPage({ doc }: PageContext, assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { title: "Cinemas", section: "cinemas", updated },
    assets,
    <>
      <h1>Cinemas</h1>
      <ul>
        {doc.cinemas.map((cinema) => (
          <li key={cinema.id} id={cinema.id}>
            {cinema.name}
          </li>
        ))}
      </ul>
    </>,
  );
}

export function aboutPage(assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { title: "About", section: "about", updated },
    assets,
    <article class="prose">
      <h1>About</h1>
      <p class="lead">Every film in Barcelona, in one place.</p>
      <section aria-labelledby="what">
        <h2 class="label" id="what">
          What this is
        </h2>
        <p>
          Barcelona’s cinemas show plenty of films, spread across a dozen websites. This puts them
          on one list, so you can pick a good one and get to a showing with as little effort as
          possible.
        </p>
        <p>
          It starts with films in English: the original version, with English audio. Choose “all
          showings” to see the rest, dubbed films included.
        </p>
      </section>
      <section aria-labelledby="how">
        <h2 class="label" id="how">
          How to use it
        </h2>
        <ol>
          <li>Pick a film. The most relevant come first: well rated, and widely seen.</li>
          <li>Pick a time. Each film’s page lists every showing, day by day.</li>
          <li>Tap the time to book. It opens the cinema’s own booking page.</li>
        </ol>
      </section>
      <section aria-labelledby="details">
        <h2 class="label" id="details">
          Where the details come from
        </h2>
        <p>
          Posters, ratings, synopses and cast come from TMDB, the community-built film database.
          Times can change, so the cinema’s booking page has the final word.
        </p>
        <p class="credit">
          <img src={assets.tmdbLogo} alt="TMDB" width={TMDB_LOGO.width} height={TMDB_LOGO.height} />
          <span>{TMDB_NOTICE}</span>
        </p>
      </section>
      <section aria-labelledby="who">
        <h2 class="label" id="who">
          Who made it
        </h2>
        <p>
          One person in Barcelona who kept missing good films because finding a showing took too
          long. It’s a side project: no ads, no accounts, nothing to sign up for.
        </p>
      </section>
    </article>,
  );
}

export function privacyPage(assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { title: "Privacy", section: "privacy", updated },
    assets,
    <article class="prose">
      <h1>Privacy</h1>
      <p class="lead">No accounts, no cookies, no analytics, no tracking.</p>
      <section aria-labelledby="kept">
        <h2 class="label" id="kept">
          Kept on this device
        </h2>
        <p>
          The films you mark as seen, and nothing else. They stay in this browser and are never sent
          anywhere.
        </p>
        <p>
          Clearing this site’s data removes them, and Safari clears them itself after seven days
          without a visit. Or forget them now:
        </p>
        {/* Enabled by the client once it finds films marked seen. */}
        <button type="button" class="button" data-forget-seen="" disabled>
          Forget films I’ve seen
        </button>
        <p class="status" role="status" data-forget-status=""></p>
      </section>
      <section aria-labelledby="others">
        <h2 class="label" id="others">
          Other services
        </h2>
        <p>
          Posters load from TMDB, the film database, which sees your IP address as any website
          would.
        </p>
        <p>
          Booking, website and directions links leave this site for the cinema’s own site or Google
          Maps. What happens there is up to them.
        </p>
      </section>
    </article>,
  );
}

export function notFoundPage(assets: Assets, updated: MaybeUpdated): string {
  return renderDocument(
    { title: "Page not found", updated },
    assets,
    <div class="prose">
      <h1>Nothing's showing at this address.</h1>
      <p>
        <a href="/">{HOME_LINK}</a>
      </p>
    </div>,
  );
}

/** Static: shown in place of any page when the renderer fails. */
export function errorPage(assets: Assets): string {
  return renderDocument(
    { title: "Something went wrong", script: false },
    assets,
    <div class="prose">
      <h1>Something went wrong on our end. Try again in a minute.</h1>
      <p>
        <a href="/">{HOME_LINK}</a>
      </p>
    </div>,
  );
}
