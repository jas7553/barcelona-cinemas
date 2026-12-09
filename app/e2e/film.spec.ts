// The film page's own flows (brief: Film page, Data rules, States and edge cases; docs/plan.md
// §3 decisions 9 and 13, §7.2). Every page × state check is in pages.spec.ts.
import type { Locator, Page } from "@playwright/test";
import {
  DUBBED,
  ENDED,
  MORE_SHOWINGS,
  SHOWING_AT,
  SHOW_ALL,
  ENGLISH,
  LANGUAGE,
  dayLabel,
  showingName,
} from "../domain/film/copy.ts";
import { AFTER_MIDNIGHT } from "../domain/home/copy.ts";
import { filmView } from "../domain/film/view.ts";
import { mapsUrl } from "../domain/maps.ts";
import { buildFixture } from "../fixture/build.ts";
import type { Cinema, Film } from "../shared/listings.ts";
import { addDays } from "../shared/madrid.ts";
import { SEEN_KEY, SEEN_TIPS } from "../shared/seen.ts";
import { WEBKIT, expect, test } from "./fixtures.ts";
import { BOOKING, FILM_CARD, FILM_DAY, PLACE, SHOWING } from "./markers.ts";
import { PAGES, type PageEntry, TODAY } from "./pages.ts";
import { VIEWPORTS, contextFor } from "./viewports.ts";

const DOC = buildFixture(new Date());

function filmOf(id: string): Film {
  const film = DOC.films.find((f) => f.id === id);
  if (!film) throw new Error(`no film ${id} in the fixture`);
  return film;
}

function cinemaOf(id: string): Cinema {
  const cinema = DOC.cinemas.find((c) => c.id === id);
  if (!cinema) throw new Error(`no cinema ${id} in the fixture`);
  return cinema;
}

function entry(state: string): PageEntry {
  const found = PAGES.find((p) => p.page === "film" && p.state === state);
  if (!found) throw new Error(`no film/${state} in pages.ts`);
  return found;
}

function day(page: Page, offset: number): Locator {
  return page.locator(`[${FILM_DAY}="${addDays(TODAY, offset)}"]`);
}

/** The cinema id of each visible showing, by its place link, in page order. */
async function visibleShowingCinemas(page: Page): Promise<string[]> {
  const hrefs = await page.evaluate(
    ([showing, place]) =>
      [...document.querySelectorAll(`[${showing}]`)]
        .filter((s) => s.checkVisibility())
        .map((s) => s.querySelector<HTMLAnchorElement>(`a[${place}]`)?.href ?? ""),
    [SHOWING, PLACE] as const,
  );
  const byUrl = new Map(DOC.cinemas.map((c) => [new URL(mapsUrl(c)).href, c.id]));
  return hrefs.map((href) => byUrl.get(href) ?? `unknown place link ${href}`);
}

function showingAt(page: Page): Locator {
  return page.getByRole("group", { name: SHOWING_AT });
}

/** The cinema filter's toggles: every button in it with a pressed state. */
function toggles(page: Page): Locator {
  return showingAt(page).locator("button[aria-pressed]");
}

/** Each toggle's words, without its icon's letters, in order; or only the pressed ones. */
function toggleNames(page: Page, onlyPressed = false): Promise<string[]> {
  return toggles(page).evaluateAll(
    (buttons, only) =>
      buttons
        .filter((b) => !only || b.getAttribute("aria-pressed") === "true")
        .map((b) => {
          const words = b.cloneNode(true) as Element;
          words.querySelectorAll("svg, [aria-hidden=true]").forEach((el) => {
            el.remove();
          });
          return words.textContent.trim();
        }),
    onlyPressed,
  );
}

function tap(page: Page, name: string): Promise<void> {
  return showingAt(page).getByRole("button", { name, exact: true }).click();
}

function seenToggle(page: Page, film: Film): Locator {
  return page
    .locator(`[${FILM_CARD}="${film.id}"]`)
    .getByRole("button", { name: `Seen: ${film.title}` });
}

function posterOpacity(page: Page): Promise<string> {
  return page
    .getByRole("main")
    .locator(".poster img")
    .evaluate((img) => getComputedStyle(img).opacity);
}

const LIGHTHOUSE = filmOf("900001");
const STARFALL = filmOf("900010");

