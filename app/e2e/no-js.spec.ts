import { checkNoJs } from "./checks/no-js.ts";
import { expect, test } from "./fixtures.ts";
import { PAGES, serverFor } from "./pages.ts";
import { VIEWPORTS, contextFor } from "./viewports.ts";

test.use({ javaScriptEnabled: false });

for (const entry of PAGES) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${entry.page}/${entry.state} at ${viewport.width}`, () => {
      test.use({ ...contextFor(viewport), ...serverFor(entry) });

      test("works without JavaScript", async ({ page }) => {
        await checkNoJs(page, entry);
      });
    });
  }
}

test("the header and footer links go to their pages", async ({ page }) => {
  await page.goto("/");
  for (const [name, heading] of [
    ["Cinemas", /^\d+ cinemas? showing/],
    ["About", "About"],
    ["Privacy", "Privacy"],
    ["Films", /^\d+ films? showing/],
  ] as const) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  await page.getByRole("link", { name: "Paper Moons" }).click();
  await expect(page).toHaveURL(/\/film\/900008\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Paper Moons");
});
