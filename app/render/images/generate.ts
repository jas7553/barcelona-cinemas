/**
 * Rasterizes the site's icons beside this file from two hand-made SVGs, which are the sources:
 * favicon.svg (one Eixample block with a "B", for tabs) gives favicon.ico at 16, 32 and 48 px;
 * apple-touch-icon.svg (the block among its neighbours, square and opaque because iOS masks the
 * corners and fills transparency with black) gives apple-touch-icon.png at 180 px. Chromium
 * (Playwright, a dev dependency) renders them. The outputs are committed; run this after editing
 * either SVG:
 *
 *   npx tsx --tsconfig app/render/tsconfig.json app/render/images/generate.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";

const HERE = import.meta.dirname;

/** An ICO holding PNGs (Windows Vista and every current browser read these). */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [i, { size, png }] of images.entries()) {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

const favicon = await readFile(path.join(HERE, "favicon.svg"), "utf8");
const touchIcon = await readFile(path.join(HERE, "apple-touch-icon.svg"), "utf8");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const rasterize = async (svg: string, size: number): Promise<Buffer> => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    return page.screenshot({ omitBackground: true });
  };

  await writeFile(path.join(HERE, "apple-touch-icon.png"), await rasterize(touchIcon, 180));
  const pngs: { size: number; png: Buffer }[] = [];
  for (const size of [16, 32, 48]) pngs.push({ size, png: await rasterize(favicon, size) });
  await writeFile(path.join(HERE, "favicon.ico"), ico(pngs));
} finally {
  await browser.close();
}
