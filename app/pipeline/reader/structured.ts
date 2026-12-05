/**
 * The film a page describes in schema.org JSON-LD, the structured data sites publish for search
 * engines. Its `datePublished` is left alone: some sites give the local release, not the film's.
 */
import { load } from "cheerio";
import { z } from "zod";

export interface StructuredFilm {
  title: string;
  imdbId?: string;
}

const Movie = z.looseObject({
  "@type": z.union([z.literal("Movie"), z.array(z.string()).refine((t) => t.includes("Movie"))]),
  name: z.string().trim().min(1),
  sameAs: z
    .union([z.string(), z.array(z.unknown())])
    .optional()
    .catch(undefined),
});

const IMDB = /imdb\.com\/title\/(tt\d+)/;

export function structuredFilm(html: string): StructuredFilm | undefined {
  const $ = load(html);
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    let json: unknown;
    try {
      json = JSON.parse($(script).text());
    } catch {
      continue;
    }
    const graph = z.looseObject({ "@graph": z.array(z.unknown()) }).safeParse(json);
    const items = Array.isArray(json) ? json : graph.success ? graph.data["@graph"] : [json];
    for (const item of items) {
      const movie = Movie.safeParse(item);
      if (!movie.success) continue;
      const { name, sameAs = [] } = movie.data;
      const imdbId = IMDB.exec([sameAs].flat().join(" "))?.[1];
      return { title: name, ...(imdbId !== undefined && { imdbId }) };
    }
  }
  return undefined;
}
