// Home's own flows (brief: Home, States and edge cases; docs/plan.md §3 decision 8 and Browser).
import type { Locator, Page } from "@playwright/test";
import { LAYOUT_KEY } from "../shared/layout.ts";
import { SEEN_KEY } from "../shared/seen.ts";
import {
  ALL_STALE,
  EVERYTHING_SEEN,
  FIX_LABELS,
  NOTHING_LEFT_TODAY,
  SEARCH_EVERY_FILM,
  SEARCH_PLACEHOLDER,
  SECTION_HEADINGS,
  SHOW_SEEN,
} from "../domain/home/copy.ts";
import { NO_ENGLISH_DAY } from "../fixture/build.ts";
import { addDays } from "../shared/madrid.ts";
import { WEBKIT, expect, test } from "./fixtures.ts";
import { FILM_CARD } from "./markers.ts";
import { FIXTURE_FILM_IDS, LATE_NIGHT_TODAY, PAGES, TODAY, serverFor } from "./pages.ts";
import { VIEWPORTS } from "./viewports.ts";

const BRIEF_SENTENCE =
  "Showing films in English, on any date, most relevant first, including films I’ve seen.";
const LEAD = /^(\d+) films? showing in English$/;
const HEADINGS = Object.values(SECTION_HEADINGS);

// Fixture films that are listed at any time of day (fixture/build.ts).
const STARFALL = "900010"; // Science Fiction, Adventure; Now showing
const LIGHTHOUSE = "900001"; // Drama, Romance; Now showing
const LAST_ORDERS = "900007"; // Last chance: ends tomorrow, at two cinemas; last year's
const TRES_CAMPANES = "900014"; // Last chance: three showings tomorrow, all at Floridablanca
const CARTOGRAPHER = "900006"; // Starting soon: from three days out
const PAPER_MOONS = "900008"; // Has a poster
const ACACIES = "900002"; // Not in English: listed only in any language

/** A filter picker, by its form field: the query parameter it sets. */
function picker(page: Page, name: "lang" | "date" | "sort" | "seen"): Locator {
  return page.getByRole("combobox").and(page.locator(`[name="${name}"]`));
}

function filterForm(page: Page): Locator {
  return page.locator("form").filter({ has: page.getByRole("combobox") });
}

function card(page: Page, id: string): Locator {
  return page.locator(`[${FILM_CARD}="${id}"]`);
}

function lead(page: Page): Locator {
  return page.getByText(LEAD);
}

/** A control that is a link or a button, as the renderer likes. */
function control(page: Page, name: string): Locator {
  return page
    .getByRole("link", { name, exact: true })
    .or(page.getByRole("button", { name, exact: true }));
}

/** Visible cards' film ids, by the section heading before them, in page order. */
function sections(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(
    ([marker, headings]) => {
      const out: Record<string, string[]> = {};
      let current = "";
      for (const el of document.querySelectorAll(`h1, h2, h3, h4, h5, h6, [${marker}]`)) {
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        const text = el.textContent.trim();
        if (el.matches("h1, h2, h3, h4, h5, h6")) {
          if (headings.includes(text)) current = text;
        } else {
          (out[current] ??= []).push(el.getAttribute(marker) ?? "");
        }
      }
      return out;
    },
    [FILM_CARD, HEADINGS] as const,
  );
}

function visibleCards(page: Page): Promise<string[]> {
  return sections(page).then((s) => Object.values(s).flat());
}

/**
 * The filter form as a screen reader reads it, from its aria snapshot: its text, with each picker
 * standing in for its selected option. Containers (paragraph, group, search…) are read through;
 * any other control in it is reported.
 */