test.describe("details (brief, Film page)", () => {
  test("poster, title, director, rating, runtime, genres, tagline, synopsis, cast and links", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LIGHTHOUSE.title);
    const main = page.getByRole("main");
    await expect(main.locator(`img[src*="${LIGHTHOUSE.poster_path ?? ""}"]`)).toBeVisible();
    for (const text of [
      ...(LIGHTHOUSE.directors ?? []),
      ...(LIGHTHOUSE.cast ?? []),
      ...(LIGHTHOUSE.genres ?? []),
      LIGHTHOUSE.tagline ?? "",
      LIGHTHOUSE.synopsis ?? "",
      "TMDb 7.4",
      "1h 52m",
    ]) {
      await expect(main.getByText(text).first(), text).toBeVisible();
    }
    await expect(main.getByRole("link", { name: /^Trailer\b/ })).toHaveAttribute(
      "href",
      new RegExp(
        `^https://(www\\.)?(youtube\\.com|youtu\\.be)/.*${LIGHTHOUSE.trailer_youtube_key ?? ""}`,
      ),
    );
    await expect(main.getByRole("link", { name: /^IMDb\b/ })).toHaveAttribute(
      "href",
      "https://www.imdb.com/title/tt9000001/",
    );
    await expect(main.getByRole("link", { name: /^Letterboxd\b/ })).toHaveAttribute(
      "href",
      "https://letterboxd.com/tmdb/900001/",
    );
  });

  test("the synopsis and tagline at body size; credit roles in label caps (brief, Type)", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    const main = page.getByRole("main");
    for (const text of [LIGHTHOUSE.synopsis ?? "", LIGHTHOUSE.tagline ?? ""]) {
      await expect(main.getByText(text)).toHaveCSS("font-size", "16px");
    }
    for (const role of ["Directed by", "Starring"]) {
      await expect(main.getByText(role, { exact: true })).toHaveCSS("text-transform", "uppercase");
    }
  });

  test(
    "the seen toggle marks the film seen on the device, through a reload, Home and Back",
    WEBKIT,
    async ({ page, browserName }) => {
      await page.goto(entry("default").path);
      const toggle = seenToggle(page, LIGHTHOUSE);
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await expect(toggle).toHaveAttribute("title", SEEN_TIPS.off);
      expect(await posterOpacity(page)).toBe("1");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      // It says what it did: the poster fades, as a seen film's does on Home, and the tip changes.
      await expect(toggle).toHaveAttribute("title", SEEN_TIPS.on);
      await expect.poll(() => posterOpacity(page)).not.toBe("1");
      expect(await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY)).toBe(
        JSON.stringify([LIGHTHOUSE.id]),
      );
      await page.reload();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");

      await page.goto("/");
      const card = page.locator(`[${FILM_CARD}="${LIGHTHOUSE.id}"]`).getByRole("button");
      await expect(card).toHaveAttribute("aria-pressed", "true");
      await card.click();
      await expect(card).toHaveAttribute("aria-pressed", "false");
      if (browserName === "chromium") {
        // Back from the bfcache shows the change made since.
        await page.goBack({ waitUntil: "commit" });
        await expect(toggle).toHaveAttribute("aria-pressed", "false");
      }
    },
  );
});

