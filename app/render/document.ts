/** The data document, loaded on the first request and re-read once it is over 60 s old. */
import type { Listings } from "../shared/listings.ts";

export interface DocumentLoader {
  /** The last good document, or undefined if none has loaded yet. Never rejects. */
  get(): Promise<Listings | undefined>;
}

export interface DocumentLoaderOptions {
  /** The document's text, or undefined if it doesn't exist. */
  read: () => Promise<string | undefined>;
  now: () => Date;
  log?: (message: string) => void;
}

export function createDocumentLoader(options: DocumentLoaderOptions): DocumentLoader {
  throw new Error("not implemented", { cause: options });
}
