import { test } from "./fixtures.ts";
import { KEY_VIEWPORTS, contextFor } from "./viewports.ts";

for (const vp of KEY_VIEWPORTS) {
  for (const block of ["none", "**/*.woff2", "**/newsreader-roman*", "**/schibsted*"]) {
    test.describe(`${vp.width} block ${block}`, { tag: "@webkit" }, () => {
      test.use(contextFor(vp));
      test("heights", async ({ page }) => {
        if (block !== "none") await page.route(block, (r) => r.abort());
        await page.goto("/?genre=Drama");
        await page.waitForTimeout(2500);
        console.log(
          `DIAG ${vp.width} ${block.padEnd(22)}`,
          await page.evaluate(() => {
            const h = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,p.sentence")];
            return h
              .slice(0, 12)
              .map(
                (x, i) =>
                  `${i}:${Math.round(x.getBoundingClientRect().top + scrollY)}/${Math.round(x.getBoundingClientRect().height)}`,
              )
              .join(" ");
          }),
        );
      });
    });
  }
}
