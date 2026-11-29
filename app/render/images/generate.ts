/**
 * Writes the site's icons beside this file from the logo's geometry (icons.tsx) and the tokens:
 * favicon.svg; apple-touch-icon.png; favicon.ico, PNGs at 16, 32 and 48 px. Chromium (Playwright,
 * a dev dependency) rasterizes the SVGs. The outputs are committed; run this after changing the
 * logo or the tokens:
 *
 *   npx tsx --tsconfig app/render/tsconfig.json app/render/images/generate.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { octagonPoints, playPoints } from "../icons.tsx";

const HERE = import.meta.dirname;
const TOKENS = await readFile(path.join(HERE, "../styles/tokens.css"), "utf8");

function token(name: string): string {
  const value = new RegExp(`${name}:\\s*(#[0-9a-f]+);`, "i").exec(TOKENS)?.[1];
  if (value === undefined) throw new Error(`${name} isn't a hex color in tokens.css`);
  return value;
}

/** The logo: an Accent octagon and a white play triangle, `size` px square, on `background`. */
function logoSvg(size: number, octagon: number, background?: string): string {
  const offset = (size - octagon) / 2;
  const fill = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">`,
    fill,
    `<g transform="translate(${offset} ${offset})">`,
    `<polygon fill="${token("--accent")}" points="${octagonPoints(octagon)}"/>`,
    `<polygon fill="${token("--on-fill")}" points="${playPoints(octagon)}"/>`,
    `</g></svg>`,
  ].join("");
}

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

  const favicon = logoSvg(32, 32);
  await writeFile(path.join(HERE, "favicon.svg"), `${favicon}\n`);
  // A home screen icon is a full square that iOS rounds: the octagon sits on Page.
  await writeFile(
    path.join(HERE, "apple-touch-icon.png"),
    await rasterize(logoSvg(180, 124, token("--page")), 180),
  );
  const pngs: { size: number; png: Buffer }[] = [];
  for (const size of [16, 32, 48])
    pngs.push({ size, png: await rasterize(logoSvg(size, size), size) });
  await writeFile(path.join(HERE, "favicon.ico"), ico(pngs));
} finally {
  await browser.close();
}
