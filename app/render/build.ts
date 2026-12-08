/**
 * `npm run build`: the static half of the site, in dist/site/ (assets/, root/ and errors/5xx.html), and
 * app/render/assets.json, the hashed asset URLs the renderer links.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT_DIR, SITE_DIR, bundleAssets, writeManifest } from "./assets-build.ts";
import { errorPage } from "./pages.tsx";

const { assets, files } = await bundleAssets();
await rm(SITE_DIR, { recursive: true, force: true });
await mkdir(path.join(SITE_DIR, "assets"), { recursive: true });
await mkdir(path.join(SITE_DIR, "errors"), { recursive: true });
await mkdir(ROOT_DIR, { recursive: true });
await Promise.all(files.map((file) => writeFile(file.path, file.contents)));
await writeFile(path.join(SITE_DIR, "errors/5xx.html"), errorPage(assets));

await writeManifest(assets);
