// Privacy's forget button (brief, Privacy): it clears the films marked seen and says so.
import { expect, test } from "./fixtures.ts";

const SEEN = "btw-seen";

test("the forget button clears the films marked seen and announces it", async ({ page }) => {
  await page.goto("/privacy/");
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify(["900001"]));
  }, SEEN);
  await page.reload();

  // A live region is announced only if it's already on the page when its text changes.
  const live = page.locator('[role="status"], output, [aria-live="polite"]');
  await expect(live).not.toHaveCount(0);
  await expect(live.filter({ hasText: /\S/ })).toHaveCount(0);

  // From the keyboard: WebKit doesn't focus a button on click.
  const button = page.getByRole("button", { name: /forget/i });
  await button.focus();
  await page.keyboard.press("Enter");

  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SEEN)).toBeNull();
  await expect(live.filter({ hasText: /\S/ })).toHaveCount(1);
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(button).toBeFocused();
});

test("with nothing marked seen, the button is off and says so", async ({ page }) => {
  await page.goto("/privacy/");
  await page.evaluate((key) => {
    localStorage.setItem(key, "[]");
  }, SEEN);
  await page.reload();

  await expect(page.getByRole("button", { name: /forget/i })).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Nothing is marked seen.");
});