async function sentence(page: Page): Promise<string> {
  const snapshot = await filterForm(page).locator(".sentence").ariaSnapshot();
  const words: string[] = [];
  for (const raw of snapshot.split("\n")) {
    const line = raw.trim();
    const text = /^- text: (.*)$/.exec(line);
    const option = /^- option "(.*)" \[selected\]/.exec(line);
    const unquote = (s: string) => (s.startsWith('"') ? (JSON.parse(s) as string) : s);
    if (text?.[1] !== undefined) words.push(unquote(text[1]));
    else if (option?.[1] !== undefined) words.push(option[1]);
    else if (/^- (option|combobox)\b/.test(line) || line.endsWith(":") || line === "") continue;
    else words.push(`[unexpected: ${line}]`);
  }
  return words
    .join(" ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** The poster's opacity as drawn: its own and every ancestor's up to the card, `filter` included. */
function posterOpacity(page: Page, id: string): Promise<number> {
  return card(page, id)
    .locator("img")
    .first()
    .evaluate((img, marker) => {
      let opacity = 1;
      for (let el: Element | null = img; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        opacity *= Number(style.opacity);
        for (const m of style.filter.matchAll(/opacity\(([\d.]+)(%?)\)/g)) {
          opacity *= Number(m[1]) / (m[2] === "%" ? 100 : 1);
        }
        if (el.hasAttribute(marker)) break;
      }
      return opacity;
    }, FILM_CARD);
}

/** Whether every icon in the results has its symbol in the page, and a shown card's draws. */
async function resultIconsDraw(page: Page): Promise<void> {
  const shown = "[data-home-results] [data-film-card]:not([hidden])";
  await expect(page.locator(shown).first()).toBeVisible();
  const icons = await page.evaluate((shown) => {
    const uses = [...document.querySelectorAll<SVGUseElement>("[data-home-results] use")];
    return {
      count: uses.length,
      missing: uses
        .map((use) => use.getAttribute("href") ?? "")
        .filter((href) => !document.getElementById(href.slice(1))),
      width: document.querySelector<SVGUseElement>(`${shown} use`)?.getBBox().width ?? 0,
    };
  }, shown);
  expect(icons.count).toBeGreaterThan(0);
  expect(icons.missing).toEqual([]);
  expect(icons.width).toBeGreaterThan(0);
}

async function markSeen(page: Page, ids: readonly string[]): Promise<void> {
  await page.addInitScript(
    ([key, list]) => {
      localStorage.setItem(key, JSON.stringify(list));
    },
    [SEEN_KEY, ids] as const,
  );
}

interface Frame {
  /** Whether `watched` was visible, or null before it was in the page. */
  card: boolean | null;
  /** Whether its poster was drawn faded (opacity under 1), or null without a poster. */
  faded: boolean | null;
  /** The lead line's text, if one is visible. */
  lead: string | null;
}

/**
 * From the first frame until a second after load, records before each paint (requestAnimationFrame
 * runs just before the browser renders a frame) whether the `watched` card is visible, whether its
 * poster is faded, and what the lead line says.
 */
async function recordFrames(page: Page, watched: string): Promise<() => Promise<Frame[]>> {
  await page.addInitScript(
    ([marker, id, pattern]) => {
      const frames: { card: boolean | null; faded: boolean | null; lead: string | null }[] = [];
      (window as unknown as { __e2eFrames: typeof frames }).__e2eFrames = frames;
      const leadPattern = new RegExp(pattern);
      let until = Number.POSITIVE_INFINITY;
      addEventListener("load", () => {
        until = performance.now() + 1000;
      });
      const sample = () => {
        const el = document.querySelector(`[${marker}="${id}"]`);
        const leads = [...document.querySelectorAll("body *")].filter(
          (e) =>
            leadPattern.test(e.textContent.trim()) &&
            ![...e.children].some((child) => leadPattern.test(child.textContent.trim())) &&
            e.checkVisibility({ visibilityProperty: true }),
        );
        let opacity: number | null = null;
        for (let e: Element | null = el?.querySelector("img") ?? null; e; e = e.parentElement) {
          const style = getComputedStyle(e);
          opacity = (opacity ?? 1) * Number(style.opacity);
          for (const m of style.filter.matchAll(/opacity\(([\d.]+)(%?)\)/g)) {
            opacity *= Number(m[1]) / (m[2] === "%" ? 100 : 1);
          }
          if (e === el) break;
        }
        frames.push({
          card: el ? el.checkVisibility({ visibilityProperty: true }) : null,
          faded: opacity === null ? null : opacity < 1,
          lead: leads[0]?.textContent.trim() ?? null,
        });
        if (performance.now() < until) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    },
    [FILM_CARD, watched, LEAD.source] as const,
  );
  return async () => {
    await page.waitForLoadState("load");
    await page.waitForTimeout(1200);
    return page.evaluate(() => (window as unknown as { __e2eFrames: Frame[] }).__e2eFrames);
  };
}

/** The sum of the page's layout shifts so far (Chromium only). */
async function watchShifts(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __e2eShift: number };
    w.__e2eShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number }[])
        w.__e2eShift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  return () => page.evaluate(() => (window as unknown as { __e2eShift: number }).__e2eShift);
}

