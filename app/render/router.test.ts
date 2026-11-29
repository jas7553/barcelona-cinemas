import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import { route } from "./router.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

/** In the fixture: a current id, one of its previous ids, an ended film and an unmatched film. */
const CURRENT = "900008";
const PREVIOUS = "paper-moons";
const ENDED = "900009";
const UNMATCHED = "mirall-trencat";

function routeOf(url: string) {
  const [path = "", query = ""] = url.split("?");
  return route(path, new URLSearchParams(query), DOC);
}

function routeWithoutDocument(url: string) {
  const [path = "", query = ""] = url.split("?");
  return route(path, new URLSearchParams(query), undefined);
}

function redirect(status: 301 | 302, location: string) {
  return { kind: "redirect", status, location };
}

/** A redirect's target as its path, fragment and query parameters (in any order). */
function target(url: string) {
  const result = routeOf(url);
  if (result.kind !== "redirect") throw new Error(`${url} is ${result.kind}, not a redirect`);
  const parsed = new URL(result.location, "https://example.test");
  return {
    status: result.status,
    path: parsed.pathname,
    hash: parsed.hash,
    params: [...parsed.searchParams].sort(),
  };
}

describe("pages", () => {
  it.each([["/"], ["/?lang=all&date=2026-11-24&genre=Drama&sort=popular&seen=hide"]])(
    "%s is Home",
    (url) => {
      expect(routeOf(url)).toEqual({ kind: "home" });
    },
  );

  it.each([
    ["/cinemas/", "cinemas"],
    ["/about/", "about"],
    ["/privacy/", "privacy"],
  ])("%s is the %s page", (url, kind) => {
    expect(routeOf(url)).toEqual({ kind });
  });

  it.each([
    ["a current film", CURRENT],
    ["an ended film, kept with no showings", ENDED],
    ["an unmatched film with a slug id", UNMATCHED],
  ])("/film/<id>/ of %s is its film page", (_, id) => {
    const film = DOC.films.find((f) => f.id === id);
    expect(film).toBeDefined();
    expect(routeOf(`/film/${id}/`)).toEqual({ kind: "film", film });
  });

  it("a film page's query doesn't change the route", () => {
    expect(routeOf(`/film/${CURRENT}/?lang=all`)).toMatchObject({
      kind: "film",
      film: { id: CURRENT },
    });
  });
});

describe("film ids", () => {
  it("a previous id is a 301 to the current id", () => {
    expect(routeOf(`/film/${PREVIOUS}/`)).toEqual(redirect(301, `/film/${CURRENT}/`));
  });

  it("a previous id's redirect keeps the query string", () => {
    expect(routeOf(`/film/${PREVIOUS}/?lang=all`)).toEqual(
      redirect(301, `/film/${CURRENT}/?lang=all`),
    );
  });

  it.each([
    ["a retired film", "123456"],
    ["a legacy slug", "the-lighthouse-keepers-daughter-2026"],
    ["a typo", "90008"],
  ])("an id no film has (%s) is a 302 home", (_, id) => {
    expect(routeOf(`/film/${id}/`)).toEqual(redirect(302, "/"));
  });

  it("an unknown id's redirect home keeps the query string", () => {
    expect(routeOf("/film/no-such-film/?lang=all")).toEqual(redirect(302, "/?lang=all"));
  });

  it.each([
    [`/film/${CURRENT}/`],
    [`/film/${PREVIOUS}/`],
    [`/film/${CURRENT}`],
    [`/film/${CURRENT}/2026-11-20/`],
    ["/film/no-such-film/"],
  ])("with no document loaded, %s is unavailable: no film can be looked up", (url) => {
    expect(routeWithoutDocument(url)).toEqual({ kind: "unavailable" });
  });
});

describe("dated film addresses", () => {
  it("/film/<id>/<date>/ is a 301 to /film/<id>/", () => {
    expect(routeOf(`/film/${CURRENT}/2026-11-20/`)).toEqual(redirect(301, `/film/${CURRENT}/`));
  });

  it("/film/<previous id>/<date>/ goes to the current id in one hop", () => {
    expect(routeOf(`/film/${PREVIOUS}/2026-11-20/`)).toEqual(redirect(301, `/film/${CURRENT}/`));
  });

  it("/film/<id>/<date>/ keeps the query string", () => {
    expect(routeOf(`/film/${PREVIOUS}/2026-11-20/?lang=all`)).toEqual(
      redirect(301, `/film/${CURRENT}/?lang=all`),
    );
  });

  it("/film/<unknown id>/<date>/ is a 302 home", () => {
    expect(routeOf("/film/no-such-film/2026-11-20/")).toEqual(redirect(302, "/"));
  });

  it("/film/<id>/<date> without the slash goes to /film/<current>/ in one hop", () => {
    expect(routeOf(`/film/${PREVIOUS}/2026-11-20`)).toEqual(redirect(301, `/film/${CURRENT}/`));
  });
});

