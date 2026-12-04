import type { Page } from "@playwright/test";
import { scrollToMiddle, settle } from "./settle.ts";

/** docs/plan.md §7.2. */
const MAX_CLS = 0.02;

/**
 * Chromium only (WebKit reports no layout shifts), with bfcache off, so Back
 * is a real load. Sums every shift from navigation until the page has
 * settled, on load, reload and Back; each sum stays under MAX_CLS. The sum is at
 * least the CLS metric (its worst session window), so this is the stricter
 * reading. It ignores `hadRecentInput`: the flow gives no input, yet Chromium
 * flags early shifts after a Playwright navigation as following input.
 * Reload and Back leave from the middle of the page, where restoring the
 * scroll position can expose late shifts.
 */
export async function checkCls(page: Page, path: string, awayPath: string): Promise<void> {
  const read = await watchShifts(page);

  await page.goto(path);
  const scores: Record<string, number> = { load: await read() };
  await scrollToMiddle(page);
  await page.reload();
  scores["reload"] = await read();
  await scrollToMiddle(page);
  await page.goto(awayPath);
  await page.goBack();
  const kind = await page.evaluate(
    () => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).type,
  );
  if (kind !== "back_forward") {
    throw new Error(
      `CLS: Back has to load the page again, but its entry says "${kind}" (bfcache on?)`,
    );
  }
  scores["back"] = await read();

  const over = Object.entries(scores).filter(([, score]) => score >= MAX_CLS);
  if (over.length > 0) {
    const list = over.map(([when, score]) => `${when} ${score.toFixed(4)}`).join(", ");
    throw new Error(`CLS ≥ ${MAX_CLS} on ${path}: ${list}`);
  }
}

/** On every load from now on: the sum of its layout shifts, read once the page has settled. */
async function watchShifts(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __e2eCls: number };
    w.__e2eCls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number }[]) {
        w.__e2eCls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  return async () => {
    await settle(page);
    return page.evaluate(() => (window as unknown as { __e2eCls: number }).__e2eCls);
  };
}

/** Long enough that the page lays out in the fallback first. */
const FONT_DELAY_MS = 1000;

/**
 * Brief, Type: fonts come from the site itself, text appears at once in a size-matched fallback,
 * and the swap causes no layout shift. Holds back every woff2 by FONT_DELAY_MS, then requires:
 * each of `families` loaded, from the page's own origin, with `font-display` swap or fallback;
 * and the load's layout shifts summing under MAX_CLS.
 */
export async function checkFontSwap(
  page: Page,
  path: string,
  families: readonly string[],
): Promise<void> {
  const requested: string[] = [];
  await page.route("**/*.woff2", async (route) => {
    requested.push(route.request().url());
    await new Promise((resolve) => setTimeout(resolve, FONT_DELAY_MS));
    await route.continue();
  });
  const read = await watchShifts(page);
  await page.goto(path);
  const score = await read();
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].map((face) => ({
      family: face.family.replace(/^["']|["']$/g, ""),
      status: face.status,
      display: face.display,
    }));
  });

  const origin = new URL(page.url()).origin;
  const problems: string[] = [];
  if (requested.length === 0) problems.push("no webfont was requested");
  for (const url of requested) {
    if (new URL(url).origin !== origin) problems.push(`a font from another origin: ${url}`);
  }
  for (const family of families) {
    const ours = faces.filter((face) => face.family === family);
    if (!ours.some((face) => face.status === "loaded")) {
      problems.push(`${family} never loaded (faces: ${JSON.stringify(ours)})`);
    }
    for (const face of ours) {
      if (face.display !== "swap" && face.display !== "fallback") {
        problems.push(`${family} has font-display ${face.display}, so text waits for it`);
      }
    }
  }
  if (score >= MAX_CLS) {
    problems.push(`CLS ≥ ${MAX_CLS} across the font swap: ${score.toFixed(4)}`);
  }
  if (problems.length > 0) {
    throw new Error(`font swap on ${path}:\n  ${[...new Set(problems)].join("\n  ")}`);
  }
}
