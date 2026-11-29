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
