/** Bundles the client script and the stylesheet under content-hashed names. */
import path from "node:path";
import { build, type OutputFile } from "esbuild";
import type { Assets } from "./layout.tsx";

const ROOT = path.join(import.meta.dirname, "../..");
/** Where the built site goes: `assets/` and `errors/` are uploaded to S3 as they are. */
export const SITE_DIR = path.join(ROOT, "dist/site");
const ENTRIES = {
  script: "app/client/main.ts",
  stylesheet: "app/render/styles/site.css",
} as const satisfies Record<keyof Assets, string>;

export interface BuiltAssets {
  assets: Assets;
  files: OutputFile[];
}

/** In memory: the caller writes `files`, which are under `SITE_DIR/assets/`. */
export async function bundleAssets(): Promise<BuiltAssets> {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: Object.values(ENTRIES),
    outdir: path.join(SITE_DIR, "assets"),
    entryNames: "[name].[hash]",
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2023",
    metafile: true,
    write: false,
    logLevel: "warning",
  });
  const urlOf = (entry: string): string => {
    const output = Object.entries(result.metafile.outputs).find(
      ([, meta]) => meta.entryPoint === entry || meta.entryPoint?.endsWith(`/${entry}`),
    );
    if (!output) throw new Error(`esbuild wrote nothing for ${entry}`);
    return `/assets/${path.basename(output[0])}`;
  };
  return {
    assets: { script: urlOf(ENTRIES.script), stylesheet: urlOf(ENTRIES.stylesheet) },
    files: result.outputFiles,
  };
}
