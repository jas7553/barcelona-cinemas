# Barcelona This Week: domain language

The terms the code uses. Rules live in the file named with each term. The spec is `docs/brief.md`.

## Listings

- **Film.** One title with at least one showing in the window. A matched film's id is its TMDb id; an unmatched film's id is a slug of its title (`app/pipeline/film-id.ts`, schema in `app/shared/listings.ts`).
- **Unmatched film.** A film TMDb gave no match for. It is still listed, with its listed title and no poster, rating or genres (`app/pipeline/tmdb.ts`, `app/pipeline/document.ts`).
- **Showing.** One film at one cinema at one start time, with a version, an audio language and a booking link when the listing has one (`app/shared/listings.ts`).
- **Cinema.** A venue in the registry `cinemas.json`: name, short name, chain, code, neighborhood, place on the map. Read by `app/pipeline/registry.ts`. Cinemas with no showings still get an entry on the Cinemas page (`app/domain/cinemas/view.ts`).
- **Chain.** A group of cinemas that share an icon shape and color. Their order is in `app/shared/chains.ts`.
- **Event.** An opera, ballet, concert or live relay. The site lists films only, so events are dropped before the document is built (`app/pipeline/events.ts`).
- **Window.** From today through the cinema's latest listed day, as a rolling window. The document holds 21 cinema days (`app/pipeline/document.ts`).
- **Ended film.** A film kept in the document for 30 days after its last showing. Its page says "No longer showing in Barcelona." (`app/pipeline/document.ts`).

## Sources

- **Page reader.** The Bedrock model that reads the English feed's film pages into showings, which are published as read; there is no parser behind it. A page is read once a cinema day and again at the 17:00 refresh if it has gained a showtime; otherwise its stored reading is reused, minus showtimes that have started or left the page. A page it can't read keeps its last reading, and past a quarter of pages failed the source falls back to its last snapshot (`app/pipeline/reader/daily.ts`, `app/pipeline/providers/englishCinemaBcn.ts`).
- **Unrecognized cinema.** A cinema name a source gives that the registry's aliases neither know nor drop. Its showings are left out and the refresh warns `unrecognized_cinema_names` (`app/pipeline/registry.ts`).

## Language

- **Version.** Each showing is `original` or `dubbed`. Some sources name only the language heard; `app/pipeline/versions.ts` settles those from the film's original language on TMDb.
- **Audio.** The language heard in the showing.
- **English OV.** English original version: version `original` and audio `en`. Subtitled foreign films are not English OV (`app/shared/english.ts`). It is the default language filter; `?lang=all` shows everything (`app/domain/home/showings.ts`).

## Freshness

- **checked_at.** When any of a cinema's sources last answered (`app/shared/listings.ts`).
- **Stale.** A cinema whose `checked_at` is 36 hours old or more, or missing. Its showings are hidden rather than shown (`isStale`, `app/domain/home/showings.ts`).
- **Updated line.** The footer's "Updated …" time, from the latest `checked_at` (`app/domain/updated.ts`).
- **published_through.** The last day of a cinema's full programme. For a cinema only the English feed lists, it is a lower bound. Isolated presale showings may come after it (`app/shared/listings.ts`).
- **Partly published day.** A day after some cinemas' `published_through`. It gets the quiet note "More showings may be added", never a page-wide warning (`app/domain/film/view.ts`).

## Time

- **Cinema day.** The day a showing belongs to. It ends at 06:00 Madrid, so a 00:30 showing belongs to the day before, and the site's "today" turns over at 06:00 (`cinemaDay`, `app/shared/madrid.ts`; `today`, `app/domain/today.ts`).
- **Afternoon, Evening, Late.** Columns of a film page's day rows: before 17:00, 17:00 to 20:59, and 21:00 on, including after midnight (`app/domain/film/view.ts`).
- **Started.** A showing whose start has passed. Hidden from today's lists (`hasStarted`, `app/domain/home/showings.ts`).

## Home

- **Now showing.** Every listed film not in Last chance or Starting soon.
- **Last chance.** The film's last showing still to start is today or tomorrow, and every cinema with one has published at least two days past it. Beats Starting soon.
- **Starting soon.** Nothing today; the first showing is after today.
- All three are decided in `app/domain/home/sections.ts`; their card notes are in `app/domain/home/copy.ts`.
- **Relevance.** The default sort: a weighted rating blended with popularity (`app/domain/home/sort.ts`, `npm run ranking`).
- **Search.** Narrows the cards the filters show to films whose title, directors or cast match, in the browser only and never in the URL; text is folded the same way on both sides (`app/shared/search.ts`, `app/client/search.ts`).
- **Query.** Filters live in the URL: language, date, sort, seen (`app/render/home-query.ts`, `app/domain/home/query.ts`).

## Seen

- **Seen IDs.** Film ids stored on the device under `btw-seen` in `localStorage`. They fade a film and can hide it (`app/shared/seen.ts`, `app/client/seen.ts`).
- **previous_ids.** Earlier ids of a film whose id changed, such as an unmatched film that TMDb later matched, kept so it stays one film. A film is seen under its id or any previous id. The old film address redirects (301) to the current one (`app/shared/listings.ts`, `app/pipeline/document.ts`, `app/render/router.ts`).
- **Unknown film address.** A `/film/<id>/` matching no current id or previous id gets a 302 to Home (`app/render/router.ts`).

## Decisions

Choices made during the rewrite (Nov–Dec 2026) that the code doesn't explain, with the option rejected.

- **Unknown film addresses get a 302, not a 301.** Nothing keeps retired ids, and a browser keeps a 301 for good, so a film returning under the same TMDb id would stay unreachable from that bookmark.
- **Presales after `published_through` are kept.** Dropping them would hide premieres; the days after it count as partly published instead.
- **Film title.** TMDb's English title, falling back to the listed title for unmatched films. There is no `original_title` field.
- **Type.** Newsreader is only for the films' own words (titles, taglines, synopses); the site's own pages (About, Privacy, 404, error) are set in Schibsted Grotesk.
- **Cinemas page.** Every registry cinema keeps an entry, even with nothing listed. The map is one static image, not interactive; the name list does the jumping.
- **LCP target.** About 2 s on mobile (the brief's figure), not 1.5 s.
