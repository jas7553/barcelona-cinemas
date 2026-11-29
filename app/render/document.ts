/** The data document, loaded on the first request and re-read once it is over 60 s old. */
import { Listings } from "../shared/listings.ts";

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

const MAX_AGE_MS = 60_000;

export function createDocumentLoader(options: DocumentLoaderOptions): DocumentLoader {
  const {
    read,
    now,
    log = (message) => {
      console.error(message);
    },
  } = options;
  let good: Listings | undefined;
  /** When the last read started, successful or not: failures wait the same 60 s. */
  let readAt: number | undefined;
  let pending: Promise<Listings | undefined> | undefined;

  async function reload(): Promise<Listings | undefined> {
    try {
      const text = await read();
      if (text === undefined) {
        log("document: missing, keeping the last good one");
        return good;
      }
      const parsed = Listings.safeParse(JSON.parse(text));
      if (!parsed.success) {
        log(`document: fails the schema, keeping the last good one: ${parsed.error.message}`);
        return good;
      }
      good = parsed.data;
    } catch (error) {
      log(`document: read failed, keeping the last good one: ${String(error)}`);
    }
    return good;
  }

  return {
    get() {
      if (pending) return pending;
      const at = now().getTime();
      if (readAt !== undefined && at - readAt <= MAX_AGE_MS) return Promise.resolve(good);
      readAt = at;
      pending = reload().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}
