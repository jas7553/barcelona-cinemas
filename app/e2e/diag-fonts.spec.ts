// TEMPORARY diagnostic for the Linux fallback fonts; removed before the slice is done.
import { test } from "./fixtures.ts";
import { contextFor, KEY_VIEWPORTS } from "./viewports.ts";

const LOCALS = [
  "Georgia",
  "Georgia Bold",
  "Times New Roman",
  "TimesNewRomanPSMT",
  "Liberation Serif",
  "LiberationSerif",
  "Liberation Serif Bold",
  "Tinos",
  "Arial",
  "ArialMT",
  "Arial Bold",
  "Liberation Sans",
  "LiberationSans",
  "Liberation Sans Bold",
  "LiberationSans-Bold",
  "Arimo",
  "DejaVu Sans",
  "DejaVu Serif",
  "Helvetica",
  "NoSuchFontAtAll",
];
const FAMILIES = [
  "Liberation Sans",
  "Liberation Serif",
  "DejaVu Sans",
  "DejaVu Serif",
  "FreeSans",
  "FreeSerif",
  "Arimo",
  "Tinos",
  "monospace",
];

test("diag: local() resolution", async ({ page, browserName }) => {
  await page.goto("/about/");
  const result = await page.evaluate(
    async ({ locals, families }) => {
      const sample = "Hamburgefonstiv Barcelona 0123";
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) return "no ctx";
      const width = (family: string) => {
        ctx.font = `100px ${family}`;
        return Math.round(ctx.measureText(sample).width);
      };
      const lines: string[] = [];
      for (const f of families) lines.push(`family ${f}: ${width(`"${f}", monospace`)}`);
      let i = 0;
      for (const name of locals) {
        const family = `diag${i++}`;
        const face = new FontFace(family, `local("${name}")`);
        let status = "loaded";
        try {
          await face.load();
          document.fonts.add(face);
        } catch {
          status = "FAILED";
        }
        lines.push(`local(${name}): ${status} width ${width(`${family}, monospace`)}`);
      }
      for (const f of [
        "Newsreader Fallback",
        "Newsreader Fallback Times",
        "Schibsted Grotesk Fallback",
      ]) {
        await document.fonts.load(`16px "${f}"`);
        lines.push(`site ${f}: ${width(`"${f}", monospace`)}`);
      }
      return lines.join("\n");
    },
    { locals: LOCALS, families: FAMILIES },
  );
  console.log(`DIAG ${browserName} local()\n${result}`);
});

for (const path of ["/about/", "/privacy/"]) {
  for (const viewport of KEY_VIEWPORTS) {
    test.describe(`diag ${path} ${viewport.width}`, () => {
      test.use(contextFor(viewport));
      test("fallback vs webfont geometry", async ({ page, browserName }) => {
        const geometry = () =>
          page.evaluate(async () => {
            await document.fonts.ready;
            const hs = [...document.querySelectorAll("h1, h2, p, li, button")].map((el) => {
              const r = el.getBoundingClientRect();
              return `${el.tagName}:${Math.round((r.top + scrollY) * 10) / 10}/${Math.round(r.height * 10) / 10}`;
            });
            const loaded = [...document.fonts]
              .filter((f) => f.status === "loaded")
              .map((f) => `${f.family} ${f.weight} ${f.style}`);
            return { height: document.documentElement.scrollHeight, hs, loaded };
          });
        await page.route("**/*.woff2", (route) => route.abort());
        await page.goto(path);
        const fallback = await geometry();
        await page.unrouteAll();
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        const web = await geometry();
        const diffs = fallback.hs
          .map((h, i) => (h === web.hs[i] ? null : `${h} -> ${web.hs[i]}`))
          .filter(Boolean);
        console.log(
          `DIAG ${browserName} ${path} ${viewport.width}: height ${fallback.height} vs ${web.height}\n fallback loaded: ${fallback.loaded.join("; ")}\n web loaded: ${web.loaded.join("; ")}\n diffs: ${diffs.join(" | ")}`,
        );
      });
    });
  }
}
