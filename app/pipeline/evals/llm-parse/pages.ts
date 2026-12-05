/** The pages of a recording a model is asked to read, one per request. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const Manifest = z.array(z.object({ url: z.string(), file: z.string() }));

export interface Page {
  source: "english_cinema_bcn" | "verdi";
  url: string;
  html: string;
}

export function pagesOf(dir: string): Page[] {
  const manifest = Manifest.parse(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")));
  return manifest.flatMap(({ url, file }): Page[] => {
    const { hostname, pathname } = new URL(url);
    const source =
      hostname === "listings-feed.example.test" && pathname.startsWith("/m/")
        ? "english_cinema_bcn"
        : hostname === "barcelona.cines-verdi.com" && pathname !== "/cartellera"
          ? "verdi"
          : undefined;
    return source === undefined
      ? []
      : [{ source, url, html: readFileSync(join(dir, file), "utf8") }];
  });
}
