// The shell every page shares (docs/brief.md, Pages: Every page; About).
import { type CheerioAPI, load } from "cheerio";
import { describe, expect, it } from "vitest";
import { buildFixture } from "../fixture/build.ts";
import assets from "./assets.json" with { type: "json" };
import { errorPage } from "./pages.tsx";
import { respond } from "./respond.ts";

const NOW = new Date("2026-11-23T18:00:00+01:00");
const DOC = buildFixture(NOW);
// The fixture's latest checked_at is 16:30 Madrid; its generated_at, 17:00.
const UPDATED = "Updated today, 16:30";
const TMDB_NOTICE = "This product uses the TMDB API but is not endorsed or certified by TMDB.";

const PAGES = ["/", "/film/900008/", "/cinemas/", "/about/", "/privacy/", "/nope/"];

function page(path: string, doc = DOC): CheerioAPI {
  return load(respond({ method: "GET", path, rawQuery: "" }, NOW, doc).body);
}

const text = (s: string) => s.replace(/\s+/g, " ").trim();

/** aria-label, else the text outside aria-hidden parts. */
function accessibleName(el: ReturnType<CheerioAPI>): string {
  const label = el.attr("aria-label");
  if (label !== undefined) return text(label);
  const copy = el.clone();
  copy.find('[aria-hidden="true"]').remove();
  return text(copy.text());
}

function links($: CheerioAPI, scope: string): [string, string | undefined][] {
  return $(`${scope} a`)
    .toArray()
    .map((a) => [text($(a).text()), $(a).attr("href")]);
}

const SHELLS: [string, () => CheerioAPI][] = [
  ...PAGES.map((path): [string, () => CheerioAPI] => [path, () => page(path)]),
  ["the error page", () => load(errorPage(assets))],
];

