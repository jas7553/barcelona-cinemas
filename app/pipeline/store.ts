/** The cache bucket the refresh reads its previous run from and writes this one to. */
import { GetObjectCommand, NoSuchKey, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

export const DOCUMENT_KEY = "v2/listings.json";
export const STATE_KEY = "v2/state.json";
/** The Python pipeline's cache: read once to seed TMDb matches, never written. */
export const LEGACY_KEY = "listings.json";

const WRITABLE_PREFIX = "v2/";

export interface Store {
  /** The object's text, or `undefined` when there's no such key. Other failures throw. */
  read(key: string): Promise<string | undefined>;
  write(key: string, body: string): Promise<void>;
}

/** Writes only under `v2/`, so the Python pipeline's keys stay its own. */
export function s3Store(client: Pick<S3Client, "send">, bucket: string): Store {
  return {
    async read(key) {
      try {
        const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return await response.Body?.transformToString("utf-8");
      } catch (error) {
        if (error instanceof NoSuchKey) return undefined;
        throw error;
      }
    },
    async write(key, body) {
      if (!key.startsWith(WRITABLE_PREFIX)) {
        throw new Error(`refusing to write ${key}: only ${WRITABLE_PREFIX} keys are the refresh's`);
      }
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: "application/json",
        }),
      );
    },
  };
}
