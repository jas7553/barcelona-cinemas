// Full-page screenshots of every registered page × state at the five widths,
// written to shots/<page>-<state>-<width>.png at the repo root, and the icon
// sheets, shots/icons*.png.
import path from "node:path";
import { test } from "./fixtures.ts";
import { PAGES } from "./pages.ts";
import { iconSheets } from "./shots-icons.ts";
import { VIEWPORTS, contextFor } from "./viewports.ts";

const SHOTS = path.join(import.meta.dirname, "../../shots");

for (const entry of PAGES) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use(contextFor(viewport));

      test("shot", async ({ page }) => {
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
