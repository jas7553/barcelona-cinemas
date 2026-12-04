// The Cinemas page's own flows (brief: Cinemas page, Data rules, States; docs/plan.md URLs and
// 2026-12-04 decisions). Every page × state check is in pages.spec.ts.
import type { Locator, Page } from "@playwright/test";
import { ENGLISH_ONLY, leadLine } from "../domain/cinemas/copy.ts";
import { cinemasView } from "../domain/cinemas/view.ts";
import { directionsUrl } from "../domain/maps.ts";
import { ALL_STALE } from "../domain/home/copy.ts";
import type { Lang } from "../domain/home/query.ts";
import { buildFixture } from "../fixture/build.ts";
import { expect, test } from "./fixtures.ts";
import { CINEMA_MAP, EXTERNAL_ICON } from "./markers.ts";
import { PAGES, type PageEntry, serverFor } from "./pages.ts";

const DOC = buildFixture(new Date());
const ENGLISH_ONLY_IDS = ["filmoteca", "maquinista"];

function entry(state: string): PageEntry {
  const found = PAGES.find((p) => p.page === "cinemas" && p.state === state);
  if (!found) throw new Error(`no cinemas/${state} in pages.ts`);
  return found;
}

function cinemaEntry(page: Page, id: string): Locator {
  return page.locator(`[id="${id}"]`);
}

/** The ids of the cinemas' entries, in page order. */
function entryIds(page: Page): Promise<string[]> {
  const ids = DOC.cinemas.map((c) => c.id);
  return page.evaluate(
    (known) =>
      [...document.querySelectorAll("[id]")].map((el) => el.id).filter((id) => known.includes(id)),
    ids,
  );
}

/** The `/film/` links in the cinema's entry, in order. */
function posterHrefs(page: Page, id: string): Promise<string[]> {
  return cinemaEntry(page, id)
    .locator('a[href^="/film/"]')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
}

function endsInArrow(link: Locator): Promise<boolean> {
  return link.evaluate(
    (a, icon) =>
      a.textContent.trim().endsWith("↗") || a.lastElementChild?.hasAttribute(icon) === true,
    EXTERNAL_ICON,
  );
}

test.describe("names, map and entries (brief, Cinemas page)", () => {
  test("lists every cinema's name, linking to its entry, which comes in the view's order", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    const view = cinemasView(DOC, new Date(), "en");
    expect(await entryIds(page)).toEqual(
      view.groups.flatMap((g) => g.cinemas.map((e) => e.cinema.id)),
    );
    for (const cinema of DOC.cinemas) {
      const link = page.locator(`a[href="#${cinema.id}"]`);
      await expect(link, cinema.id).toHaveCount(1);
      await expect(link, cinema.id).toContainText(cinema.short_name);
      await expect(cinemaEntry(page, cinema.id), cinema.id).toHaveCount(1);
    }
    const last = view.groups.at(-1)?.cinemas.at(-1)?.cinema.id ?? "";
    await page.locator(`a[href="#${last}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/cinemas/#${last}$`));
    await expect(cinemaEntry(page, last)).toBeInViewport();
  });

  test("the map is one image with a name, of every cinema, and nothing to tap in it", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    const map = page.locator(`[${CINEMA_MAP}]`);
    await expect(map).toHaveCount(1);
    await expect(map).toBeVisible();
    await expect(map).toHaveAttribute("role", "img");
    await expect(map).toHaveAttribute("aria-label", /\S/);
    await expect(map.locator("a, button")).toHaveCount(0);
  });

  test("each entry has its name, neighborhood, description, and Directions and Website ↗", async ({
    page,
  }) => {
    await page.goto(entry("default").path);
    for (const cinema of DOC.cinemas) {
      const box = cinemaEntry(page, cinema.id);
      for (const text of [cinema.name, cinema.neighborhood, cinema.description]) {
        await expect(box, `${cinema.id}: ${text}`).toContainText(text);
      }
      const directions = box.getByRole("link", { name: /^Directions\b/ });
      const website = box.getByRole("link", { name: /^Website\b/ });
      await expect(directions, cinema.id).toHaveAttribute("href", directionsUrl(cinema));
      await expect(website, cinema.id).toHaveAttribute("href", cinema.website_url);
      expect(await endsInArrow(directions), `${cinema.id} Directions ↗`).toBe(true);
      expect(await endsInArrow(website), `${cinema.id} Website ↗`).toBe(true);
    }
  });

  test("/cinema/<id>/ lands on the cinema's entry (plan: URLs)", async ({ page }) => {
    await page.goto("/cinema/verdi/");
    await expect(page).toHaveURL(/\/cinemas\/#verdi$/);
    const verdi = cinemaEntry(page, "verdi");
    await expect(verdi.getByRole("link", { name: /^Directions\b/ })).toBeVisible();
    await expect(verdi).toBeInViewport();
  });
});

for (const lang of ["en", "all"] as const satisfies readonly Lang[]) {
  const state = lang === "en" ? "default" : "lang-all";
  const query = lang === "en" ? "" : "?lang=all";

  test.describe(`what's listed under ${state} (brief, Cinemas page and Data rules)`, () => {
    test("the lead line counts the cinemas showing films in the language", async ({ page }) => {
      await page.goto(entry(state).path);
      const { count } = cinemasView(DOC, new Date(), lang);
      await expect(page.getByText(leadLine(count, lang), { exact: true })).toBeVisible();
    });

    test("each entry's posters link to the films listed there, in order; Sarrià has none", async ({
      page,
    }) => {
      await page.goto(entry(state).path);
      const view = cinemasView(DOC, new Date(), lang);
      for (const { cinema, films } of view.groups.flatMap((g) => g.cinemas)) {
        expect(await posterHrefs(page, cinema.id), cinema.id).toEqual(
          films.map((f) => `/film/${f.id}/${query}`),
        );
      }
      expect(await posterHrefs(page, "sarria")).toEqual([]);
    });

    test("a poster opens its film's page", async ({ page }) => {
      await page.goto(entry(state).path);
      const view = cinemasView(DOC, new Date(), lang);
      const film = view.groups[0]?.cinemas.find((e) => e.films.length > 0)?.films[0];
      if (!film) throw new Error("no film listed");
      await page.locator(`a[href="/film/${film.id}/${query}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`/film/${film.id}/${query.replace("?", "\\?")}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(film.title);
    });

    test(`the English-only note is on ${lang === "all" ? "La Maquinista and Filmoteca only" : "no cinema"}`, async ({
      page,
    }) => {
      await page.goto(entry(state).path);
      const noted = lang === "all" ? ENGLISH_ONLY_IDS : [];
      for (const cinema of DOC.cinemas) {
        await expect(cinemaEntry(page, cinema.id).getByText(ENGLISH_ONLY), cinema.id).toHaveCount(
          noted.includes(cinema.id) ? 1 : 0,
        );
      }
      await expect(page.getByText(ENGLISH_ONLY)).toHaveCount(noted.length);
    });
  });
}

test.describe("every cinema stale (brief, States)", () => {
  const stale = entry("all-stale");
  test.use(serverFor(stale));

  test("takes a break, and still lists every cinema, without posters", async ({ page }) => {
    await page.goto(stale.path);
    await expect(page.getByText(ALL_STALE, { exact: true })).toBeVisible();
    for (const cinema of DOC.cinemas) {
      await expect(cinemaEntry(page, cinema.id), cinema.id).toHaveCount(1);
    }
    await expect(page.locator('main a[href^="/film/"]')).toHaveCount(0);
  });
});