const weekday = (day: string, style: "long" | "short") =>
  new Intl.DateTimeFormat("en-US", { weekday: style, timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
const dayOfMonth = (day: string) => Number(day.slice(8));

test.describe("the filter sentence", () => {
  test("reads as the brief's sentence, each choice a native picker", async ({ page }) => {
    await page.goto("/");
    expect(await sentence(page)).toBe(BRIEF_SENTENCE);
    await expect(picker(page, "lang")).toMatchAriaSnapshot(`
      - combobox:
        - option "in English" [selected]
        - option "in any language"
    `);
    await expect(picker(page, "date")).toMatchAriaSnapshot(`
      - combobox:
        - option "on any date" [selected]
        - option "today"
        - option "tomorrow"
    `);
    await expect(picker(page, "sort")).toMatchAriaSnapshot(`
      - combobox:
        - option "most relevant first" [selected]
        - option "most popular first"
    `);
    await expect(picker(page, "seen")).toMatchAriaSnapshot(`
      - combobox:
        - option "including films I’ve seen" [selected]
        - option "hiding films I’ve seen"
    `);
  });

  test("reads each choice in the address", async ({ page }) => {
    await page.goto(`/?lang=all&date=${addDays(TODAY, 1)}&sort=popular&seen=hide`);
    expect(await sentence(page)).toBe(
      "Showing films in any language, tomorrow, most popular first, hiding films I’ve seen.",
    );
  });
});

test.describe("sections", () => {
  test("a lead line, then Now showing, Last chance, Starting soon as headings, in that order", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(lead(page)).toBeVisible();
    for (const name of HEADINGS) {
      await expect(page.getByRole("heading", { name, exact: true })).toMatchAriaSnapshot(
        `- heading "${name}" [level=2]`,
      );
    }
    expect(Object.keys(await sections(page))).toEqual(HEADINGS);
    await page.goto("/?lang=all");
    await expect(page.getByText(/^\d+ films? showing$/)).toBeVisible();
  });

  test("place the fixture's films, with their notes", async ({ page }) => {
    await page.goto("/");
    const placed = await sections(page);
    expect(placed[SECTION_HEADINGS["now-showing"]]).toEqual(
      expect.arrayContaining([STARFALL, LIGHTHOUSE]),
    );
    expect(placed[SECTION_HEADINGS["last-chance"]]).toEqual(
      expect.arrayContaining([LAST_ORDERS, TRES_CAMPANES]),
    );
    expect(placed[SECTION_HEADINGS["starting-soon"]]).toContain(CARTOGRAPHER);

    await expect(card(page, LAST_ORDERS)).toContainText(/\b\d+ showings\b/);
    await expect(card(page, LAST_ORDERS)).not.toContainText("all at");
    await expect(card(page, TRES_CAMPANES)).toContainText(/\b\d+ showings, all at Floridablanca\b/);
    const from = addDays(TODAY, 3);
    await expect(card(page, CARTOGRAPHER)).toContainText(
      `From ${weekday(from, "short")} ${dayOfMonth(from)}`,
    );
    await expect(card(page, STARFALL)).not.toContainText(/\bshowings?\b|\bFrom \w{3} \d/);
  });
});

test(
  "the grid has 2 columns on phone, 4 on iPad portrait, 5 from iPad landscape up (brief, Layout)",
  WEBKIT,
  async ({ page }) => {
    const columns: Readonly<Record<number, number>> = { 390: 2, 820: 4, 1180: 5, 1440: 5, 2560: 5 };
    await page.goto("/");
    const grid = page
      .getByRole("region", { name: SECTION_HEADINGS["now-showing"] })
      .getByRole("list")
      .first();
    for (const { width, height } of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      const tracks = await grid.evaluate((e) => getComputedStyle(e).gridTemplateColumns);
      expect(tracks.split(" "), `at ${width}`).toHaveLength(columns[width] ?? 0);
    }
  },
);

test.describe("a picker change", () => {
  test(
    "swaps the results in place, keeps focus on the picker and replaces the address",
    WEBKIT,
    async ({ page }) => {
      await page.goto("/about/");
      await page.goto("/");
      const historyLength = await page.evaluate(() => history.length);
      await page.evaluate(() => {
        (window as unknown as { __e2eSamePage: boolean }).__e2eSamePage = true;
      });

      const lang = picker(page, "lang");
      await lang.focus();
      await lang.selectOption("all");
      await expect(page).toHaveURL(/\/\?lang=all$/);
      await expect(card(page, ACACIES)).toBeVisible();
      await expect(card(page, LIGHTHOUSE)).toBeVisible();
      await expect(page.getByText(/^\d+ films? showing$/)).toBeVisible();
      await expect(lang).toBeFocused();
      await expect(lang).toHaveValue("all");
      expect(await sentence(page)).toBe(BRIEF_SENTENCE.replace("in English", "in any language"));
      expect(await page.evaluate(() => "__e2eSamePage" in window)).toBe(true);
      expect(await page.evaluate(() => history.length)).toBe(historyLength);

      // A second change, then the default again: the address drops it.
      await picker(page, "sort").selectOption("popular");
      await expect(page).toHaveURL(/\/\?lang=all&sort=popular$/);
      await lang.selectOption({ index: 0 });
      await expect(page).toHaveURL(/\/\?sort=popular$/);
      await expect(card(page, ACACIES)).toHaveCount(0);

      await page.goBack({ waitUntil: "commit" });
      await expect(page).toHaveURL(/\/about\/$/);
    },
  );

  test("from the keyboard, leaves focus where Tab finds the next picker", async ({
    page,
    browserName,
  }) => {
    await page.goto("/");
    const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
    const lang = picker(page, "lang");
    for (let i = 0; i < 40 && !(await lang.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press(tab);
    }
    await expect(lang).toBeFocused();
    await lang.selectOption("all");
    await expect(page).toHaveURL(/\/\?lang=all$/);
    await expect(page.getByText(/^\d+ films? showing$/)).toBeVisible();
    await expect(lang).toBeFocused();
    await page.keyboard.press(tab);
    await expect(picker(page, "date")).toBeFocused();
  });
  test(
    "from a page with no cards, brings the icons the new cards use",
    WEBKIT,
    async ({ page }) => {
      await page.goto(`/?date=${addDays(TODAY, NO_ENGLISH_DAY)}`);
      await picker(page, "lang").selectOption("all");
      await expect(page).toHaveURL(/\/\?lang=all&date=/);
      await resultIconsDraw(page);
    },
  );
});

test.describe("the layout toggle", () => {
  test("switches to List in place and keeps it on the device, not in the address", async ({
    page,
  }) => {
    const layout = () => page.evaluate(() => document.documentElement.dataset["layout"]);
    await page.goto("/");
    expect(await layout()).toBe("grid");
    await expect(card(page, LIGHTHOUSE).locator(".card-synopsis")).toBeHidden();
    const list = page.getByRole("radio", { name: "List" });
    await list.check();
    expect(await layout()).toBe("list");
    await expect(card(page, LIGHTHOUSE).locator(".card-synopsis")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(list).toBeFocused();

    await picker(page, "sort").selectOption("popular");
    await expect(page).toHaveURL(/\/\?sort=popular$/);
    await expect(card(page, LIGHTHOUSE).locator(".card-synopsis")).toBeVisible();

    await page.reload();
    expect(await layout()).toBe("list");
    await expect(list).toBeChecked();
    await page.getByRole("radio", { name: "Posters" }).check();
    await expect(card(page, LIGHTHOUSE).locator(".card-synopsis")).toBeHidden();
    await page.reload();
    expect(await layout()).toBe("grid");
  });

  test("updates on Back from the bfcache when the layout changed since", async ({ page }) => {
    await page.goto("/");
    await page.goto(`/film/${LIGHTHOUSE}/`);
    await page.evaluate((key) => {
      localStorage.setItem(key, "list");
    }, LAYOUT_KEY);
    await page.goBack({ waitUntil: "commit" });
    await expect(card(page, LIGHTHOUSE).locator(".card-synopsis")).toBeVisible();
    await expect(page.getByRole("radio", { name: "List" })).toBeChecked();
  });
});

test.describe("filter choices survive", () => {
  test("a reload and a shared link", async ({ page, context }) => {
    await page.goto("/");
    await picker(page, "lang").selectOption("all");
    await expect(page).toHaveURL(/\/\?lang=all$/);
    await picker(page, "sort").selectOption("popular");
    await expect(page).toHaveURL(/\/\?lang=all&sort=popular$/);
    const leadText = await page.getByText(/^\d+ films? showing$/).textContent();
    const order = await visibleCards(page);
    const words = await sentence(page);

    await page.reload();
    await expect(picker(page, "lang")).toHaveValue("all");
    await expect(picker(page, "sort")).toHaveValue("popular");
    expect(await sentence(page)).toBe(words);
    expect(await visibleCards(page)).toEqual(order);

    const shared = await context.newPage();
    await shared.goto(page.url());
    expect(await sentence(shared)).toBe(words);
    await expect(shared.getByText(/^\d+ films? showing$/)).toHaveText(leadText ?? "");
    expect(await visibleCards(shared)).toEqual(order);
  });

  test("leaving for a film and coming Back", async ({ page }) => {
    await page.goto("/");
    await picker(page, "lang").selectOption("all");
    await expect(page).toHaveURL(/\/\?lang=all$/);
    await page.goto(`/film/${LIGHTHOUSE}/`);
    await page.goBack({ waitUntil: "commit" });
    await expect(page).toHaveURL(/\/\?lang=all$/);
    await expect(picker(page, "lang")).toHaveValue("all");
    await expect(card(page, ACACIES)).toBeVisible();
    await expect(card(page, LIGHTHOUSE)).toBeVisible();
  });

  test("the old /day/<date>/ address", async ({ page }) => {
    const date = addDays(TODAY, 2);
    await page.goto(`/day/${date}/`);
    await expect(page).toHaveURL(new RegExp(`/\\?date=${date}$`));
    await expect(picker(page, "date")).toHaveValue(date);
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the noscript button submits the filters, and every card links to its film", async ({
    page,
  }) => {
    await page.goto("/");
    const cards = page.locator(`[${FILM_CARD}]`);
    expect(await cards.count()).toBeGreaterThan(0);
    for (const el of await cards.all()) {
      const id = (await el.getAttribute(FILM_CARD)) ?? "";
      await expect(el.locator(`a[href="/film/${id}/"]`).first()).toBeVisible();
    }

    await expect(card(page, ACACIES)).toHaveCount(0);
    await picker(page, "lang").selectOption("all");
    const navigation = page.waitForURL(/[?&]lang=all(?:&|$)/);
    await filterForm(page).locator("noscript").getByRole("button").click();
    await navigation;
    await expect(picker(page, "lang")).toHaveValue("all");
    await expect(card(page, ACACIES)).toBeVisible();
    await expect(card(page, LIGHTHOUSE)).toBeVisible();
  });

  test("seen films aren't hidden: that needs JavaScript", async ({ page }) => {
    await page.goto("/?seen=hide");
    await expect(card(page, STARFALL)).toBeVisible();
  });
});

test.describe("seen", () => {
  test(
    "the toggle marks a film seen on the device and fades it, through a reload",
    WEBKIT,
    async ({ page }) => {
      await page.goto("/");
      const toggle = card(page, PAPER_MOONS).getByRole("button");
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      expect(await posterOpacity(page, PAPER_MOONS)).toBe(1);

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY)).toBe(
        JSON.stringify([PAPER_MOONS]),
      );
      await expect.poll(() => posterOpacity(page, PAPER_MOONS)).toBeLessThan(1);
      expect(await posterOpacity(page, STARFALL)).toBe(1);

      await page.reload();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      expect(await posterOpacity(page, PAPER_MOONS)).toBeLessThan(1);

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await expect.poll(() => posterOpacity(page, PAPER_MOONS)).toBe(1);
      const kept = await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY);
      expect(kept === null ? [] : (JSON.parse(kept) as unknown)).toEqual([]);
    },
  );

  test("blocks that need JavaScript take their room before the observer clears hidden", async ({
    page,
  }) => {
    // The pre-paint sheet shows [data-scripted] at once; the MutationObserver that clears its
    // hidden attribute can run after a paint in WebKit, so the layout mustn't depend on it.
    for (const path of ["/", `/film/${LIGHTHOUSE}/`]) {
      await page.goto(path);
      const moved = await page.evaluate(() => {
        const blocks = [...document.querySelectorAll<HTMLElement>("[data-scripted]")];
        const below = document.querySelector("footer") ?? document.body.lastElementChild;
        const top = () => below?.getBoundingClientRect().top;
        const shown = top();
        for (const b of blocks) b.hidden = true;
        const before = top();
        for (const b of blocks) b.hidden = false;
        return { blocks: blocks.length, shown, before };
      });
      expect(moved.blocks, `[data-scripted] on ${path}`).toBeGreaterThan(0);
      expect(moved.before, `what follows on ${path}, with hidden still set`).toBe(moved.shown);
    }
  });

  test("fades films marked seen before first paint, and keeps the ones it doesn't list", async ({
    page,
  }) => {
    // ACACIES isn't listed in English: its seen mark must survive anyway.
    await markSeen(page, [ACACIES, PAPER_MOONS]);
    const frames = await recordFrames(page, PAPER_MOONS);
    await page.goto("/");
    const recorded = await frames();
    expect(
      recorded.some((f) => f.faded !== null),
      "the poster reached the page",
    ).toBe(true);
    expect(
      recorded.filter((f) => f.card === true && f.faded === false),
      "frames unfaded",
    ).toEqual([]);
    await expect(card(page, PAPER_MOONS).getByRole("button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await posterOpacity(page, PAPER_MOONS)).toBeLessThan(1);
    await card(page, STARFALL).getByRole("button").click();
    const kept = JSON.parse(
      (await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY)) ?? "[]",
    ) as string[];
    expect([...kept].sort()).toEqual([ACACIES, PAPER_MOONS, STARFALL].sort());
  });

  test("updates on Back from the bfcache when a film was marked since", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Playwright's WebKit never restores from bfcache");
    await page.goto("/");
    await expect(card(page, PAPER_MOONS).getByRole("button")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await page.goto("/about/");
    await page.evaluate(
      ([key, id]) => {
        localStorage.setItem(key, JSON.stringify([id]));
      },
      [SEEN_KEY, PAPER_MOONS] as const,
    );
    await page.goBack({ waitUntil: "commit" });
    await expect(card(page, PAPER_MOONS).getByRole("button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect.poll(() => posterOpacity(page, PAPER_MOONS)).toBeLessThan(1);
  });

  test("hiding films I've seen hides them before first paint, with the count right", async ({
    page,
    context,
    browserName,
  }) => {
    const unhidden = await context.newPage();
    await unhidden.goto("/");
    const total = Number(LEAD.exec((await lead(unhidden).textContent()) ?? "")?.[1]);
    expect(total).toBeGreaterThan(1);
    await unhidden.close();

    await markSeen(page, [STARFALL]);
    const frames = await recordFrames(page, STARFALL);
    const shifts = await watchShifts(page);
    await page.goto("/?seen=hide");
    const recorded = await frames();
    const expected = `${total - 1} films showing in English`;

    expect(
      recorded.some((f) => f.card !== null),
      "the card reached the page",
    ).toBe(true);
    expect(
      recorded.filter((f) => f.card === true),
      "frames with the seen film drawn",
    ).toEqual([]);
    expect(
      recorded.filter((f) => f.lead !== null && f.lead !== expected),
      "frames with another count",
    ).toEqual([]);
    await expect(lead(page)).toHaveText(expected);
    await expect(card(page, LIGHTHOUSE)).toBeVisible();
    if (browserName === "chromium") expect(await shifts()).toBeLessThan(0.02);
  });

  test("hiding films I've seen hides them in the List layout too", async ({ page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(key, "list");
    }, LAYOUT_KEY);
    await markSeen(page, [STARFALL]);
    await page.goto("/?seen=hide");
    // Before the observer sets hidden, only the pre-paint sheet hides the card.
    const display = await card(page, STARFALL).evaluate((c: HTMLElement) => {
      c.hidden = false;
      return getComputedStyle(c).display;
    });
    expect(display).toBe("none");
  });

  test("hiding them all says so, with a way to show seen films", async ({ page }) => {
    await markSeen(page, FIXTURE_FILM_IDS);
    const frames = await recordFrames(page, STARFALL);
    await page.goto("/?seen=hide");
    const recorded = await frames();
    expect(
      recorded.filter((f) => f.card === true),
      "frames with a seen film drawn",
    ).toEqual([]);
    await expect(page.getByText(EVERYTHING_SEEN, { exact: true })).toBeVisible();
    expect(await visibleCards(page)).toEqual([]);

    await control(page, SHOW_SEEN).click();
    await expect(page).toHaveURL((url) => url.pathname === "/" && !url.searchParams.has("seen"));
    await expect(card(page, STARFALL)).toBeVisible();
    await expect(page.getByText(EVERYTHING_SEEN, { exact: true })).toBeHidden();
    await expect(picker(page, "seen")).toHaveValue("");
  });
});

test.describe("nothing matches", () => {
  test("says so in one sentence, with the single change that fixes it", async ({ page }) => {
    const date = addDays(TODAY, NO_ENGLISH_DAY);
    await page.goto(`/?date=${date}`);
    await expect(
      page.getByText(`Nothing in English on ${weekday(date, "long")} ${dayOfMonth(date)}.`, {
        exact: true,
      }),
    ).toBeVisible();
    expect(await visibleCards(page)).toEqual([]);
    await control(page, FIX_LABELS.date).click();
    await expect(page).toHaveURL((url) => url.pathname === "/" && url.search === "");
    await expect(card(page, STARFALL)).toBeVisible();
  });
});

test.describe("search", () => {
  const field = (page: Page) => page.getByRole("searchbox", { name: SEARCH_PLACEHOLDER });
  const starring = (page: Page, id: string) =>
    card(page, id).getByText("Starring", { exact: true });

  test(
    "narrows the cards as you type, by title, director or cast, and clears",
    WEBKIT,
    async ({ page }) => {
      await page.goto("/");
      const all = await visibleCards(page);
      // Paper Moons by its director Ines Castell, Starfall by its director Rhea Castellanos.
      await field(page).fill("castell");
      await expect
        .poll(() => visibleCards(page))
        .toEqual(all.filter((id) => id === PAPER_MOONS || id === STARFALL));
      await expect(page.getByText("2 films match “castell”", { exact: true })).toBeVisible();
      await expect(starring(page, STARFALL)).toBeHidden();

      // Starfall by its cast, Ines Calvo, which its card then names.
      await field(page).fill("Inés calvo");
      await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);
      await expect(starring(page, STARFALL)).toBeVisible();

      await field(page).fill("STARFALL: the");
      await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);
      await expect(page.getByText("1 film matches “STARFALL: the”", { exact: true })).toBeVisible();

      await field(page).press("Escape");
      await expect(field(page)).toHaveValue("");
      await expect.poll(() => visibleCards(page)).toEqual(all);
      await expect(lead(page)).toBeVisible();
    },
  );

  test("narrows the cards in the List layout too", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "List" }).check();
    await field(page).fill("starfall");
    await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);
  });

  test("keeps searching through a filter change, and a seen toggle", async ({ page }) => {
    await page.goto("/");
    await field(page).fill("starfall");
    const date = addDays(TODAY, NO_ENGLISH_DAY);
    await picker(page, "date").selectOption(date);
    await expect(page).toHaveURL(new RegExp(`/\\?date=${date}$`));
    await expect(page.getByText("Nothing matches “starfall”.", { exact: true })).toBeVisible();
    await picker(page, "date").selectOption("");
    await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);

    await field(page).fill("castell");
    await picker(page, "seen").selectOption("hide");
    await expect(page).toHaveURL(/\/\?seen=hide$/);
    await card(page, STARFALL).getByRole("button").click();
    await expect.poll(() => visibleCards(page)).toEqual([PAPER_MOONS]);
    await expect(page.getByText("1 film matches “castell”", { exact: true })).toBeVisible();
  });

  test("finding nothing under narrowing filters offers every film", async ({ page }) => {
    await page.goto(`/?date=${addDays(TODAY, NO_ENGLISH_DAY)}`);
    await field(page).fill("starfall");
    await expect(page.getByText("Nothing matches “starfall”.", { exact: true })).toBeVisible();
    await control(page, SEARCH_EVERY_FILM).click();
    await expect(page).toHaveURL(/\/\?lang=all$/);
    await expect(field(page)).toHaveValue("starfall");
    await expect(field(page)).toBeFocused();
    await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);
  });

  test(
    "offering every film from a page with no cards brings their icons",
    WEBKIT,
    async ({ page }) => {
      await page.goto(`/?date=${addDays(TODAY, NO_ENGLISH_DAY)}`);
      await field(page).fill("starfall");
      await control(page, SEARCH_EVERY_FILM).click();
      await expect(page).toHaveURL(/\/\?lang=all$/);
      await resultIconsDraw(page);
    },
  );

  test("survives leaving for a film and coming Back, but not a reload", async ({ page }) => {
    await page.addInitScript(() => {
      addEventListener("pageshow", (event) => {
        document.documentElement.dataset["e2ePersisted"] = String(event.persisted);
      });
    });
    await page.goto("/");
    await field(page).fill("starfall");
    await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);
    await card(page, STARFALL)
      .getByRole("link", { name: /Starfall/ })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/film/${STARFALL}/`));
    await page.goBack({ waitUntil: "commit" });
    // From the bfcache: a page loaded afresh would have lost the search.
    await expect(page.locator("html")).toHaveAttribute("data-e2e-persisted", "true");
    await expect(field(page)).toHaveValue("starfall");
    await expect.poll(() => visibleCards(page)).toEqual([STARFALL]);

    await page.reload();
    await expect(field(page)).toHaveValue("");
    await expect(lead(page)).toBeVisible();
    expect((await visibleCards(page)).length).toBeGreaterThan(1);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("isn't offered: find-in-page stands in", async ({ page }) => {
      await page.goto("/");
      await expect(field(page)).toBeHidden();
    });
  });
});

test.describe("late at night", () => {
  const entry = PAGES.find((p) => p.state === "late-night");
  if (!entry) throw new Error("no late-night page registered");
  test.use(serverFor(entry));

  test("offers tomorrow when today has nothing left, and still lists what's to come on any date", async ({
    page,
  }) => {
    await page.goto(`/?date=${LATE_NIGHT_TODAY}`);
    await expect(page.getByText(NOTHING_LEFT_TODAY, { exact: true })).toBeVisible();
    expect(await visibleCards(page)).toEqual([]);
    await control(page, FIX_LABELS.tomorrow).click();
    const tomorrow = addDays(LATE_NIGHT_TODAY, 1);
    await expect(page).toHaveURL(new RegExp(`/\\?date=${tomorrow}$`));
    await expect(picker(page, "date")).toHaveValue(tomorrow);
    expect((await visibleCards(page)).length).toBeGreaterThan(0);

    await page.goto("/");
    await expect(card(page, STARFALL)).toBeVisible();
  });
});

test.describe("every cinema stale", () => {
  const entry = PAGES.find((p) => p.state === "all-stale");
  if (!entry) throw new Error("no all-stale page registered");
  test.use(serverFor(entry));

  test("takes a break, whatever the filters", async ({ page }) => {
    for (const path of ["/", "/?lang=all"]) {
      await page.goto(path);
      await expect(page.getByText(ALL_STALE, { exact: true })).toBeVisible();
      expect(await visibleCards(page)).toEqual([]);
    }
  });
});
