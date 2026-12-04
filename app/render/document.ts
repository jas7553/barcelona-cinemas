/**
 * The data document, loaded on the first request and re-read once it is over 60 s old; while none
 * has ever loaded, every 5 s.
 */
import { Listings } from "../shared/listings.ts";

export interface DocumentLoader {
  /** The last good document, or undefined if none has loaded yet. Never rejects. */
  get(): Promise<Listings | undefined>;
  /** Whether the most recent read found no valid document: missing, an error, a timeout or the schema. */
  lastReadFailed(): boolean;
}

export interface DocumentLoaderOptions {
  /** The document's text, or undefined if it doesn't exist. */
  read: () => Promise<string | undefined>;
  now: () => Date;
  log?: (message: string) => void;
  /** A read still unanswered after this long counts as failed. */
  readTimeoutMs?: number;
}

const MAX_AGE_MS = 60_000;
const RETRY_WITHOUT_DOCUMENT_MS = 5_000;
/** Well inside a request's time limit, so a stalled read can't time the request out. */
const READ_TIMEOUT_MS = 4_000;

export function createDocumentLoader(options: DocumentLoaderOptions): DocumentLoader {
  const {
    read,
    now,
    log = (message) => {
      console.error(message);
    },
    readTimeoutMs = READ_TIMEOUT_MS,
  } = options;
  let good: Listings | undefined;
  /** When the last read started, successful or not: a failure waits as long as a success. */
  let readAt: number | undefined;
  let pending: Promise<Listings | undefined> | undefined;
  let failed = false;

  async function reload(): Promise<Listings | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`no answer in ${readTimeoutMs} ms`));
      }, readTimeoutMs);
    });
    failed = true;
    try {
      const text = await Promise.race([read(), timeout]);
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
      failed = false;
    } catch (error) {
      log(`document: read failed, keeping the last good one: ${String(error)}`);
    } finally {
      clearTimeout(timer);
    }
    return good;
  }

  return {
    get() {
      if (pending) return pending;
      const at = now().getTime();
      const maxAge = good === undefined ? RETRY_WITHOUT_DOCUMENT_MS : MAX_AGE_MS;
      if (readAt !== undefined && at - readAt <= maxAge) return Promise.resolve(good);
      readAt = at;
      pending = reload().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    lastReadFailed: () => failed,
  };
}