test.describe("showtimes (brief, Film page and Data rules)", () => {
  test("time links are named for the time, cinema, day and where they go (plan §7.2)", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    const tomorrow = addDays(TODAY, 1);
    const balmes = cinemaOf("balmes");
    const verdi = cinemaOf("verdi");
    const row = day(page, 1);

    const booked = row.getByRole("link", {
      name: showingName({
        time: "21:00",
        afterMidnight: false,
        cinemaName: balmes.name,
        day: dayLabel(tomorrow, TODAY),
        booking: true,
      }),
      exact: true,
    });
    const listing = LIGHTHOUSE.showings.find(
      (s) => s.cinema_id === "balmes" && s.starts_at.startsWith(`${tomorrow}T21:00`),
    );
    await expect(booked).toHaveAttribute("href", listing?.booking_url ?? "no booking URL");
    await expect(booked).toHaveAttribute(BOOKING, "");
    await expect(booked.locator("time")).toHaveText("21:00");

    // No booking URL: the cinema's site, with ↗ (checks/external-links.ts holds every link to it).
    const siteOnly = row.getByRole("link", {
      name: showingName({
        time: "20:59",
        afterMidnight: false,
        cinemaName: verdi.name,
        day: dayLabel(tomorrow, TODAY),
        booking: false,
      }),
      exact: true,
    });
    await expect(siteOnly).toHaveAttribute("href", verdi.website_url);
    await expect(siteOnly).not.toHaveAttribute(BOOKING);
  });

  test("each showing's cinema icon and short name open its Google Maps place, with no arrow", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    const showings = await page.evaluate(
      ([showing, place]) =>
        [...document.querySelectorAll(`[${showing}]`)].map((s) => {
          const links = [...s.querySelectorAll<HTMLAnchorElement>(`a[${place}]`)];
          return {
            hrefs: [...new Set(links.map((a) => a.href))],
            texts: links.map((a) => a.textContent.trim()).filter((t) => t !== ""),
            icon: links.some((a) => a.querySelector("svg") !== null),
          };
        }),
      [SHOWING, PLACE] as const,
    );
    expect(showings.length).toBeGreaterThan(0);
    for (const s of showings) {
      const cinema = DOC.cinemas.find((c) => s.hrefs[0] === new URL(mapsUrl(c)).href);
      expect(s.hrefs, "one place link target per showing").toHaveLength(1);
      expect(cinema, `a cinema's place page: ${s.hrefs[0] ?? "none"}`).toBeDefined();
      expect(s.texts).toContain(cinema?.short_name);
      expect(s.icon, "the icon is in a place link").toBe(true);
    }
  });

  test("an after-midnight showing sits last in the previous day's row, marked (plan §3 #9)", async ({
    page,
  }) => {
    await page.goto(entry("after-midnight").path);
    // Four days on: 22:00, then 05:59 on the next calendar date.
    const row = day(page, 4);
    await expect(row.locator(`[${SHOWING}] time`)).toHaveText(["22:00", "05:59"]);
    await expect(row.locator(`[${SHOWING}]`).nth(1)).toContainText(AFTER_MIDNIGHT);
    await expect(row.locator(`[${SHOWING}]`).nth(0)).not.toContainText(AFTER_MIDNIGHT);
    await expect(
      row.getByRole("link", {
        name: showingName({
          time: "05:59",
          afterMidnight: true,
          cinemaName: cinemaOf("phenomena").name,
          day: dayLabel(addDays(TODAY, 4), TODAY),
          booking: false,
        }),
        exact: true,
      }),
    ).toBeVisible();
  });

  test("the first partly published day gets the note, and no other (plan §3 #13)", async ({
    page,
  }) => {
    await page.goto(entry("many-cinemas").path);
    // Maldà, with full coverage, publishes through day 2.
    await expect(day(page, 2)).toBeVisible();
    await expect(day(page, 2)).not.toContainText(MORE_SHOWINGS);
    await expect(day(page, 3).getByText(MORE_SHOWINGS)).toBeVisible();
    // Later days are partly published too; their notes are drawn, then hidden.
    expect(await page.getByText(MORE_SHOWINGS).count()).toBeGreaterThan(1);
    await expect(page.getByText(MORE_SHOWINGS).filter({ visible: true })).toHaveCount(1);
  });
});

