/**
 * `npm run manifest`: app/render/assets.json alone, without writing dist/. It's generated rather
 * than committed (every CSS or client change rewrote it, so open PRs conflicted on it), so the
 * scripts that import it run this first.
 */
import { bundleAssets, writeManifest } from "./assets-build.ts";

await writeManifest((await bundleAssets()).assets);
