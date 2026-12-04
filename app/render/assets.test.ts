import { expect, it } from "vitest";
import { bundleAssets } from "./assets-build.ts";
import assets from "./assets.json" with { type: "json" };

it("assets.json names the current build: run `npm run build` and commit it if not", async () => {
  const built = await bundleAssets();
  expect(built.assets).toEqual(assets);
  expect(built.files.map((f) => f.path.split("/").pop())).toEqual(
    expect.arrayContaining([assets.script, assets.stylesheet].map((url) => url.split("/").pop())),
  );
});

it("the stylesheet requests the fonts the pages preload", async () => {
  const built = await bundleAssets();
  const css = built.files.find((f) => f.path.endsWith(assets.stylesheet.split("/").pop() ?? ""));
  const text = new TextDecoder().decode(css?.contents);
  expect(assets.fonts).toHaveLength(3);
  for (const font of assets.fonts) expect(text).toContain(font.split("/").pop());
});
