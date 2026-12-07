/**
 * What one refresh leaves the next: the document it wrote, and the state the document doesn't
 * hold (`v2/state.json`). Either may be missing or unreadable; the run then starts without it.
 */
import { z } from "zod";
import { Listings } from "../shared/listings.ts";
import type { ProviderSnapshot } from "./collect.ts";
import type { buildDocument } from "./document.ts";
import type { Logger } from "./log.ts";
import type { PreviousEnrichment } from "./tmdb.ts";
import { each } from "./tmdb-schema.ts";
import type { StoredReading } from "./types.ts";
import { validateFilms } from "./validate.ts";

type DocumentState = ReturnType<typeof buildDocument>["state"];

export interface RefreshState {
  /** The next run's `previousSnapshots`. */
  snapshots: Record<string, ProviderSnapshot>;
  /** The next run's `previousEnrichment`. */
  enrichment: PreviousEnrichment[];
  document: DocumentState;
}

const Text = z.string().trim().min(1);

const Reading = z.object({
  day: z.iso.date(),
  period: z.int().min(0).exactOptional(),
  page: z.string().exactOptional(),
  title: z.string(),
  imdb_id: z.string().exactOptional(),
  showings: z.array(
    z.object({
      cinema: z.string(),
      date: z.iso.date(),
      time: z.string(),
      labels: z.array(z.string()),
      booking_url: z.string().exactOptional(),
    }),
  ),
}) satisfies z.ZodType<StoredReading>;

const Snapshot = z.object({
  fetched_at: z.string(),
  films: z.array(z.unknown()),
  cinemas: z
    .record(
      z.string(),
      z.object({
        published_through: z.iso.date().exactOptional(),
        lost_from: z.iso.date().exactOptional(),
      }),
    )
    .exactOptional(),
  // Unreadable readings cost a re-read of each page, nothing more.
  readings: z.record(z.string(), Reading).catch({}).exactOptional(),
});

const Enrichment = z.object({
  title: Text,
  imdb_id: Text.exactOptional(),
  year: z.int().exactOptional(),
  tmdb_id: z.int().positive().exactOptional(),
  poster_url: Text.exactOptional(),
  backdrop_url: Text.exactOptional(),
  trailer_url: Text.exactOptional(),
  synopsis: Text.exactOptional(),
  tagline: Text.exactOptional(),
  rating: z.number().exactOptional(),
  vote_count: z.int().exactOptional(),
  popularity: z.number().exactOptional(),
  runtime_mins: z.int().exactOptional(),
  genres: z.array(Text).exactOptional(),
  director: Text.exactOptional(),
  cast: z.array(Text).exactOptional(),
  english_title: Text.exactOptional(),
  original_lang: Text.exactOptional(),
  enriched_at: Text.exactOptional(),
  tmdb_match_version: z.int().exactOptional(),
  details_at: Text.exactOptional(),
}) satisfies z.ZodType<PreviousEnrichment>;

const StoredState = z.object({
  schema_version: z.literal(1),
  snapshots: z.record(z.string(), Snapshot),
  // A malformed entry is dropped: that film is looked up again.
  enrichment: each(Enrichment),
  document: z.object({
    last_showing: z.record(z.string(), z.string()),
    listed_titles: z.record(z.string(), z.array(z.string())),
  }) satisfies z.ZodType<DocumentState>,
});

/** The state as stored. */
export function serializeState(state: RefreshState): string {
  return JSON.stringify({ schema_version: 1, ...state });
}

type Parsed<T> = { ok: true; data: T } | { ok: false; issues: string[] };

function parseStored<T>(text: string, schema: z.ZodType<T>): Parsed<T> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { ok: false, issues: [error instanceof Error ? error.message : String(error)] };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`),
  };
}

/**
 * The stored state, or `undefined` (a cold start) when there's none or it doesn't parse. Snapshot
 * films go through provider-output validation again.
 */
export function readState(text: string | undefined, log: Logger): RefreshState | undefined {
  if (text === undefined) {
    log.warn("state_cold_start", { reason: "missing" });
    return undefined;
  }
  const parsed = parseStored(text, StoredState);
  if (!parsed.ok) {
    log.warn("state_cold_start", { reason: "invalid", issues: parsed.issues });
    return undefined;
  }
  const { snapshots, enrichment, document } = parsed.data;
  return {
    snapshots: Object.fromEntries(
      Object.entries(snapshots).map(([provider, { films, ...snapshot }]) => [
        provider,
        { ...snapshot, films: validateFilms(films, provider, log) },
      ]),
    ),
    enrichment,
    document,
  };
}

/** The previous run's document, or `undefined` when there's none or it isn't valid. */
export function readDocument(text: string | undefined, log: Logger): Listings | undefined {
  if (text === undefined) {
    log.warn("previous_document_missing");
    return undefined;
  }
  const parsed = parseStored(text, Listings);
  if (!parsed.ok) {
    log.warn("previous_document_invalid", { issues: parsed.issues });
    return undefined;
  }
  return parsed.data;
}
