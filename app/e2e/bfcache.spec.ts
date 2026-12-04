import { checkBfcache } from "./checks/bfcache.ts";
import { STUB_URL, expect, test } from "./fixtures.ts";
import { PAGES, awayFrom, prepare, serverFor } from "./pages.ts";
import { KEY_VIEWPORTS, contextFor } from "./viewports.ts";

// Back flows: one at a time, so a busy machine doesn't stretch their waits.
test.describe.configure({ mode: "default" });

// An error status blocks bfcache, as it should.
for (const entry of PAGES.filter((p) => p.status === 200)) {
  for (const viewport of KEY_VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("Back restores from bfcache", async ({ page }) => {
        await prepare(page, entry);
        await checkBfcache(page, entry.path, awayFrom(entry));
      });
    });
  }
}

// This Chromium ignores unload handlers (a Permissions Policy default) and
// caches Cache-Control: no-store pages; an error status still blocks bfcache.
test.describe("on the stub", () => {
  test.use({ baseURL: STUB_URL });

  test("the bfcache check fails on a page that blocks bfcache", async ({ page }) => {
    await page.route("**/bad/bfcache", async (route) => {
      await route.fulfill({ response: await route.fetch(), status: 503 });
    });
    await expect(checkBfcache(page, "/bad/bfcache", "/")).rejects.toThrow(
      /wasn't restored.*response-status-not-ok/,
    );
  });
});
