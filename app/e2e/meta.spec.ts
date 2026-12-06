// Each page check, run on the home page broken to break its rule (break.ts), must fail.
// The flow checks prove the same in their own specs: cls.spec.ts, scroll.spec.ts and
// bfcache.spec.ts.
import type { Page } from "@playwright/test";
import { checkAxe } from "./checks/axe.ts";
import { watchConsole } from "./checks/console.ts";
import { watchCsp } from "./checks/csp.ts";
import { checkExternalLinks } from "./checks/external-links.ts";
import { checkFocus } from "./checks/focus.ts";
import { checkHtml } from "./checks/html.ts";
import { checkNoJs } from "./checks/no-js.ts";
import { watchNetwork } from "./checks/network.ts";
import { checkNoOverflow } from "./checks/overflow.ts";
import { checkNoSeparators } from "./checks/separators.ts";
import { checkTapTargets } from "./checks/tap-targets.ts";
import { checkTimes } from "./checks/times.ts";
import { checkSurfaces, checkTypeFamilies } from "./checks/visual.ts";
import { type Breakage, breakHome, broken } from "./break.ts";
import { expect, test } from "./fixtures.ts";
import { PAGES, type PageEntry } from "./pages.ts";
import { VIEWPORTS, contextFor } from "./viewports.ts";

const phone = VIEWPORTS[0];
if (!phone) throw new Error("no viewports");
test.use(contextFor(phone));

const HOME = PAGES.find((p) => p.page === "home" && p.state === "default");
if (!HOME) throw new Error("no default home page in the registry");

const OFF_TOKEN: Breakage = { rootClass: "off-token" };
const TMDB = 'href="https://www.themoviedb.org/"';
const ICON =
  'viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><path d="M5 11 11 5M6 5h5v5" /></svg>';
const showing = (inner: string) =>
  `<ul class="showings" role="list"><li data-showing>${inner} Verdi</li></ul>`;
const booking = (time: string) =>
  `<a data-booking href="https://tickets.example/1"><time datetime="2026-11-28T21:30">${time}</time></a>`;

const pageChecks: [string, Breakage, (page: Page) => Promise<void>, ...RegExp[]][] = [
  [
    "overflow",
    { html: '<p class="too-wide">Wider than a phone.</p>' },
    checkNoOverflow,
    /horizontal overflow/,
  ],
  [
    "overflow-clipped",
    { html: '<p class="too-wide">The root clips this.</p>', rootClass: "clip-root" },
    checkNoOverflow,
    /too-wide.*spans/,
  ],
  [
    "sideways-scroll",
    {
      html: '<div class="small-scroller"><p class="wider">Wider than its box.</p></div><div class="scroller"><p class="too-wide">Wider than a phone.</p></div>',
    },
    checkNoOverflow,
    /class="small-scroller".*scrolls sideways/,
    /class="too-wide".*spans/,
  ],
  [
    "small-target",
    { html: '<ul><li><a class="tiny" href="/">Home</a></li></ul>' },
    checkTapTargets,
    /targets under 44×44/,
  ],
  ["no-arrow", { html: `<p><a class="button" ${TMDB}>TMDb</a></p>` }, checkExternalLinks, /no ↗/],
  [
    "stray-place",
    {
      html: '<p><a class="button" data-place href="https://www.google.com/maps/search/?api=1&amp;query=Verdi">Verdi</a></p>',
    },
    checkExternalLinks,
    /data-place outside a showing/,
  ],
  [
    "icon-not-last",
    {
      html: `<p><a class="button" ${TMDB}><svg data-external-icon role="img" aria-label="external site" ${ICON} TMDb</a></p>`,
    },
    checkExternalLinks,
    /data-external-icon isn't the link's last child/,
  ],
  [
    "unnamed-icon",
    {
      html: `<p><a class="button" ${TMDB}>TMDb <svg data-external-icon aria-hidden="true" ${ICON}</a></p>`,
    },
    checkExternalLinks,
    /data-external-icon without role="img" and a name/,
  ],
  ["separator", { html: "<p>Drama · 2h 10m</p>" }, checkNoSeparators, /Drama · 2h/],
  ["twelve-hour", { html: showing(booking("9:30 PM")) }, checkTimes, /not HH:MM/],
  [
    "clock-text",
    { html: `<p>Doors open at 9:30.</p><div data-film-text>${showing(booking("21:30"))}</div>` },
    checkTimes,
    /"9:30"/,
    /data-film-text around a showing/,
  ],
  [
    "no-focus-ring",
    { html: '<p><a class="button no-ring" href="/about/">About</a></p>' },
    checkFocus,
    /no visible outline on focus: <a class="button no-ring"/,
  ],
  [
    "tab-order",
    { html: '<p><a class="button" href="/about/" tabindex="1">About</a></p>' },
    checkFocus,
    /a positive tabindex/,
    /Tab went back up the page/,
  ],
  [
    "clipped-ring",
    {
      html: '<p class="flush"><a href="/">Corner</a><a href="/cinemas/">Touching</a></p>',
      top: true,
    },
    checkFocus,
    /focus ring past the page's top or left edge: <a href="\/">/,
    /focus ring over <a href="\/cinemas\/">Touching/,
  ],
  [
    "off-token",
    OFF_TOKEN,
    checkFocus,
    /focus ring isn't Ink \(rgb\(28, 33, 38\)\) but rgb\(176, 60, 39\)/,
  ],
  [
    "off-token",
    OFF_TOKEN,
    checkSurfaces,
    /page background is rgb\(255, 255, 255\)/,
    /header background/,
  ],
  [
    "axe",
    { html: '<p class="faint">This text is too faint to read.</p>' },
    checkAxe,
    /color-contrast/,
  ],
];

