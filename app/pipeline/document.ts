/**
 * The document stage: reconciled, enriched films and the registry's cinemas become the v2 document
 * (`app/shared/listings.ts`), carrying film ids and ended films over from the previous run.
 */
import type { Cinema, Listings } from "../shared/listings.ts";
import type { EnrichedFilm } from "./tmdb.ts";
import type { ScrapedShowing } from "./types.ts";

/** A registry cinema as the document lists it, before this run's sources have answered. */
export type CinemaFacts = Omit<Cinema, "published_through" | "checked_at">;

/** What a cinema's sources said this run. */
export interface CinemaStatus {
  /** When any of its sources last answered. */
  checked_at: string;
  /** The latest cinema day any source listed for it, including showings left out of the document. */
  published_through?: string;
}

type DocumentShowing = Pick<
  ScrapedShowing,
  "cinema" | "starts_at" | "version" | "audio_lang" | "booking_url"
>;

/** A reconciled, enriched film, events already left out. */
export type DocumentFilm = Omit<EnrichedFilm, "showings"> & {
  showings: readonly DocumentShowing[];
};

/** What the next run needs that the document doesn't hold, stored beside it. */
interface DocumentState {
  /** Film id to the `starts_at` of its last showing. */
  last_showing: Readonly<Record<string, string>>;
}

/** One run's output, and the next run's `previous`. */
interface BuiltDocument {
  listings: Listings;
  state: DocumentState;
}

interface DocumentInput {
  /** The instant the document is stamped with: the window starts here, and earlier showings have started. */
  now: Date;
  /** Registry key to the cinema, in registry order. Showings at any other cinema are left out. */
  cinemas: ReadonlyMap<string, CinemaFacts>;
  /** Registry key to what its sources said; every cinema with showings has one. */
  cinemaStatus: ReadonlyMap<string, CinemaStatus>;
  films: readonly DocumentFilm[];
  /** The previous run's output; absent on a cold start. */
  previous?: BuiltDocument;
}

/** The v2 document for `input.now`, valid against `Listings`, and the state the next run reads. */
export function buildDocument(input: DocumentInput): BuiltDocument {
  throw new Error("not implemented", { cause: input });
}
