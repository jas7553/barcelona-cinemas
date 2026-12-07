/**
 * Every page × state the checks run on. A new entry gets every check, every
 * width, a shot and a budget line; nothing else needs registering. A spec
 * opens an entry with `test.use(serverFor(entry))` and `prepare(page, entry)`.
 */
import type { Page } from "@playwright/test";
import { LAYOUT_KEY, type Layout } from "../shared/layout.ts";
import { SEEN_KEY } from "../shared/seen.ts";
import { LATE_NIGHT_NOW, NO_ENGLISH_DAY, buildFixture } from "../fixture/build.ts";
import { addDays, cinemaDay } from "../shared/madrid.ts";

/**
 * The server an entry is on, besides the default one (the fixture at the
 * current time): `late-night` stops the clock at the fixture's
 * LATE_NIGHT_NOW; `all-stale` has every cinema stale.
 */
type Server = "late-night" | "all-stale";

const SERVER_PORTS: Readonly<Record<Server, string>> = {
  "late-night": "E2E_LATE_NIGHT_PORT",
  "all-stale": "E2E_ALL_STALE_PORT",
};

export interface PageEntry {
  /** Names the test and the shot: `shots/<page>-<state>-<width>.png`. */
  readonly page: string;
  readonly state: string;
  readonly path: string;
  /** What the page answers: the not-found page is a 404. */
  readonly status: 200 | 404;
  /** What must work with JavaScript off (checks/no-js.ts). */
  readonly noJs: { readonly listings: boolean; readonly filterForm: boolean };
  /** Its h1 is the film's title, in Newsreader; every other page title is in Schibsted Grotesk. */
  readonly serifTitle: boolean;
  readonly server?: Server;
  /** The films marked seen on the device before the page loads. */
  readonly seen?: readonly string[];
  /** The layout stored on the device before the page loads. */
  readonly layout?: Layout;
}

const BARE = { listings: false, filterForm: false } as const;
/** Home lists films, not showings, and has the filter form. */
const HOME = { listings: false, filterForm: true } as const;
/** A film page with showings to list. */
const SHOWTIMES = { listings: true, filterForm: false } as const;

/** The default server's today, as the fixture and the pages have it. */
export const TODAY = cinemaDay(new Date());
export const LATE_NIGHT_TODAY = cinemaDay(LATE_NIGHT_NOW);

/** The id of every film in the fixture. */
export const FIXTURE_FILM_IDS = buildFixture(new Date()).films.map((f) => f.id);