test.describe("language (brief, Data rules: the film page follows the choice)", () => {
  test("the header's choice says what English hides, and shows it", async ({ page }) => {
    await page.goto(entry("hiding-note").path);
    const diagonalMar = "diagonal-mar";
    expect(await visibleShowingCinemas(page)).not.toContain(diagonalMar);
    const choice = page.getByRole("navigation", { name: LANGUAGE });
    await expect(choice.getByRole("link", { name: ENGLISH })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const all = choice.getByRole("link", { name: /^All \+\d+$/ });
    await expect(all).toHaveAttribute("href", "/film/900008/?lang=all");
    await all.click();
    await expect(page).toHaveURL(/\/film\/900008\/\?lang=all$/);
    expect(await visibleShowingCinemas(page)).toContain(diagonalMar);
    await expect(all).toHaveAttribute("aria-current", "page");
  });
});

test.describe("language under ?lang=all (brief, Data rules: every showing is marked)", () => {
  test("marks each dubbed showing, in sight and in its time link's name, and no other", async ({
    page,
  }) => {
    await page.goto(entry("lang-all").path);
    const view = filmView(LIGHTHOUSE, DOC.cinemas, new Date(), "all");
    const dubbed = view.days
      .flatMap((d) => Object.values(d.columns).flat())
      .filter((s) => s.dubbed);
    expect(dubbed.length).toBeGreaterThan(0);
    await expect(page.locator(`[${SHOWING}]`).filter({ hasText: DUBBED })).toHaveCount(
      dubbed.length,
    );
    const tomorrow = addDays(TODAY, 1);
    const link = page.getByRole("link", {
      name: showingName({
        time: "18:15",
        afterMidnight: false,
        cinemaName: cinemaOf("diagonal-mar").name,
        day: dayLabel(tomorrow, TODAY),
        booking: false,
        dubbed: true,
      }),
      exact: true,
    });
    const showing = day(page, 1).locator(`[${SHOWING}]`).filter({ has: link });
    await expect(showing).toContainText(DUBBED);
  });

  test("the header's choice leads back to English", async ({ page }) => {
    await page.goto(entry("lang-all").path);
    const link = page
      .getByRole("navigation", { name: LANGUAGE })
      .getByRole("link", { name: ENGLISH });
    await expect(link).toHaveAttribute("href", "/film/900001/");
    await link.click();
    await expect(page).toHaveURL(/\/film\/900001\/$/);
    expect(await visibleShowingCinemas(page)).not.toContain("diagonal-mar");
    await expect(link).toHaveAttribute("aria-current", "page");
  });
});

test.describe("Showing at (brief, Film page; States: many cinemas)", () => {
  test("is drawn only when the listed showings span two or more cinemas", async ({ page }) => {
    // English at Balmes alone; every language adds Diagonal Mar.
    await page.goto(entry("hiding-note").path);
    await expect(page.locator(`[${SHOWING}]`).first()).toBeVisible();
    await expect(showingAt(page)).toHaveCount(0);
    await page.goto(`${entry("hiding-note").path}?lang=all`);
    await expect(toggles(page)).toHaveCount(2);
  });

  test("all on; one tap shows only it; taps then toggle; the last off or Show all resets", async ({
    page,
  }) => {
    await page.goto(entry("many-cinemas").path);
    const view = filmView(STARFALL, DOC.cinemas, new Date(), "en");
    const names = view.showingAt.flatMap((g) => g.cinemas.map((c) => c.short_name));
    const listed = view.days.flatMap((d) => Object.values(d.columns).flat()).length;

    const pressed = () => toggleNames(page, true);
    const shown = async () => new Set(await visibleShowingCinemas(page));
    const shownCount = async () => (await visibleShowingCinemas(page)).length;

    // Grouped by chain, then alphabetical; all on; nothing collapsed.
    expect(await toggleNames(page)).toEqual(names);
    expect(await pressed()).toEqual(names);
    expect(await shownCount()).toBe(listed);

    await tap(page, "Balmes");
    await expect.poll(pressed).toEqual(["Balmes"]);
    await expect.poll(shown).toEqual(new Set(["balmes"]));

    await tap(page, "Verdi");
    await expect.poll(pressed).toEqual(["Balmes", "Verdi"]);
    await expect.poll(shown).toEqual(new Set(["balmes", "verdi"]));

    await tap(page, "Balmes");
    await expect.poll(pressed).toEqual(["Verdi"]);
    await tap(page, "Verdi");
    await expect.poll(pressed).toEqual(names);
    await expect.poll(shownCount).toBe(listed);

    // Maldà publishes through day 2: later days have none of its showings, so their rows go.
    await tap(page, "Maldà");
    await expect.poll(shown).toEqual(new Set(["malda"]));
    await expect(day(page, 2)).toBeVisible();
    await expect(day(page, 3)).toBeHidden();

    await showingAt(page).getByRole("button", { name: SHOW_ALL, exact: true }).click();
    await expect.poll(pressed).toEqual(names);
    await expect(day(page, 3)).toBeVisible();
    await expect.poll(shownCount).toBe(listed);

    // The filter isn't the seen toggle.
    await expect(seenToggle(page, STARFALL)).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY)).toBeNull();
  });
  test("a day row hidden by the filter leaves the next shown one without a rule above", async ({
    page,
  }) => {
    await page.goto(entry("many-cinemas").path);
    const borders = await page.evaluate((marker) => {
      const days = [...document.querySelectorAll<HTMLElement>(`[${marker}]`)];
      if (days[0]) days[0].hidden = true;
      return days.slice(1, 3).map((d) => getComputedStyle(d).borderTopWidth);
    }, FILM_DAY);
    expect(borders).toHaveLength(2);
    expect(borders[0]).toBe("0px");
    expect(borders[1]).not.toBe("0px");
  });
});