describe.each(SHELLS)("%s", (_name, get) => {
  it("links an SVG icon and an Apple touch icon in its head", () => {
    const $ = get();
    expect($('head link[rel~="icon"][type="image/svg+xml"]').attr("href")).toMatch(/\.svg$/);
    expect($('head link[rel="apple-touch-icon"]').attr("href")).toMatch(/\.png$/);
  });

  it("starts the header with the logo: a home link named for the site, with an octagon", () => {
    const logo = get()("header a").first();
    expect(logo.attr("href")).toBe("/");
    expect(accessibleName(logo)).toBe("Barcelona This Week");
    expect(logo.find('svg[aria-hidden="true"]')).toHaveLength(1);
  });

  it("has Films and Cinemas in the header's nav", () => {
    expect(links(get(), "header nav")).toEqual([
      ["Films", "/"],
      ["Cinemas", "/cinemas/"],
    ]);
  });

  it("has About and Privacy in the footer, and its line of humor", () => {
    const $ = get();
    expect(links($, "footer")).toEqual(
      expect.arrayContaining([
        ["About", "/about/"],
        ["Privacy", "/privacy/"],
      ]),
    );
    expect(text($("footer").text())).toContain("Popcorn not included");
  });

  it("has no contact link", () => {
    expect(get()('a[href^="mailto:"], a[href^="tel:"]')).toHaveLength(0);
  });

  it("sets its own copy with curly quotes and apostrophes", () => {
    const $ = get();
    $("[data-film-text], script, style, noscript").remove();
    expect(text($("body").text())).not.toMatch(/['"]/);
  });
});

describe("the current link", () => {
  const current = ($: CheerioAPI) =>
    $("header [aria-current], footer [aria-current]")
      .toArray()
      .map((a) => [text($(a).text()), $(a).attr("aria-current")]);

  it.each([
    ["/", "Films"],
    ["/cinemas/", "Cinemas"],
    ["/about/", "About"],
    ["/privacy/", "Privacy"],
  ])("on %s is %s, the page itself", (path, label) => {
    expect(current(page(path))).toEqual([[label, "page"]]);
  });

  it("on a film page is Films, the section it's in", () => {
    expect(current(page("/film/900008/"))).toEqual([["Films", "true"]]);
  });

  it("isn't on the 404 or the error page", () => {
    expect(current(page("/nope/"))).toEqual([]);
    expect(current(load(errorPage(assets)))).toEqual([]);
  });
});

describe("the footer's Updated line", () => {
  it.each(PAGES)("on %s is the latest checked_at, not generated_at", (path) => {
    const footer = text(page(path)("footer").text());
    expect(footer).toContain(UPDATED);
    expect(footer).not.toContain("17:00");
  });

  it("isn't drawn when no cinema has been checked", () => {
    const cinemas = DOC.cinemas.map((cinema) => {
      const unchecked = { ...cinema };
      delete unchecked.checked_at;
      return unchecked;
    });
    const doc = { ...DOC, cinemas };
    expect(text(page("/about/", doc)("footer").text())).not.toContain("Updated");
  });

  it("isn't drawn before any document has loaded", () => {
    const response = respond({ method: "GET", path: "/about/", rawQuery: "" }, NOW, undefined);
    expect(response.status).toBe(200);
    expect(text(load(response.body)("footer").text())).not.toContain("Updated");
  });

  it("isn't on the static error page", () => {
    expect(text(load(errorPage(assets))("footer").text())).not.toContain("Updated");
  });
});

describe("the TMDb credit", () => {
  const credit = ($: CheerioAPI) => ({
    notice: text($("body").text()).includes(TMDB_NOTICE),
    logo:
      $('img[alt*="TMDB" i], svg[role="img"][aria-label*="TMDB" i]').filter(
        (_, el) => text($(el).attr("alt") ?? $(el).attr("aria-label") ?? "").length > 0,
      ).length > 0,
  });

  it("About carries TMDb's notice and its logo, with alt text", () => {
    expect(credit(page("/about/"))).toEqual({ notice: true, logo: true });
  });

  it.each(PAGES.filter((p) => p !== "/about/"))("%s doesn't", (path) => {
    expect(credit(page(path))).toEqual({ notice: false, logo: false });
  });

  it("the error page doesn't", () => {
    expect(credit(load(errorPage(assets)))).toEqual({ notice: false, logo: false });
  });
});

describe("About", () => {
  it("is titled About and split into sections", () => {
    const $ = page("/about/");
    expect(text($("main h1").text())).toBe("About");
    expect($("main h2").length).toBeGreaterThanOrEqual(1);
  });

  it("never explains how showtimes are collected, or hedges them", () => {
    expect(text(page("/about/")("main").text())).not.toMatch(
      /scrap|crawl|websites?|sources?|collect|gather|fetch|updated every|times can change/i,
    );
  });
});

describe("Privacy", () => {
  it("is titled Privacy and has a button to forget what's kept", () => {
    const $ = page("/privacy/");
    expect(text($("main h1").text())).toBe("Privacy");
    const forget = $("main button").filter((_, el) => /forget/i.test($(el).text()));
    expect(forget).toHaveLength(1);
    expect(forget.attr("type")).toBe("button");
  });
});

describe("repeated icons", () => {
  it.each(["/", "/film/900008/", "/cinemas/"])(
    "on %s are drawn once, in a hidden sprite first in the body, and used by reference",
    (path) => {
      const $ = page(path);
      const sprite = $(".icon-sprite");
      expect(sprite).toHaveLength(1);
      expect(sprite.attr("aria-hidden")).toBe("true");
      expect($("body").children().first().is(sprite)).toBe(true);
      const ids = sprite
        .find("symbol")
        .toArray()
        .map((s) => `#${$(s).attr("id")}`);
      const icons = $("svg.line-icon, svg.octagon").toArray();
      expect(icons.length).toBeGreaterThan(0);
      const hrefs = icons.map((icon) => {
        const use = $(icon).children();
        expect(use).toHaveLength(1);
        expect(use.is("use")).toBe(true);
        return use.attr("href");
      });
      // Every symbol is used and every use has its symbol, once.
      expect(new Set(ids).size).toBe(ids.length);
      expect(new Set(hrefs)).toEqual(new Set(ids));
    },
  );

  it("keep their names and boxes on the outer <svg>", () => {
    const $ = page("/");
    const external = $("svg[data-external-icon]").first();
    expect(external.attr("role")).toBe("img");
    expect(external.attr("aria-label")).toBe("opens another site");
    expect(external.attr("viewBox")).toBe("0 0 24 24");
    expect(external.attr("width")).toBe("24");
    expect($('svg.octagon[aria-hidden="true"][width="28"] > use')).not.toHaveLength(0);
  });

  it("leave a page that draws none without a sprite", () => {
    expect(page("/about/")(".icon-sprite")).toHaveLength(0);
  });
});
