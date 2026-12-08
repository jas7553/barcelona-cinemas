/** Bundles the client script and the stylesheet, its fonts and the images under content-hashed names. */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import type { Assets } from "./layout.tsx";

const ROOT = path.join(import.meta.dirname, "../..");
/** Where the built site goes: `assets/` and `errors/` are uploaded to S3 as they are. */
export const SITE_DIR = path.join(ROOT, "dist/site");
const ASSETS_DIR = path.join(SITE_DIR, "assets");
/** The hashed asset URLs the renderer links: generated, never committed. */
const MANIFEST = path.join(import.meta.dirname, "assets.json");
const ENTRIES = {
  script: "app/client/main.ts",
  stylesheet: "app/render/styles/site.css",
} as const;
/**
 * What browsers ask for at fixed URLs whatever the page's head links, Safari on every visit:
 * unhashed copies under `ROOT_DIR`, which deploy.sh uploads to the bucket's root.
 */
export const ROOT_FILES = {
  "favicon.ico": "app/render/images/favicon.ico",
  "apple-touch-icon.png": "app/render/images/apple-touch-icon.png",
  "apple-touch-icon-precomposed.png": "app/render/images/apple-touch-icon.png",
} as const;
export const ROOT_DIR = path.join(SITE_DIR, "root");
/** Files the pages link as they are. */
const IMAGES = {
  icon: "app/render/images/favicon.svg",
  touchIcon: "app/render/images/apple-touch-icon.png",
  tmdbLogo: "app/render/images/tmdb.svg",
} as const satisfies Record<Exclude<keyof Assets, keyof typeof ENTRIES | "fonts">, string>;

interface BuiltFile {
  path: string;
  contents: Uint8Array;
}

export interface BuiltAssets {
  assets: Assets;
  files: BuiltFile[];
}

/** In memory: the caller writes `files`, which are under `SITE_DIR/assets/` and `ROOT_DIR`. */
export async function bundleAssets(): Promise<BuiltAssets> {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: Object.values(ENTRIES),
    outdir: ASSETS_DIR,
    entryNames: "[name].[hash]",
    assetNames: "[name].[hash]",
    loader: { ".woff2": "file" },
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
  const images: BuiltFile[] = [];
  const hashed = async (file: string): Promise<string> => {
    const contents = await readFile(path.join(ROOT, file));
    const { name, ext } = path.parse(file);
    const hash = createHash("sha256").update(contents).digest("hex").slice(0, 8).toUpperCase();
    const out = `${name}.${hash}${ext}`;
    images.push({ path: path.join(ASSETS_DIR, out), contents });
    return `/assets/${out}`;
  };
  const assets: Assets = {
    script: urlOf(ENTRIES.script),
    stylesheet: urlOf(ENTRIES.stylesheet),
    icon: await hashed(IMAGES.icon),
    touchIcon: await hashed(IMAGES.touchIcon),
    tmdbLogo: await hashed(IMAGES.tmdbLogo),
    fonts: Object.keys(result.metafile.outputs)
      .filter((output) => output.endsWith(".woff2"))
      .map((output) => `/assets/${path.basename(output)}`)
      .sort(),
  };
  const rootFiles = await Promise.all(
    Object.entries(ROOT_FILES).map(async ([name, file]) => ({
      path: path.join(ROOT_DIR, name),
      contents: await readFile(path.join(ROOT, file)),
    })),
  );
  return { assets, files: [...result.outputFiles, ...images, ...rootFiles] };
}

/** Writes assets.json, only when it changed, so a rebuild with no asset change touches nothing. */
export async function writeManifest(assets: Assets): Promise<void> {
  const manifest = `${JSON.stringify(assets, null, 2)}\n`;
  const current = await readFile(MANIFEST, "utf8").catch(() => "");
  if (current !== manifest) await writeFile(MANIFEST, manifest);
}
