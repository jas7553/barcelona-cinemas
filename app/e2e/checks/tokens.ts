import type { Page } from "@playwright/test";

/**
 * A color token on `:root` as the browser computes it (`rgb(…)`), for comparing with computed
 * styles; undefined when the token isn't set.
 */
export async function tokenColor(page: Page, name: string): Promise<string | undefined> {
  return page.evaluate((token) => {
    if (getComputedStyle(document.documentElement).getPropertyValue(token).trim() === "") {
      return undefined;
    }
    const probe = document.createElement("i");
    probe.hidden = true;
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}
