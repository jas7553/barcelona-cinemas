/** The pages of a recording a model is asked to read, one per request. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readReplayCase } from "../../sources.ts";

const Manifest = z.array(z.object({ url: z.string(), file: z.string() }));

export type Source = "english_cinema_bcn" | "verdi";

export interface Page {
  source: Source;
  url: string;
  html: string;
}

/** In request order; a URL fetched more than once (a retry) counts once, as its last response. */
export function pagesOf(dir: string): Page[] {
  const manifest = Manifest.parse(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")));
  const feed = readReplayCase(dir).config.listingsFeedUrl;
  const feedHost = feed === undefined ? undefined : new URL(feed).hostname;
  const pages = new Map<string, Page>();
  for (const { url, file } of manifest) {
    const { hostname, pathname } = new URL(url);
    const source =
      hostname === feedHost && pathname.startsWith("/m/")
        ? "english_cinema_bcn"
        : hostname === "barcelona.cines-verdi.com" && pathname !== "/cartellera"
          ? "verdi"
          : undefined;
    if (source === undefined) continue;
    pages.delete(url);
    pages.set(url, { source, url, html: readFileSync(join(dir, file), "utf8") });
  }
  return [...pages.values()];
}
