import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import type { Listings } from "../shared/listings.ts";
import assets from "./assets.json" with { type: "json" };
import { aboutPage, errorPage, privacyPage } from "./pages.tsx";
import { respond, type RenderResponse } from "./respond.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);
const HTML = "text/html; charset=utf-8";

function send(method: string, url: string, doc: Listings | undefined) {
  const [path = "", rawQuery = ""] = url.split("?");
  return respond({ method, path, rawQuery }, NOW, doc);
}

function get(url: string) {
  return send("GET", url, DOC);
}

/** A header's value, by case-insensitive name; header names are unique ignoring case. */
function header(response: RenderResponse, name: string): string | undefined {
  const matches = Object.entries(response.headers).filter(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  );
  expect(matches.length).toBeLessThanOrEqual(1);
  return matches[0]?.[1];
}

describe("pages", () => {
  it.each([["/"], ["/cinemas/"], ["/about/"], ["/privacy/"], ["/film/900008/"]])(
    "%s is a 200 HTML document, not cached",
    (url) => {
      const response = get(url);
      expect(response.status).toBe(200);
      expect(header(response, "content-type")).toBe(HTML);
      expect(header(response, "cache-control")).toBe("no-cache");
      expect(response.body).toMatch(/^<!doctype html>/i);
    },
  );

  it("each page is its own: Home, Cinemas, About and Privacy differ", () => {
    const bodies = ["/", "/cinemas/", "/about/", "/privacy/"].map((url) => get(url).body);
    expect(new Set(bodies).size).toBe(bodies.length);
  });

  it("the film page names its film", () => {
    expect(get("/film/900008/").body).toContain("Paper Moons");
  });

  it("an ended film's page renders", () => {
    const response = get("/film/900009/");
    expect(response.status).toBe(200);
    expect(response.body).toContain("The Winter Ferry");
  });

  it("the Cinemas page has an anchor for every cinema, its id", () => {
    const body = get("/cinemas/").body;
    expect(DOC.cinemas).toHaveLength(19);
    for (const cinema of DOC.cinemas) expect(body).toContain(`id="${cinema.id}"`);
  });

  it("a query string doesn't change the status", () => {
    expect(get("/?lang=all&sort=popular&seen=hide").status).toBe(200);
    expect(get("/film/900008/?lang=all").status).toBe(200);
  });
});

describe("not found", () => {
  it("is a 404 HTML document, not cached, with a link home", () => {
    const response = get("/nope/");
    expect(response.status).toBe(404);
    expect(header(response, "content-type")).toBe(HTML);
    expect(header(response, "cache-control")).toBe("no-cache");
    expect(response.body).toMatch(/^<!doctype html>/i);
    expect(response.body).toMatch(/<a\b[^>]*\bhref="\/"/);
  });
});

describe("redirects", () => {
  it("a 301 carries Location and may be cached for an hour", () => {
    const response = get("/film/paper-moons/");
    expect(response.status).toBe(301);
    expect(header(response, "location")).toBe("/film/900008/");
    expect(header(response, "cache-control")).toBe("max-age=3600");
  });

  it("a 302 carries Location and is not cached", () => {
    const response = get("/film/no-such-film/");
    expect(response.status).toBe(302);
    expect(header(response, "location")).toBe("/");
    expect(header(response, "cache-control")).toBe("no-cache");
  });

  it("the raw query (no leading ?) reaches the redirect", () => {
    const response = respond(
      { method: "GET", path: "/film/paper-moons/", rawQuery: "lang=all" },
      NOW,
      DOC,
    );
    expect(header(response, "location")).toBe("/film/900008/?lang=all");
  });
});

describe("methods", () => {
  it.each([["/"], ["/film/900008/"], ["/film/paper-moons/"], ["/film/no-such-film/"], ["/nope/"]])(
    "HEAD %s has GET's status and headers and an empty body",
    (url) => {
      const head = send("HEAD", url, DOC);
      const full = get(url);
      expect(head.status).toBe(full.status);
      expect(head.headers).toEqual(full.headers);
      expect(head.body).toBe("");
    },
  );

  it.each([["POST"], ["PUT"], ["DELETE"], ["PATCH"], ["OPTIONS"]])(
    "%s is a 405 with Allow: GET, HEAD",
    (method) => {
      const response = send(method, "/", DOC);
      expect(response.status).toBe(405);
      expect(header(response, "allow")).toBe("GET, HEAD");
    },
  );

  it("the method is checked before the path: POST to an unknown path is a 405", () => {
    expect(send("POST", "/nope/", DOC).status).toBe(405);
  });
});

describe("with no document loaded", () => {
  it.each([["/"], ["/cinemas/"], ["/film/900008/"], ["/film/paper-moons/"], ["/film/900008"]])(
    "%s is a 503 with the error page, not stored",
    (url) => {
      const response = send("GET", url, undefined);
      expect(response.status).toBe(503);
      expect(header(response, "content-type")).toBe(HTML);
      expect(header(response, "cache-control")).toBe("no-store");
      expect(response.body).toBe(errorPage(assets));
    },
  );

  it.each([
    ["/about/", aboutPage],
    ["/privacy/", privacyPage],
  ])("%s still renders its 200 page, without the Updated line", (url, page) => {
    const response = send("GET", url, undefined);
    expect(response.status).toBe(200);
    expect(response.body).toBe(page(assets, undefined));
  });

  it.each([["/day/2026-11-30/"], ["/cinema/verdi/"], ["/about"]])(
    "%s still redirects as it does with one",
    (url) => {
      expect(send("GET", url, undefined)).toEqual(get(url));
    },
  );

  it("an unknown address is still a 404, and POST a 405", () => {
    expect(send("GET", "/nope/", undefined).status).toBe(404);
    expect(send("POST", "/", undefined).status).toBe(405);
  });

  it("HEAD / is a 503 with an empty body", () => {
    const response = send("HEAD", "/", undefined);
    expect(response.status).toBe(503);
    expect(response.body).toBe("");
  });
});

// Safari asks for these on every visit, whatever the page's <head> links.
describe("icons", () => {
  const ICONS = ["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"];

  /** An image here, or a redirect to one among the built assets. */
  function expectIcon(response: RenderResponse) {
    if (response.status >= 300 && response.status < 400) {
      expect(header(response, "location")).toMatch(/^\/assets\/[\w.-]+\.(?:ico|png)$/);
      return;
    }
    expect(response.status).toBe(200);
    expect(header(response, "content-type")).toMatch(/^image\//);
  }

  it.each(ICONS)("GET %s is an image, not the 404 page", (url) => {
    const response = get(url);
    expectIcon(response);
    if (response.status === 200) expect(response.body.length).toBeGreaterThan(0);
  });

  it.each(ICONS)("HEAD %s answers as GET does, with an empty body", (url) => {
    const response = send("HEAD", url, DOC);
    expectIcon(response);
    expect(response.body).toBe("");
  });

  it.each(ICONS)("%s is served before any document has loaded", (url) => {
    expectIcon(send("GET", url, undefined));
  });
});