test.describe("ended (decided: kept 30 days)", () => {
  test("shows the film's details and says it's no longer showing, with a link home", async ({
    page,
  }) => {
    await page.goto(entry("ended").path);
    const ferry = filmOf("900009");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(ferry.title);
    await expect(page.getByText(ferry.synopsis ?? "")).toBeVisible();
    await expect(page.getByText(ENDED, { exact: true })).toBeVisible();
    await expect(page.getByRole("main").locator('a[href="/"]')).toBeVisible();
    await expect(page.locator(`[${SHOWING}]`)).toHaveCount(0);
    await expect(showingAt(page)).toHaveCount(0);
  });
});

test.describe("without JavaScript (brief, States: only the filters and the seen toggle need it)", () => {
  test.use({ javaScriptEnabled: false });

  test("lists every showing with its booking link; the filter and the seen toggle aren't shown", async ({
    page,
  }) => {
    await page.goto(entry("many-cinemas").path);
    const aribau = cinemaOf("aribau");
    const tomorrow = addDays(TODAY, 1);
    await expect(
      day(page, 1).getByRole("link", {
        name: showingName({
          time: "22:45",
          afterMidnight: false,
          cinemaName: aribau.name,
          day: dayLabel(tomorrow, TODAY),
          booking: true,
        }),
        exact: true,
      }),
    ).toHaveAttribute(BOOKING, "");
    const view = filmView(STARFALL, DOC.cinemas, new Date(), "en");
    const listed = view.days.flatMap((d) => Object.values(d.columns).flat()).length;
    expect((await visibleShowingCinemas(page)).length).toBe(listed);
    await expect(page.locator("button[aria-pressed]:visible")).toHaveCount(0);
    await expect(page.getByRole("button", { name: SHOW_ALL })).toBeHidden();
  });
});

test.describe("layout (brief, Layout: a poster column only when the main column gets about 600px; else a small poster beside the title)", () => {
  for (const [width, beside] of [
    [390, false],
    [820, false],
    [1180, true],
    [1440, true],
  ] as const) {
    const viewport = VIEWPORTS.find((v) => v.width === width);
    if (!viewport) throw new Error(`no ${width} viewport`);

    test.describe(`at ${width}`, () => {
      test.use(contextFor(viewport));

      test(
        beside
          ? "the poster sits beside the main column"
          : "it stacks, the poster beside the title and tagline, which fit the first screen",
        WEBKIT,
        async ({ page }) => {
          await page.goto(entry("default").path);
          const main = page.getByRole("main");
          const img = main.locator(`img[src*="${LIGHTHOUSE.poster_path ?? ""}"]`);
          await expect(img).toBeVisible();
          const poster = await img.boundingBox();
          const title = await page.getByRole("heading", { level: 1 }).boundingBox();
          const tagline = await main.getByText(LIGHTHOUSE.tagline ?? "").boundingBox();
          const synopsis = await main.getByText(LIGHTHOUSE.synopsis ?? "").boundingBox();
          if (!poster || !title || !tagline || !synopsis) throw new Error("details not drawn");
          expect(poster.x + poster.width).toBeLessThanOrEqual(title.x);
          expect(poster.x + poster.width <= synopsis.x).toBe(beside);
          if (beside) {
            const showtimes = await day(page, 1).boundingBox();
            expect(showtimes?.width ?? 0).toBeGreaterThanOrEqual(560);
          } else {
            expect(tagline.y + tagline.height).toBeLessThanOrEqual(viewport.height);
          }
        },
      );

      test("the seen toggle is in the poster's corner, as on Home, and the links follow the details (brief, Film page)", async ({
        page,
      }) => {
        await page.goto(entry("default").path);
        const main = page.getByRole("main");
        const toggle = await seenToggle(page, LIGHTHOUSE).boundingBox();
        const poster = await main.locator(".poster img").boundingBox();
        const synopsis = await main.getByText(LIGHTHOUSE.synopsis ?? "").boundingBox();
        const trailer = await main.getByRole("link", { name: /^Trailer/ }).boundingBox();
        if (!toggle || !poster || !synopsis || !trailer) throw new Error("details not drawn");
        expect(Math.round(toggle.y)).toBe(Math.round(poster.y));
        expect(Math.round(toggle.x + toggle.width)).toBe(Math.round(poster.x + poster.width));
        expect(Math.round(trailer.x)).toBe(Math.round(synopsis.x));
        expect(trailer.y).toBeGreaterThan(synopsis.y + synopsis.height);
      });
    });
  }
});
