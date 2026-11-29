/** Compression for what the renderer sends: nothing in front of it compresses pages. */
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { RenderResponse } from "./respond.ts";

export type Encoding = "br" | "gzip";

export interface EncodedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** Whether `body` is compressed, so the Lambda adapter knows to send it as base64. */
  encoded: boolean;
}

/** Brotli if `Accept-Encoding` takes it, else gzip, else neither. */
export function negotiate(acceptEncoding: string | undefined): Encoding | undefined {
  const weights = new Map<string, number>();
  for (const part of (acceptEncoding ?? "").split(",")) {
    const [name = "", ...params] = part.split(";").map((p) => p.trim().toLowerCase());
    const q = params.find((p) => p.startsWith("q="));
    if (name) weights.set(name, q === undefined ? 1 : Number(q.slice(2)) || 0);
  }
  const any = weights.get("*") ?? 0;
  const accepts = (name: Encoding) => (weights.get(name) ?? any) > 0;
  if (accepts("br")) return "br";
  if (accepts("gzip")) return "gzip";
  return undefined;
}

/** Compresses a response with a body type and a body; redirects, which have none, go as they are. */
export function encode(
  response: RenderResponse,
  acceptEncoding: string | undefined,
): EncodedResponse {
  const text = Buffer.from(response.body, "utf8");
  if (!("content-type" in response.headers)) {
    return { ...response, body: text, encoded: false };
  }
  const headers = { ...response.headers, vary: "accept-encoding" };
  const encoding = negotiate(acceptEncoding);
  // An empty body (HEAD) has nothing to compress, and no encoding to name.
  if (encoding === undefined || text.length === 0)
    return { status: response.status, headers, body: text, encoded: false };
  const body =
    encoding === "br"
      ? brotliCompressSync(text, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 5,
            [constants.BROTLI_PARAM_SIZE_HINT]: text.length,
          },
        })
      : gzipSync(text);
  return {
    status: response.status,
    headers: { ...headers, "content-encoding": encoding },
    body,
    encoded: true,
  };
}
