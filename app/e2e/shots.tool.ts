// Full-page screenshots of every registered page × state at the five widths,
// written to shots/<page>-<state>-<width>.png at the repo root, and the icon
// sheets, shots/icons*.png, and keyboard focus, shots/focus-*.png.
import path from "node:path";
import { test } from "./fixtures.ts";
import { PAGES, prepare, serverFor } from "./pages.ts";
import { iconSheets } from "./shots-icons.ts";
import { KEY_VIEWPORTS, VIEWPORTS, contextFor } from "./viewports.ts";

const SHOTS = path.join(import.meta.dirname, "../../shots");

for (const entry of PAGES) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("shot", async ({ page }) => {
        await prepare(page, entry);
        await page.goto(entry.path);
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.screenshot({
          path: path.join(SHOTS, `${entry.page}-${entry.state}-${viewport.width}.png`),
          fullPage: true,
          animations: "disabled",
        });
      });
    });
  }
}

// The icon sheets, served to the browser by an intercepted request: no route on the site has them.
test.describe("icon sheets", () => {
  test.use({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 2 });

  for (const sheet of iconSheets()) {
    test(sheet.name, async ({ page }) => {
      await page.route("**/__icon-sheet", (route) =>
        route.fulfill({ contentType: "text/html; charset=utf-8", body: sheet.html }),
      );
      await page.goto("/__icon-sheet");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.screenshot({ path: path.join(SHOTS, `${sheet.name}.png`), fullPage: true });
    });
  }
});

// The focus ring on a link and on a button, reached from the keyboard so :focus-visible applies.
for (const viewport of KEY_VIEWPORTS) {
  test.describe(`focus at ${viewport.width}`, () => {
    test.use(contextFor(viewport));

    test("a header link", async ({ page }) => {
      await page.goto("/about/");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // The logo, then Films.
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.screenshot({ path: path.join(SHOTS, `focus-link-${viewport.width}.png`) });
    });

    test("the forget button", async ({ page }) => {
      await page.goto("/privacy/");
      await page.evaluate(() => {
        localStorage.setItem("btw-seen", JSON.stringify(["900001"]));
      });
      await page.reload();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // Back from the footer's first link, so the focus comes from the keyboard.
      await page.locator("footer a").first().focus();
      await page.keyboard.press("Shift+Tab");
      await page.locator("[data-forget-seen]").scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `focus-button-${viewport.width}.png`) });
    });
  });
}
