import { checkCls, checkFontSwap } from "./checks/cls.ts";
import { editPage, shiftAfterLoad } from "./break.ts";
import { expect, test } from "./fixtures.ts";
import { PAGES, type PageEntry, awayFrom, prepare, serverFor } from "./pages.ts";
import { KEY_VIEWPORTS, contextFor } from "./viewports.ts";

/** The webfonts a page has to load: the interface's always, Newsreader for a serif title. */
function fontsOn(entry: PageEntry): string[] {
  return entry.serifTitle ? ["Schibsted Grotesk", "Newsreader"] : ["Schibsted Grotesk"];
}

for (const entry of PAGES) {
  for (const viewport of KEY_VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("CLS < 0.02 on load, reload and Back", async ({ page }) => {
        await prepare(page, entry);
        await checkCls(page, entry.path, awayFrom(entry));
      });
    });
  }
}

/** The swap is site-wide CSS: one page per font set covers it. */
const FONT_PAGES = [PAGES.find((p) => !p.serifTitle), PAGES.find((p) => p.serifTitle)].filter(
  (p) => p !== undefined,
);

for (const entry of FONT_PAGES) {
  for (const viewport of KEY_VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("the font swap shifts nothing", async ({ page }) => {
        await prepare(page, entry);
        await checkFontSwap(page, entry.path, fontsOn(entry));
      });
    });
  }
}

test.describe("broken pages", () => {
  test("the CLS check fails on a page that shifts after load", async ({ page }) => {
    await shiftAfterLoad(page, "/");
    await expect(checkCls(page, "/", "/cinemas/")).rejects.toThrow(/CLS ≥ 0\.02/);
  });

  test("the font swap check fails on a page with no webfonts", async ({ page }) => {
    await editPage(page, "/", (html) =>
      html.replace(/<link rel="(?:preload|stylesheet)"[^>]*>/g, ""),
    );
    await expect(checkFontSwap(page, "/", ["Newsreader"])).rejects.toThrow(
      /no webfont was requested[\s\S]*Newsreader never loaded/,
    );
  });
});
