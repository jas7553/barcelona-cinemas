/** The render Lambda: Function URL requests (payload v2) and keep-warm pings. */
import {
  GetObjectCommand,
  NoSuchKey,
  S3Client,
  type S3ClientConfig,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { encode } from "./compress.ts";
import { createDocumentLoader, type DocumentLoader, type DocumentRead } from "./document.ts";
import { respond as renderCore } from "./respond.ts";

export interface FunctionUrlEvent {
  rawPath: string;
  rawQueryString: string;
  /** Lowercase names. */
  headers?: Record<string, string | undefined>;
  requestContext: { http: { method: string } };
}

interface WarmEvent {
  source: "warm";
}

interface FunctionUrlResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

interface HandlerDeps {
  loader: DocumentLoader;
  now: () => Date;
  respond?: typeof renderCore;
}

/**
 * A ping resolves to undefined, and throws when its read failed, so Lambda counts an error even
 * while requests are still served the last good document.
 */
export function createHandler(
  deps: HandlerDeps,
): (event: FunctionUrlEvent | WarmEvent) => Promise<FunctionUrlResult | undefined> {
  const { loader, now, respond = renderCore } = deps;
  return async (event) => {
    if ("source" in event) {
      if ((await loader.get()) === undefined) throw new Error("no good document has loaded");
      if (loader.lastReadFailed())
        throw new Error("the last document read failed; requests get the last good document");
      return undefined;
    }
    const doc = await loader.get();
    const request = {
      method: event.requestContext.http.method,
      path: event.rawPath,
      rawQuery: event.rawQueryString,
    };
    const response = respond(request, now(), doc);
    const encoded = encode(response, event.headers?.["accept-encoding"]);
    return encoded.encoded
      ? {
          statusCode: encoded.status,
          headers: encoded.headers,
          body: encoded.body.toString("base64"),
          isBase64Encoded: true,
        }
      : { statusCode: encoded.status, headers: encoded.headers, body: response.body };
  };
}

const DOCUMENT_KEY = "v2/listings.json";

/**
 * The document from S3, fetched only if its ETag changed. The role may list the key, so S3 answers
 * a missing one with NoSuchKey; anything else, AccessDenied included, is a fault and throws.
 */
export function s3DocumentReader(
  client: Pick<S3Client, "send">,
  bucket: string | undefined,
): (etag: string | undefined) => Promise<DocumentRead> {
  return async (etag) => {
    if (!bucket) throw new Error("CACHE_BUCKET is not set");
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: DOCUMENT_KEY, IfNoneMatch: etag }),
      );
      const text = await object.Body?.transformToString("utf-8");
      return text === undefined ? undefined : { text, etag: object.ETag };
    } catch (error) {
      if (error instanceof NoSuchKey) return undefined;
      // The SDK throws on a 304, as an S3ServiceException named "Unknown".
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 304)
        return "not-modified";
      throw error;
    }
  };
}

/** Short limits: a stalled read fails while the request can still use the last good document. */
export const S3_CLIENT_CONFIG = {
  maxAttempts: 2,
  requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000 },
} satisfies S3ClientConfig;

const clock = () => new Date();

/** Reads `v2/listings.json` from the `CACHE_BUCKET` bucket. Module scope, so warm calls reuse it. */
export const handler = createHandler({
  loader: createDocumentLoader({
    read: s3DocumentReader(new S3Client(S3_CLIENT_CONFIG), process.env["CACHE_BUCKET"]),
    now: clock,
  }),
  now: clock,
});
