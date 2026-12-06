import { checkScrollRestore } from "./checks/scroll-restore.ts";
import { shiftAfterLoad } from "./break.ts";
import { WEBKIT, expect, test } from "./fixtures.ts";
import { PAGES, awayFrom, prepare, serverFor } from "./pages.ts";
import { KEY_VIEWPORTS, contextFor } from "./viewports.ts";

for (const entry of PAGES) {
  for (const viewport of KEY_VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, WEBKIT, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("reload and Back land where the page was left, and stay", async ({ page }) => {
        await prepare(page, entry);
        await checkScrollRestore(page, entry.path, awayFrom(entry));
      });
    });
  }
}

test("the scroll check fails on a page that shifts after load", WEBKIT, async ({ page }) => {
  await shiftAfterLoad(page, "/");
  await expect(checkScrollRestore(page, "/", "/cinemas/")).rejects.toThrow(/heading \d+ at/);
});
