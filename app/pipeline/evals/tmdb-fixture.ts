/**
 * Builds a TMDb eval case from recordings: the responses its lookup reads, cut down to the fields
 * matching uses, so the committed fixture stays small and holds nothing but TMDb data.
 */
import { z } from "zod";
import type { Fetcher } from "../http.ts";
import { replayFetcher, stripCredentials } from "../recordings.ts";
import { isFind, lookUpCase, TMDB_ORIGIN, type TmdbCase, type Truth } from "./tmdb-eval.ts";

const optionalText = z.string().nullish();

const SearchResults = z.object({
  results: z.array(
    z.object({
      id: z.int(),
      title: optionalText,
      original_title: optionalText,
      original_language: optionalText,
      release_date: optionalText,
      genre_ids: z.array(z.int()).nullish(),
    }),
  ),
});

/** Matching reads only the Spanish releases. */
const Detail = z
  .object({
    id: z.int(),
    title: optionalText,
    original_title: optionalText,
    original_language: optionalText,
    release_date: optionalText,
    runtime: z.int().nullish(),
    imdb_id: optionalText,
    release_dates: z
      .object({
        results: z.array(
          z.object({
            iso_3166_1: z.string(),
            release_dates: z.array(
              z.object({ type: z.int().nullish(), release_date: optionalText }),
            ),
          }),
        ),
      })
      .nullish(),
  })
  .transform(({ release_dates, ...detail }) => ({
    ...detail,
    release_dates: {
      results: (release_dates?.results ?? []).filter((country) => country.iso_3166_1 === "ES"),
    },
  }));

const FindResults = z.object({ movie_results: z.array(z.object({ id: z.int() })) });

const SEARCH_PATH = "/3/search/movie";
const DETAIL_PATH = /^\/3\/movie\/\d+$/;

function readByMatching(url: string): boolean {
  const { origin, pathname } = new URL(url);
  return (
    origin === TMDB_ORIGIN &&
    (pathname === SEARCH_PATH || DETAIL_PATH.test(pathname) || isFind(url))
  );
}

/** The parts of a search, find or details response that matching reads. */
function trimResponse(url: string, body: unknown): unknown {
  if (isFind(url)) return FindResults.parse(body);
  return new URL(url).pathname === SEARCH_PATH ? SearchResults.parse(body) : Detail.parse(body);
}

/** Each fetcher in turn, until one has a response. */
function firstOf(fetchers: readonly Fetcher[]): Fetcher {
  return {
    async get(url, options) {
      let lastError: unknown;
      for (const fetcher of fetchers) {
        try {
          return await fetcher.get(url, options);
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    },
  };
}

export interface Captured {
  /** What matching read, by credential-free URL, trimmed. */
  responses: Record<string, unknown>;
  match: { tmdb_id?: number; imdb_id?: string };
  /** Search and details requests no recording answered. */
  missing: string[];
  /** The same for `isFind` requests. */
  unrecordedFinds: string[];
}

/**
 * Looks `tmdbCase` up against `recordings` (directories, searched in order) and keeps what it
 * read. The right film's details come too when they were recorded, for a fixed matcher to read.
 */
export async function captureCase(
  tmdbCase: TmdbCase,
  recordings: readonly string[],
): Promise<Captured> {
  const replay = firstOf(recordings.map((dir) => replayFetcher(dir)));
  const responses: Record<string, unknown> = {};
  const missing: string[] = [];
  const keep = (url: string, text: string): void => {
    const key = stripCredentials(url);
    responses[key] = trimResponse(key, JSON.parse(text));
  };
  const capturing: Fetcher = {
    async get(url, options) {
      const matching = readByMatching(url);
      try {
        const response = await replay.get(url, options);
        if (matching) keep(url, response.text);
        return response;
      } catch (error) {
        if (matching) missing.push(stripCredentials(url));
        throw error;
      }
    },
  };
  const match = await lookUpCase(tmdbCase, capturing);
  const right = rightDetailUrl(tmdbCase.truth);
  if (right !== undefined && responses[right] === undefined) {
    const response = await replay.get(right, { timeoutMs: 0 }).catch(() => undefined);
    if (response !== undefined) keep(right, response.text);
  }
  return {
    responses,
    match,
    missing: missing.filter((url) => !isFind(url)),
    unrecordedFinds: missing.filter(isFind),
  };
}

function rightDetailUrl(truth: Truth): string | undefined {
  if (truth === null || !("tmdb_id" in truth)) return undefined;
  const url = new URL(`${TMDB_ORIGIN}/3/movie/${truth.tmdb_id}`);
  url.search = new URLSearchParams({
    language: "en-US",
    append_to_response: "release_dates",
  }).toString();
  return url.href;
}
