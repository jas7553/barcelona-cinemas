import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import assets from "./assets.json" with { type: "json" };
import { errorPage } from "./pages.tsx";
import { respond } from "./respond.ts";
import { PRE_PAINT_SCRIPT } from "../shared/pre-paint.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);

function body(path: string): string {
  return respond({ method: "GET", path, rawQuery: "" }, NOW, DOC).body;
}

const PAGES = ["/", "/film/900008/", "/cinemas/", "/about/", "/privacy/", "/nope/"];

/** The `href`s of the header's and footer's links marked as the current page. */
function current(html: string): string[] {
  const chrome = [...html.matchAll(/<(header|footer)>.*?<\/\1>/gs)].map((m) => m[0]).join("");
  return [...chrome.matchAll(/<a href="([^"]*)" aria-current="page"/g)].map((m) => m[1] ?? "");
}

describe("every page", () => {
  it.each(PAGES)("%s links the hashed stylesheet and client script in its head", (path) => {
    const head = /<head>(.*)<\/head>/s.exec(body(path))?.[1] ?? "";
    expect(assets.script).toMatch(/^\/assets\/main\.\w+\.js$/);
    expect(assets.stylesheet).toMatch(/^\/assets\/site\.\w+\.css$/);
    expect(head).toContain(`<link rel="stylesheet" href="${assets.stylesheet}"/>`);
    for (const font of assets.fonts) {
      const preload = `<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin="anonymous"/>`;
      expect(head).toContain(preload);
      expect(head.indexOf(preload)).toBeLessThan(head.indexOf(assets.stylesheet));
    }
    expect(head).toContain(`<script type="module" src="${assets.script}"></script>`);
  });

  it.each(PAGES)("%s has no inline script or style but Home's pre-paint script", (path) => {
    expect(body(path).replace(`<script>${PRE_PAINT_SCRIPT}</script>`, "")).not.toMatch(
      /<script(?![^>]*\bsrc=)|<style|\sstyle=/,
    );
  });

  it.each(PAGES)("%s is English, titled, with one h1 and the landmarks", (path) => {
    const html = body(path);
    expect(html).toContain('<html lang="en">');
    expect(html).toMatch(/<title>[^<]*Barcelona This Week<\/title>/);
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"/>');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    for (const tag of ["<header>", "<nav ", "<main>", "<footer>"]) expect(html).toContain(tag);
  });
});

describe("the current page", () => {
  it.each([
    ["/", ["/"]],
    ["/cinemas/", ["/cinemas/"]],
    ["/about/", ["/about/"]],
    ["/privacy/", ["/privacy/"]],
    ["/film/900008/", []],
    ["/nope/", []],
  ])("on %s is marked on %j", (path, hrefs) => {
    expect(current(body(path))).toEqual(hrefs);
  });
});

describe("pages", () => {
  it.each([
    ["/", "185 342 500"],
    ["/film/900008/", "185 342 500"],
    ["/cinemas/", "92 154 185"],
  ])("%s offers posters at TMDb widths %s", (path, widths) => {
    const srcsets = [...body(path).matchAll(/srcset="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(srcsets.length).toBeGreaterThan(0);
    for (const srcset of srcsets) {
      expect([...srcset.matchAll(/ (\d+)w/g)].map((m) => m[1]).join(" ")).toBe(widths);
    }
  });

  it("Home gives high priority to its first poster, not to a placeholder before it", () => {
    const first = /data-film-card="([^"]*)"/.exec(body("/"))?.[1];
    const films = DOC.films.map((film) => {
      if (film.id !== first) return film;
      const rest = { ...film };
      delete rest.poster_path;
      return rest;
    });
    const html = respond({ method: "GET", path: "/", rawQuery: "" }, NOW, { ...DOC, films }).body;
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs[0]).toContain('fetchpriority="high"');
    expect(html.match(/fetchpriority="high"/g)).toHaveLength(1);
  });

  it("Home links a film it shows to its page", () => {
    expect(body("/")).toContain('href="/film/900008/"');
  });

  it("Home gives each card its folded search text, and its cast as a hidden line", () => {
    const [first] = DOC.films;
    if (!first) throw new Error("the fixture has no films");
    const film = {
      ...first,
      id: "x-film",
      title: "Dolor y Gloria",
      directors: ["Pedro Almodóvar"],
      cast: ["Penélope Cruz"],
    };
    const html = respond({ method: "GET", path: "/", rawQuery: "lang=all" }, NOW, {
      ...DOC,
      films: [film],
    }).body;
    expect(html).toContain('data-search="dolor y gloria pedro almodovar"');
    expect(html).toContain('data-search-cast="penelope cruz"');
    expect(html).toMatch(/<p class="card-meta" data-card-cast hidden><span class="label">Starring/);
    expect(html).toMatch(/<div class="search" role="search" data-scripted hidden>/);
  });

  it("titles a film page with the film", () => {
    expect(body("/film/900008/")).toContain("<title>Paper Moons | Barcelona This Week</title>");
  });

  it("escapes a film's text", () => {
    const film = { ...DOC.films[0], id: "x-film", title: "<b>Bold</b> & co", showings: [] };
    const doc = { ...DOC, films: [film] };
    const html = respond({ method: "GET", path: "/film/x-film/", rawQuery: "" }, NOW, doc).body;
    expect(html).toContain("&lt;b>Bold&lt;/b> &amp; co");
  });

  it("the 404 says so in a sentence and links home", () => {
    expect(body("/nope/")).toContain(
      `<h1>Nothing’s showing at this address.</h1><p><a href="/">Back to what’s showing</a></p>`,
    );
  });
});

describe("the error page", () => {
  const html = errorPage(assets);

  it("says what happened and links home", () => {
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain(
      `<h1>Something went wrong on our end.</h1><p class="lead">Try again in a minute.</p>`,
    );
    expect(html).toMatch(/<a href="\/">[^<]+<\/a>/);
  });

  it("is styled but runs no script", () => {
    expect(html).toContain(`href="${assets.stylesheet}"`);
    expect(html).not.toContain("<script");
  });
});