export const PAGES: readonly PageEntry[] = [
  { page: "home", state: "default", path: "/", status: 200, noJs: HOME, serifTitle: false },
  {
    page: "home",
    state: "list",
    path: "/",
    status: 200,
    noJs: HOME,
    serifTitle: false,
    layout: "list",
  },
  {
    page: "home",
    state: "lang-all",
    path: "/?lang=all",
    status: 200,
    noJs: HOME,
    serifTitle: false,
  },
  {
    page: "home",
    state: "date",
    path: `/?date=${addDays(TODAY, 2)}`,
    status: 200,
    noJs: HOME,
    serifTitle: false,
  },
  {
    page: "home",
    state: "popular",
    path: "/?sort=popular",
    status: 200,
    noJs: HOME,
    serifTitle: false,
  },
  // Its one day with no English showing: "Nothing in English on …".
  {
    page: "home",
    state: "nothing-matches",
    path: `/?date=${addDays(TODAY, NO_ENGLISH_DAY)}`,
    status: 200,
    noJs: HOME,
    serifTitle: false,
  },
  // Today, with nothing left today: "Nothing left today. Show tomorrow?"
  {
    page: "home",
    state: "late-night",
    path: `/?date=${LATE_NIGHT_TODAY}`,
    status: 200,
    noJs: HOME,
    serifTitle: false,
    server: "late-night",
  },
  {
    page: "home",
    state: "all-stale",
    path: "/",
    status: 200,
    noJs: BARE,
    serifTitle: false,
    server: "all-stale",
  },
  {
    page: "home",
    state: "everything-seen",
    path: "/?seen=hide",
    status: 200,
    noJs: HOME,
    serifTitle: false,
    seen: FIXTURE_FILM_IDS,
  },
  // Two films seen, shown faded with their toggles on.
  {
    page: "home",
    state: "some-seen",
    path: "/",
    status: 200,
    noJs: HOME,
    serifTitle: false,
    seen: ["900010", "900008"],
  },
  // Every field the document has; its dubbed showings are hidden.
  {
    page: "film",
    state: "default",
    path: "/film/900001/",
    status: 200,
    noJs: SHOWTIMES,
    serifTitle: true,
  },
  {
    page: "film",
    state: "lang-all",
    path: "/film/900001/?lang=all",
    status: 200,
    noJs: SHOWTIMES,
    serifTitle: true,
  },
  // English at one cinema, dubbed at another: the note says showings are hidden.
  {
    page: "film",
    state: "hiding-note",
    path: "/film/900008/",
    status: 200,
    noJs: SHOWTIMES,
    serifTitle: true,
  },
  // 18 cinemas, one of them stale; days past Maldà's published_through get the day note.
  {
    page: "film",
    state: "many-cinemas",
    path: "/film/900010/",
    status: 200,
    noJs: SHOWTIMES,
    serifTitle: true,
  },
  // Only Late: 22:00, then 00:30 and 05:59 after midnight. Its audio is unknown, so not English.
  {
    page: "film",
    state: "after-midnight",
    path: "/film/900003/?lang=all",
    status: 200,
    noJs: SHOWTIMES,
    serifTitle: true,
  },
  {
    page: "film",
    state: "ended",
    path: "/film/900009/",
    status: 200,
    noJs: BARE,
    serifTitle: true,
  },
  // Its showings are all in another language.
  {
    page: "film",
    state: "unmatched",
    path: "/film/mirall-trencat/",
    status: 200,
    noJs: BARE,
    serifTitle: true,
  },
  {
    page: "cinemas",
    state: "default",
    path: "/cinemas/",
    status: 200,
    noJs: BARE,
    serifTitle: false,
  },
  // Every language: La Maquinista and Filmoteca say they list English showings only.
  {
    page: "cinemas",
    state: "lang-all",
    path: "/cinemas/?lang=all",
    status: 200,
    noJs: BARE,
    serifTitle: false,
  },
  {
    page: "cinemas",
    state: "all-stale",
    path: "/cinemas/",
    status: 200,
    noJs: BARE,
    serifTitle: false,
    server: "all-stale",
  },
  { page: "about", state: "default", path: "/about/", status: 200, noJs: BARE, serifTitle: false },
  {
    page: "privacy",
    state: "default",
    path: "/privacy/",
    status: 200,
    noJs: BARE,
    serifTitle: false,
  },
  {
    page: "not-found",
    state: "default",
    path: "/no-such-page/",
    status: 404,
    noJs: BARE,
    serifTitle: false,
  },
  // Static, from dist/site/.
  {
    page: "error",
    state: "default",
    path: "/errors/5xx.html",
    status: 200,
    noJs: BARE,
    serifTitle: false,
  },
];

/** `test.use` options for the entry's server; none for the default one. */
export function serverFor(entry: PageEntry): { baseURL?: string } {
  if (entry.server === undefined) return {};
  const port = process.env[SERVER_PORTS[entry.server]];
  if (port === undefined) throw new Error(`no port for the ${entry.server} server`);
  return { baseURL: `http://127.0.0.1:${port}` };
}

/** Sets up the device as the entry needs, for every load from now on. Call before the first `goto`. */
export async function prepare(page: Page, entry: PageEntry): Promise<void> {
  if (entry.seen !== undefined) {
    await page.addInitScript(
      ([key, ids]) => {
        localStorage.setItem(key, JSON.stringify(ids));
      },
      [SEEN_KEY, entry.seen] as const,
    );
  }
  if (entry.layout !== undefined) {
    await page.addInitScript(
      ([key, layout]) => {
        localStorage.setItem(key, layout);
      },
      [LAYOUT_KEY, entry.layout] as const,
    );
  }
}

/** Where the Back flows go before coming back: another registered page. */
export function awayFrom(entry: PageEntry): string {
  const pathOf = (p: PageEntry) => p.path.split("?")[0];
  const other = PAGES.find((p) => pathOf(p) !== pathOf(entry));
  if (!other) throw new Error("the Back flows need two registered pages with different paths");
  return other.path;
}
