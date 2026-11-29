/**
 * `npm run build`: the static half of the site, in dist/site/ (assets/ and errors/5xx.html), and
 * app/render/assets.json, the hashed asset URLs the renderer links. assets.json is committed so the
 * Lambda bundle and a clean checkout have it; assets.test.ts fails when it's stale.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { SITE_DIR, bundleAssets } from "./assets-build.ts";
import { errorPage } from "./pages.tsx";

const MANIFEST = path.join(import.meta.dirname, "assets.json");

const { assets, files } = await bundleAssets();
await rm(SITE_DIR, { recursive: true, force: true });
await mkdir(path.join(SITE_DIR, "assets"), { recursive: true });
await mkdir(path.join(SITE_DIR, "errors"), { recursive: true });
await Promise.all(files.map((file) => writeFile(file.path, file.contents)));
await writeFile(path.join(SITE_DIR, "errors/5xx.html"), errorPage(assets));

const manifest = `${JSON.stringify(assets, null, 2)}\n`;
const committed = await readFile(MANIFEST, "utf8").catch(() => "");
if (committed !== manifest) {
  await writeFile(MANIFEST, manifest);
  console.log(`build: updated ${path.relative(process.cwd(), MANIFEST)}; commit it`);
}
