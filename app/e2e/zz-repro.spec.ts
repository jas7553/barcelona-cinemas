import { test } from "./fixtures.ts";
import { PAGES } from "./pages.ts";
import { KEY_VIEWPORTS, contextFor } from "./viewports.ts";

const paths = [...new Set(PAGES.filter((p) => !p.server && p.status === 200).map((p) => p.path))];
const measure = () =>
  [...document.querySelectorAll<HTMLElement>(".card-tagline, .film-tagline")].map((t) => {
    const r = document.createRange();
    r.selectNodeContents(t);
    const rects = [...r.getClientRects()];
    const last = rects.at(-1);
    return {
      text: t.textContent?.slice(0, 40),
      h: Math.round(t.getBoundingClientRect().height),
      w: Math.round(t.getBoundingClientRect().width),
      lastLine: last ? Math.round(last.right - t.getBoundingClientRect().left) : 0,
    };
  });

for (const vp of KEY_VIEWPORTS) {
  test.describe(`${vp.width}`, { tag: "@webkit" }, () => {
    test.use(contextFor(vp));
    test("tagline wraps", async ({ page, browserName }) => {
      test.setTimeout(300_000);
      const out: string[] = [];
      for (const path of paths) {
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const real = await page.evaluate(measure);
        const ctx = await page.context().browser()!.newContext(contextFor(vp));
        const p2 = await ctx.newPage();
        await p2.route("**/newsreader-italic*", (r) => r.abort());
        await p2.goto(new URL(path, page.url()).href);
        await p2.waitForTimeout(500);
        const fb = await p2.evaluate(measure);
        await ctx.close();
        real.forEach((t, i) => {
          const f = fb[i];
          if (!f) return;
          const flag = f.h !== t.h ? "WRAP" : "    ";
          out.push(
            `${flag} ${path} "${t.text}" w${t.w} h${t.h}/${f.h} last${t.lastLine}/${f.lastLine}`,
          );
        });
      }
      console.log(
        `DIAG ${browserName} ${vp.width}\n` +
          [...new Set(out)].filter((l) => l.startsWith("WRAP") || Math.random() < 0.15).join("\n"),
      );
    });
  });
}
