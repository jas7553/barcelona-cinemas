/** The render Lambda: Function URL requests (payload v2) and keep-warm pings. */
import type { DocumentLoader } from "./document.ts";
import type { respond } from "./respond.ts";

export interface FunctionUrlEvent {
  rawPath: string;
  rawQueryString: string;
  requestContext: { http: { method: string } };
}

interface WarmEvent {
  source: "warm";
}

interface FunctionUrlResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

interface HandlerDeps {
  loader: DocumentLoader;
  now: () => Date;
  respond?: typeof respond;
}

/** A ping resolves to undefined. */
export function createHandler(
  deps: HandlerDeps,
): (event: FunctionUrlEvent | WarmEvent) => Promise<FunctionUrlResult | undefined> {
  throw new Error("not implemented", { cause: deps });
}

/** Reads `v2/listings.json` from the `CACHE_BUCKET` bucket. */
export function handler(
  event: FunctionUrlEvent | WarmEvent,
): Promise<FunctionUrlResult | undefined> {
  return Promise.reject(new Error("not implemented", { cause: event }));
}
