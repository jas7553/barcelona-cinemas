/**
 * The legacy Python cache (`listings.json`) as earlier enrichment, read once while the TypeScript
 * cache is empty so the first runs needn't look up every film again.
 */
import { z } from "zod";
import { TMDB_MATCH_VERSION, type PreviousEnrichment } from "./tmdb.ts";
import { each } from "./tmdb-schema.ts";

const Text = z.string().trim().min(1);

/** The fields of a Python `Movie` that enrichment reuses; its showtimes are left out. */
const PythonFilm = z.object({
  title: Text,
  tmdb_id: z.int().positive().exactOptional(),
  imdb_id: Text.regex(/^tt\d+$/).exactOptional(),
  year: z.int().exactOptional(),
  poster_url: Text.exactOptional(),
  backdrop_url: Text.exactOptional(),
  trailer_url: Text.exactOptional(),
  tagline: Text.exactOptional(),
  synopsis: Text.exactOptional(),
  rating: z.number().min(0).max(10).exactOptional(),
  vote_count: z.int().min(0).exactOptional(),
  runtime_mins: z.int().positive().exactOptional(),
  genres: z.array(Text).exactOptional(),
  english_title: Text.exactOptional(),
  original_lang: Text.toLowerCase()
    .regex(/^[a-z]{2,3}$/)
    .exactOptional(),
  director: Text.exactOptional(),
  cast: z.array(Text).exactOptional(),
  enriched_at: Text.exactOptional(),
  tmdb_match_version: z.int().exactOptional(),
});
type PythonFilm = z.infer<typeof PythonFilm>;

const fieldSchemas: Readonly<Record<string, z.ZodType>> = PythonFilm.shape;

/** The fields `PythonFilm` accepts one by one: a null or malformed field is dropped, not the film. */
function wellFormedFields(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([key, value]) => value !== null && fieldSchemas[key]?.safeParse(value).success === true,
    ),
  );
}

const PythonCache = z.object({
  movies: each(z.preprocess(wellFormedFields, PythonFilm)).catch([]),
  ended: each(z.preprocess(wellFormedFields, PythonFilm)).catch([]),
  enriched: each(z.preprocess(wellFormedFields, PythonFilm)).catch([]),
});

function isTrustedMatch(film: PythonFilm): film is PythonFilm & { tmdb_id: number } {
  return film.tmdb_id !== undefined && (film.tmdb_match_version ?? 1) === TMDB_MATCH_VERSION;
}

/**
 * The TMDb matches in a Python cache, made under the current match version, as earlier
 * enrichment; nothing when `raw` isn't a Python cache. Python never stored popularity, so each is
 * due a details refresh. Its unmatched films are left out: Python didn't record that it had looked
 * them up.
 */
export function seedFromPython(raw: unknown): PreviousEnrichment[] {
  const cache = PythonCache.safeParse(raw);
  if (!cache.success) return [];
  // `enriched` last: like Python, its per-title records win over the merged `movies`.
  const { ended, movies, enriched } = cache.data;
  return [...ended, ...movies, ...enriched]
    .filter(isTrustedMatch)
    .map((film) => ({ ...film, details_due: true }));
}
