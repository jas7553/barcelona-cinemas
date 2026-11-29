import type { Page } from "@playwright/test";
import { tokenColor } from "./tokens.ts";

/**
 * Brief, Color: the page's background is Page; the header's and footer's are Surface. A
 * transparent element shows its nearest painted ancestor's.
 */
export async function checkSurfaces(page: Page): Promise<void> {
  const expected = {
    page: await tokenColor(page, "--page"),
    header: await tokenColor(page, "--surface"),
    footer: await tokenColor(page, "--surface"),
  };
  const found = await page.evaluate(() => {
    const clear = (color: string) => /^transparent$|[,/]\s*0(?:\.0*)?\)$/.test(color);
    const painted = (el: Element | null): string | undefined => {
      for (let at = el; at; at = at.parentElement) {
        const color = getComputedStyle(at).backgroundColor;
        if (!clear(color)) return color;
      }
      return undefined;
    };
    return {
      page: painted(document.body),
      header: painted(document.querySelector("header:not(main *)")),
      footer: painted(document.querySelector("footer:not(main *)")),
    };
  });
  const problems: string[] = [];
  for (const [part, token] of Object.entries(expected)) {
    const color = found[part as keyof typeof found];
    if (token === undefined) problems.push(`${part} background: its token isn't set on :root`);
    else if (color !== token) problems.push(`${part} background is ${String(color)}, not ${token}`);
  }
  if (problems.length > 0) throw new Error(`surfaces:\n  ${problems.join("\n  ")}`);
}

/**
 * Brief, Type: Schibsted Grotesk sets everything the site says itself (the body, header, footer
 * and its own page titles); Newsreader sets a page title that is the film's (`serifTitle`).
 */
export async function checkTypeFamilies(page: Page, serifTitle: boolean): Promise<void> {
  const problems = await page.evaluate((serif) => {
    const first = (el: Element) =>
      (getComputedStyle(el).fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
    const found: string[] = [];
    const expect = (what: string, els: Element[], family: string) => {
      for (const el of els) {
        const actual = first(el);
        if (actual !== family) found.push(`${what} is in ${actual}, not ${family}`);
      }
    };
    expect("the body", [document.body], "Schibsted Grotesk");
    expect(
      "a header link",
      [...document.querySelectorAll("header:not(main *) a")],
      "Schibsted Grotesk",
    );
    expect(
      "a footer link",
      [...document.querySelectorAll("footer:not(main *) a")],
      "Schibsted Grotesk",
    );
    expect(
      "the page title",
      [...document.querySelectorAll("main h1")],
      serif ? "Newsreader" : "Schibsted Grotesk",
    );
    return [...new Set(found)];
  }, serifTitle);
  if (problems.length > 0) throw new Error(`type families:\n  ${problems.join("\n  ")}`);
}