describe("/day/<date>/", () => {
  it("is a 301 to /?date=<date>", () => {
    expect(routeOf("/day/2026-11-30/")).toEqual(redirect(301, "/?date=2026-11-30"));
  });

  it("adds date to the query string it came with", () => {
    expect(target("/day/2026-11-30/?lang=all&seen=hide")).toEqual({
      status: 301,
      path: "/",
      hash: "",
      params: [
        ["date", "2026-11-30"],
        ["lang", "all"],
        ["seen", "hide"],
      ],
    });
  });

  it("the path's date replaces a date in the query string", () => {
    expect(target("/day/2026-11-30/?date=2026-12-01&lang=all")).toEqual({
      status: 301,
      path: "/",
      hash: "",
      params: [
        ["date", "2026-11-30"],
        ["lang", "all"],
      ],
    });
  });

  it("without the slash goes to /?date=<date> in one hop", () => {
    expect(routeOf("/day/2026-11-30")).toEqual(redirect(301, "/?date=2026-11-30"));
  });

  it("is not found when <date> isn't a date", () => {
    expect(routeOf("/day/tomorrow/")).toEqual({ kind: "notFound" });
    expect(routeOf("/day/2026-13-01/")).toEqual({ kind: "notFound" });
    expect(routeOf("/film/900001/2026-13-01/")).toEqual({ kind: "notFound" });
  });
});

describe("/cinema/<id>/…", () => {
  it.each([["/cinema/verdi/"], ["/cinema/verdi/2026-11-20/"], ["/cinema/verdi"]])(
    "%s is a 301 to /cinemas/#<id>",
    (url) => {
      expect(routeOf(url)).toEqual(redirect(301, "/cinemas/#verdi"));
    },
  );

  it("redirects an id the document doesn't have too: the page opens at the top", () => {
    expect(routeOf("/cinema/no-such-cinema/")).toEqual(redirect(301, "/cinemas/#no-such-cinema"));
  });

  it("keeps the query string, before the fragment", () => {
    expect(routeOf("/cinema/verdi/?lang=all")).toEqual(redirect(301, "/cinemas/?lang=all#verdi"));
  });

  it("is not found when <id> isn't a slug, so nothing arbitrary reaches Location", () => {
    expect(routeOf("/cinema/%3Cb%3EVerdi/")).toEqual({ kind: "notFound" });
  });
});

describe("trailing slash", () => {
  it.each([
    ["/cinemas", "/cinemas/"],
    ["/about", "/about/"],
    ["/privacy", "/privacy/"],
    [`/film/${CURRENT}`, `/film/${CURRENT}/`],
    [`/film/${ENDED}`, `/film/${ENDED}/`],
  ])("%s is a 301 to %s", (url, location) => {
    expect(routeOf(url)).toEqual(redirect(301, location));
  });

  it("keeps the query string", () => {
    expect(routeOf(`/film/${CURRENT}?lang=all`)).toEqual(
      redirect(301, `/film/${CURRENT}/?lang=all`),
    );
  });

  it("/film/<previous id> goes to the current id in one hop", () => {
    expect(routeOf(`/film/${PREVIOUS}`)).toEqual(redirect(301, `/film/${CURRENT}/`));
  });

  it("/film/<unknown id> is a 302 home", () => {
    expect(routeOf("/film/no-such-film")).toEqual(redirect(302, "/"));
  });
});

describe("not found", () => {
  it.each([
    ["/nope/"],
    ["/nope"],
    ["/films/"],
    ["/index.html"],
    ["/about/team/"],
    ["/cinemas/verdi/"],
    [`/film/${CURRENT}/2026-11-20/extra/`],
  ])("%s is not found", (url) => {
    expect(routeOf(url)).toEqual({ kind: "notFound" });
  });
});

describe("addresses that look like another origin", () => {
  it.each([["//evil.com/"], ["//evil.com"], ["/\\evil.com/"], ["/%2F%2Fevil.com/"]])(
    "%s is not found, not a redirect off the site",
    (url) => {
      expect(routeOf(url)).toEqual({ kind: "notFound" });
    },
  );
});

describe("with no document loaded", () => {
  it.each([
    ["/", "home"],
    ["/cinemas/", "cinemas"],
    ["/about/", "about"],
    ["/privacy/", "privacy"],
  ])("%s still routes to its page", (url, kind) => {
    expect(routeWithoutDocument(url)).toEqual({ kind });
  });
});
