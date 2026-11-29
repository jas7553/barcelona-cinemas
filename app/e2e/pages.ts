/**
 * Every page × state the checks run on. A new entry gets every check, every
 * width, a shot and a budget line; nothing else needs registering.
 */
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
}

const BARE = { listings: false, filterForm: false } as const;

export const PAGES: readonly PageEntry[] = [
  { page: "home", state: "default", path: "/", status: 200, noJs: BARE, serifTitle: false },
  // Every field the document has.
  {
    page: "film",
    state: "default",
    path: "/film/900001/",
    status: 200,
    noJs: BARE,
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

/** Where the Back flows go before coming back: another registered page. */
export function awayFrom(entry: PageEntry): string {
  const other = PAGES.find((p) => p.path !== entry.path);
  if (!other) throw new Error("the Back flows need two registered pages with different paths");
  return other.path;
}
