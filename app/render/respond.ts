/** The renderer's core: a request, the time and the document in, a response out. */
import type { Listings } from "../shared/listings.ts";

export interface RenderRequest {
  method: string;
  path: string;
  /** Without the leading `?`. */
  rawQuery: string;
}

export interface RenderResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export function respond(
  request: RenderRequest,
  now: Date,
  doc: Listings | undefined,
): RenderResponse {
  throw new Error("not implemented", { cause: { request, now, doc } });
}
