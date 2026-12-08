import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT_DIR, ROOT_FILES, bundleAssets } from "./assets-build.ts";
import assets from "./assets.json" with { type: "json" };
import { resourcesOfType } from "./testing/template.ts";

it("the stylesheet requests the fonts the pages preload", async () => {
  const built = await bundleAssets();
  const css = built.files.find((f) => f.path.endsWith(assets.stylesheet.split("/").pop() ?? ""));
  const text = new TextDecoder().decode(css?.contents);
  expect(assets.fonts).toHaveLength(3);
  for (const font of assets.fonts) expect(text).toContain(font.split("/").pop());
});

describe("the icons at the site's root", () => {
  const names = Object.keys(ROOT_FILES);
  const distribution = resourcesOfType("AWS::CloudFront::Distribution").get(
    "CloudFrontDistribution",
  );
  const deploy = readFileSync(new URL("../../deploy.sh", import.meta.url), "utf8");

  it("are built into ROOT_DIR", async () => {
    const built = (await bundleAssets()).files.map((f) => f.path);
    for (const name of names) expect(built).toContain(path.join(ROOT_DIR, name));
  });

  it("are uploaded to the bucket's root", () => {
    expect(deploy).toContain('aws s3 sync dist/site/root/ "s3://$1/"');
  });

  it.each(names)("/%s is served from the bucket, not the renderer", (name) => {
    expect(distribution).toContain(
      `- PathPattern: /${name}\n            TargetOriginId: FrontendS3\n`,
    );
  });
});