async function failureOf(check: Promise<void>): Promise<string> {
  return check.then(
    () => "passed",
    (error: unknown) => String(error),
  );
}

for (const [name, breakage, check, ...failures] of pageChecks) {
  test(`${check.name} fails on a page broken by ${name}`, async ({ page }) => {
    await breakHome(page, breakage);
    await page.goto("/");
    const failure = await failureOf(check(page));
    for (const expected of failures) expect(failure).toMatch(expected);
  });
}

test("checkTypeFamilies fails on a page broken by off-token", async ({ page }) => {
  await breakHome(page, OFF_TOKEN);
  await page.goto("/");
  const failure = await failureOf(checkTypeFamilies(page, true));
  expect(failure).toMatch(/the body is in Georgia, not Schibsted Grotesk/);
  expect(failure).toMatch(/the page title is in Georgia, not Newsreader/);
});

test("checkTypeFamilies fails on a site page title that isn't sans", async ({ page }) => {
  await breakHome(page, OFF_TOKEN);
  await page.goto("/");
  const failure = await failureOf(checkTypeFamilies(page, false));
  expect(failure).toMatch(/the page title is in Georgia, not Schibsted Grotesk/);
});

test("the separator check passes the Catalan punt volat", async ({ page }) => {
  await breakHome(page, { html: '<p lang="ca">Col·lecció d’il·lusions</p>' });
  await page.goto("/");
  await expect(page.getByText("Col·lecció d’il·lusions")).toBeVisible();
  await checkNoSeparators(page);
});

test("the times check skips clock-like film text", async ({ page }) => {
  await breakHome(page, { html: "<h2 data-film-text>3:10 to Yuma</h2>" });
  await page.goto("/");
  await expect(page.locator("[data-film-text]", { hasText: "3:10 to Yuma" })).toBeVisible();
  await checkTimes(page);
});

test("checkHtml fails on a page with an id used twice", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const twice = broken(html, { html: '<p id="twice">One id.</p><p id="twice">Used twice.</p>' });
  await expect(checkHtml(twice)).rejects.toThrow(/invalid HTML/);
});

test("the network check fails on a third-party image", async ({ page, baseURL }) => {
  const network = await watchNetwork(page, new URL(baseURL ?? "").origin);
  await breakHome(page, {
    html: '<img src="https://example.com/pixel.png" alt="A pixel" width="10" height="10" />',
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(() => {
    network.check();
  }).toThrow(/not allowed: https:\/\/example\.com\/pixel\.png/);
});

test("the CSP check fails on an inline script", async ({ page }) => {
  const csp = await watchCsp(page);
  await breakHome(page, { html: "<script>document.title = 'inline';</script>" });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(() => {
    csp.check();
  }).toThrow(/script-src-elem blocked inline/);
});

test("the CSP check fails on a page served without a policy", async ({ page }) => {
  const csp = await watchCsp(page);
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-security-policy"];
      await route.fulfill({ response, headers });
    },
  );
  await page.goto("/");
  expect(() => {
    csp.check();
  }).toThrow(/no Content-Security-Policy header/);
});

test("the console check fails on an error in the console", async ({ page }) => {
  const consoleErrors = watchConsole(page);
  await page.goto("/");
  await page.evaluate(() => {
    console.error("an error in the console");
  });
  expect(() => {
    consoleErrors.check();
  }).toThrow(/an error in the console/);
});

test.describe("with JavaScript on", () => {
  test("the no-JS check fails, since the noscript submit button never shows", async ({ page }) => {
    await expect(checkNoJs(page, HOME)).rejects.toThrow(/<noscript> submit button/);
  });
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  const listings: PageEntry = { ...HOME, noJs: { listings: true, filterForm: false } };

  test("the no-JS check fails on a showing without a time link", async ({ page }) => {
    await breakHome(page, {
      html: showing(
        '<a data-place href="https://www.google.com/maps/search/?api=1&amp;query=Verdi">Verdi</a> <time datetime="2026-11-28T21:30">21:30</time>',
      ),
    });
    await expect(checkNoJs(page, listings)).rejects.toThrow(/a showing without a time link/);
  });

  test("the no-JS check fails on a dead link", async ({ page }) => {
    await breakHome(page, { html: '<p><a href="/no-such-page/">No such page</a></p>' });
    await expect(
      checkNoJs(page, { ...HOME, noJs: { listings: false, filterForm: false } }),
    ).rejects.toThrow(/link to \S+\/no-such-page\/ answered 404/);
  });
});
